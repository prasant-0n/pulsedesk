import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AuditLogModel,
  connectMongo,
  createRedisClient,
  disconnectMongo,
  disconnectPrisma,
  getPrismaClient,
  withTenantTransaction,
} from '@pulsedesk/db';

const API_URL = 'http://localhost:4101';
let apiProc: ChildProcess | undefined;

async function createTenantWithOwner(slugPrefix: string) {
  const prisma = getPrismaClient();
  const slug = `${slugPrefix}-${randomUUID().slice(0, 8)}`;
  const tenant = await prisma.tenant.create({ data: { slug, name: slug, plan: 'pro' } });
  const passwordHash = await argon2.hash('IntegrationPass123!', { type: argon2.argon2id });
  const user = await prisma.user.create({
    data: { email: `${slug}@test.local`, passwordHash, fullName: `Owner ${slug}` },
  });
  await withTenantTransaction(prisma, tenant.id, (tx) =>
    tx.tenantMembership.create({
      data: { tenantId: tenant.id, userId: user.id, role: 'OWNER' },
    }),
  );

  const loginRes = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: user.email, password: 'IntegrationPass123!', tenantSlug: slug }),
  });
  if (!loginRes.ok) {
    throw new Error(`Login failed (${loginRes.status}): ${await loginRes.text()}`);
  }
  const loginBody = (await loginRes.json()) as { accessToken: string };
  const cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return { tenant, user, accessToken: loginBody.accessToken, cookie };
}

describe('Phase 7 Integration: PostgreSQL RLS & Concurrency Races', () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    apiProc = spawn('node', ['--env-file-if-exists=.env', 'apps/api/dist/main.js'], {
      env: { ...process.env, PORT: '4101' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`${API_URL}/api/v1/health/live`);
        if (res.ok) break;
      } catch {
        // waiting for boot
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    await connectMongo(process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk');
    const redis = createRedisClient(process.env.REDIS_URL ?? 'redis://localhost:6381');
    const rlKeys = await redis.keys('pd:rl:login:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);
    await redis.quit();
  });

  afterAll(async () => {
    const prisma = getPrismaClient();
    for (const tid of createdTenantIds) {
      await AuditLogModel.deleteMany({ tenantId: tid });
      await prisma.tenant.deleteMany({ where: { id: tid } });
    }
    for (const uid of createdUserIds) {
      await prisma.user.deleteMany({ where: { id: uid } });
    }
    await disconnectMongo();
    await disconnectPrisma();
    apiProc?.kill('SIGTERM');
  });

  it('enforces negative cross-tenant RLS isolation across HTTP and raw Prisma', async () => {
    const tA = await createTenantWithOwner('rls-a');
    const tB = await createTenantWithOwner('rls-b');
    createdTenantIds.push(tA.tenant.id, tB.tenant.id);
    createdUserIds.push(tA.user.id, tB.user.id);

    const createRes = await fetch(`${API_URL}/api/v1/tickets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tA.accessToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `rls-${Date.now()}`,
      },
      body: JSON.stringify({
        title: 'Tenant A confidential ticket',
        description: 'Only Tenant A may access this record.',
        priority: 'high',
        source: 'api',
      }),
    });
    expect(createRes.status).toBe(201);
    const { ticket } = (await createRes.json()) as { ticket: { id: string } };

    // Tenant B token cannot read or patch Tenant A ticket
    const getB = await fetch(`${API_URL}/api/v1/tickets/${ticket.id}`, {
      headers: { Authorization: `Bearer ${tB.accessToken}` },
    });
    expect(getB.status).toBe(404);

    const patchB = await fetch(`${API_URL}/api/v1/tickets/${ticket.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tB.accessToken}`,
        'Content-Type': 'application/json',
        'If-Match': '1',
      },
      body: JSON.stringify({ status: 'RESOLVED' }),
    });
    expect(patchB.status).toBe(404);

    // Unscoped Prisma query under pulsedesk_app sees 0 tickets due to FORCE ROW LEVEL SECURITY
    const unscoped = await getPrismaClient().ticket.findMany({ where: { id: ticket.id } });
    expect(unscoped).toHaveLength(0);
  });

  it('resolves 5x parallel PATCH If-Match race with 1x 200 and 4x 409 VERSION_CONFLICT', async () => {
    const tA = await createTenantWithOwner('race-patch');
    createdTenantIds.push(tA.tenant.id);
    createdUserIds.push(tA.user.id);

    const createRes = await fetch(`${API_URL}/api/v1/tickets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tA.accessToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `race-${Date.now()}`,
      },
      body: JSON.stringify({
        title: 'Optimistic lock race ticket',
        description: 'Testing concurrent PATCH with If-Match.',
        priority: 'medium',
        source: 'api',
      }),
    });
    const { ticket } = (await createRes.json()) as { ticket: { id: string } };

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${API_URL}/api/v1/tickets/${ticket.id}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${tA.accessToken}`,
            'Content-Type': 'application/json',
            'If-Match': '1',
          },
          body: JSON.stringify({ status: 'RESOLVED' }),
        }),
      ),
    );

    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(4);
  });

  it('detects parallel refresh token reuse and revokes token family', async () => {
    const tA = await createTenantWithOwner('race-refresh');
    createdTenantIds.push(tA.tenant.id);
    createdUserIds.push(tA.user.id);

    const [r1, r2] = await Promise.all([
      fetch(`${API_URL}/api/v1/auth/refresh`, { method: 'POST', headers: { Cookie: tA.cookie } }),
      fetch(`${API_URL}/api/v1/auth/refresh`, { method: 'POST', headers: { Cookie: tA.cookie } }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 401]);
  });
});
