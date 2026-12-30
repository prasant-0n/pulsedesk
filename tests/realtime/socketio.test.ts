import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { io, type Socket } from 'socket.io-client';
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

const API_URL = 'http://localhost:4102';
let apiProc: ChildProcess | undefined;

async function setupTenant(prefix: string) {
  const prisma = getPrismaClient();
  const slug = `${prefix}-${randomUUID().slice(0, 8)}`;
  const tenant = await prisma.tenant.create({ data: { slug, name: slug, plan: 'pro' } });
  const passwordHash = await argon2.hash('SocketPass123!', { type: argon2.argon2id });
  const user = await prisma.user.create({
    data: { email: `${slug}@test.local`, passwordHash, fullName: `User ${slug}` },
  });
  await withTenantTransaction(prisma, tenant.id, (tx) =>
    tx.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'OWNER' } }),
  );
  const loginRes = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: user.email, password: 'SocketPass123!', tenantSlug: slug }),
  });
  if (!loginRes.ok) {
    throw new Error(`Login failed (${loginRes.status}): ${await loginRes.text()}`);
  }
  const body = (await loginRes.json()) as { accessToken: string };
  return { tenant, user, token: body.accessToken };
}

describe('Phase 7 Real-Time: Socket.io Auth & Cross-Tenant Room Isolation', () => {
  const tenantIds: string[] = [];
  const userIds: string[] = [];

  beforeAll(async () => {
    apiProc = spawn('node', ['--env-file-if-exists=.env', 'apps/api/dist/main.js'], {
      env: { ...process.env, PORT: '4102' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`${API_URL}/api/v1/health/live`);
        if (res.ok) break;
      } catch {
        // waiting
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
    for (const tid of tenantIds) {
      await AuditLogModel.deleteMany({ tenantId: tid });
      await prisma.tenant.deleteMany({ where: { id: tid } });
    }
    for (const uid of userIds) {
      await prisma.user.deleteMany({ where: { id: uid } });
    }
    await disconnectMongo();
    await disconnectPrisma();
    apiProc?.kill('SIGTERM');
  });

  it('rejects unauthenticated and tampered JWT handshakes', async () => {
    await new Promise<void>((resolve, reject) => {
      const s = io(API_URL, { transports: ['websocket'] });
      s.on('connect', () => {
        s.close();
        reject(new Error('Expected rejection without token'));
      });
      s.on('connect_error', () => {
        s.close();
        resolve();
      });
    });

    await new Promise<void>((resolve, reject) => {
      const s = io(API_URL, { auth: { token: 'tampered.jwt.token' }, transports: ['websocket'] });
      s.on('connect', () => {
        s.close();
        reject(new Error('Expected rejection on tampered token'));
      });
      s.on('connect_error', () => {
        s.close();
        resolve();
      });
    });
  });

  it('prevents Tenant B from subscribing to Tenant A tickets or receiving Tenant A events', async () => {
    const tA = await setupTenant('rt-a');
    const tB = await setupTenant('rt-b');
    tenantIds.push(tA.tenant.id, tB.tenant.id);
    userIds.push(tA.user.id, tB.user.id);

    const createRes = await fetch(`${API_URL}/api/v1/tickets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tA.token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `rt-${Date.now()}`,
      },
      body: JSON.stringify({
        title: 'Tenant A isolated realtime ticket',
        description: 'Should never broadcast to Tenant B.',
        priority: 'medium',
        source: 'api',
      }),
    });
    const { ticket } = (await createRes.json()) as { ticket: { id: string } };

    const sockA: Socket = io(API_URL, { auth: { token: tA.token }, transports: ['websocket'] });
    const sockB: Socket = io(API_URL, { auth: { token: tB.token }, transports: ['websocket'] });

    await Promise.all([
      new Promise<void>((res, rej) => {
        sockA.on('connect', () => res());
        sockA.on('connect_error', rej);
      }),
      new Promise<void>((res, rej) => {
        sockB.on('connect', () => res());
        sockB.on('connect_error', rej);
      }),
    ]);

    let bReceived = 0;
    sockB.on('agent:presence', () => {
      bReceived += 1;
    });
    sockB.on('ticket:triaged', () => {
      bReceived += 1;
    });

    const subB = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      sockB.emit('ticket:subscribe', { ticketId: ticket.id }, resolve);
    });
    expect(subB.ok).toBe(false);
    expect(subB.error).toBe('TICKET_NOT_FOUND');

    const subA = await new Promise<{ ok: boolean }>((resolve) => {
      sockA.emit('ticket:subscribe', { ticketId: ticket.id, state: 'drafting' }, resolve);
    });
    expect(subA.ok).toBe(true);

    await new Promise((r) => setTimeout(r, 200));
    expect(bReceived).toBe(0);

    sockA.close();
    sockB.close();
  });
});
