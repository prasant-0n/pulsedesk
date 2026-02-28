import { describe, expect, it } from 'vitest';
import {
  LoginDtoSchema,
  OauthTokenDtoSchema,
  UpdateMemberRoleDtoSchema,
} from '@pulsedesk/shared';
import { JwksService } from '../../apps/api/src/modules/auth/jwks.service.js';
import { hashRefreshToken } from '../../apps/api/src/modules/auth/auth.service.js';

describe('Phase 2 Auth & RBAC schemas and JWKS', () => {
  it('validates strict Auth DTOs and rejects unknown properties', () => {
    expect(
      LoginDtoSchema.safeParse({
        email: 'ops@pulsedesk.dev',
        password: 'supersecurepassword',
        role: 'OWNER',
      }).success,
    ).toBe(false);

    expect(
      OauthTokenDtoSchema.safeParse({
        grant_type: 'client_credentials',
        client_id: 'cli_1234',
        client_secret: 'secret_123456',
        scope: 'telemetry:ingest',
      }).success,
    ).toBe(true);

    expect(UpdateMemberRoleDtoSchema.safeParse({ role: 'SUPERADMIN' }).success).toBe(false);
  });

  it('hashes opaque refresh tokens deterministically with SHA-256', () => {
    const h1 = hashRefreshToken('token-abc');
    const h2 = hashRefreshToken('token-abc');
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
  });

  it('signs and verifies RS256 JWTs and rejects revoked sessions', async () => {
    const revokedSet = new Set<string>();
    const fakeRedis = {
      get: async (key: string) => (revokedSet.has(key) ? '1' : null),
    };

    const jwks = new JwksService(fakeRedis as never);
    await jwks.onModuleInit();

    const { keys } = await jwks.getJwks();
    expect(keys.length).toBeGreaterThanOrEqual(1);
    expect(keys[0]?.alg).toBe('RS256');

    const token = await jwks.signAccessToken({
      sub: 'usr_1',
      tenantId: 'ten_1',
      role: 'OWNER',
      sid: 'fam_1',
      actorType: 'USER',
    });

    const verified = await jwks.verifyAccessToken(token);
    expect(verified.sub).toBe('usr_1');
    expect(verified.tenantId).toBe('ten_1');
    expect(verified.role).toBe('OWNER');

    revokedSet.add('pd:revoked:sid:fam_1');
    await expect(jwks.verifyAccessToken(token)).rejects.toThrow();
  });
});
