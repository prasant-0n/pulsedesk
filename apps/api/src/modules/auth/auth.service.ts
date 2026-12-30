import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotImplementedException,
  UnauthorizedException,
} from '@nestjs/common';
import { type PrismaClient, withTenantTransaction } from '@pulsedesk/db';
import {
  type LoginDto,
  type OauthTokenDto,
  type Permission,
  REDIS_KEYS,
  type Role,
  getPermissionsForRole,
} from '@pulsedesk/shared';
import argon2 from 'argon2';
import type { Redis } from 'ioredis';
import { MetricsService } from '../../common/metrics.service.js';
import { AuditService } from '../../infra/audit.service.js';
import { PRISMA_TOKEN, REDIS_TOKEN } from '../../infra/infra.module.js';
import { RateLimiterService } from '../../infra/rate-limiter.service.js';
import { JwksService } from './jwks.service.js';

export interface RequestMeta {
  ip: string;
  userAgent?: string;
  correlationId: string;
}

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  expiresInSec: number;
  user: { id: string; email: string; fullName: string; role: Role };
  tenant: { id: string; slug: string; name: string };
}

interface RefreshTokenRow {
  id: string;
  family_id: string;
  user_id: string;
  tenant_id: string;
  used_at: Date | null;
  revoked_at: Date | null;
  expires_at: Date;
}

const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(PRISMA_TOKEN) private readonly prisma: PrismaClient,
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
    @Inject(JwksService) private readonly jwks: JwksService,
    @Inject(RateLimiterService) private readonly rateLimiter: RateLimiterService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MetricsService) private readonly metrics: MetricsService,
  ) {}

  async login(dto: LoginDto, meta: RequestMeta): Promise<AuthSessionResult> {
    const rl = await this.rateLimiter.check(this.redis, `pd:rl:login:${meta.ip}`, 5, 60_000);
    if (!rl.allowed) {
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many login attempts. Please retry later.',
          retryAfterSec: rl.retryAfterSec,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.prisma.user.findUnique({ where: { email: dto.email.toLowerCase() } });
    if (!user || !user.passwordHash) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    const passwordValid = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordValid) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    let tenantId: string | null = null;
    if (dto.tenantSlug) {
      const tenant = await this.prisma.tenant.findUnique({ where: { slug: dto.tenantSlug } });
      tenantId = tenant?.id ?? null;
    } else {
      const rows = await this.prisma.$queryRaw<Array<{ tenant_id: string | null }>>`
        SELECT lookup_default_user_tenant(${user.id}::uuid) AS tenant_id
      `;
      tenantId = rows[0]?.tenant_id ?? null;
    }

    if (!tenantId) {
      throw new UnauthorizedException({
        code: 'TENANT_MEMBERSHIP_NOT_FOUND',
        message: 'No active tenant membership found for user.',
      });
    }

    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const familyId = randomUUID();
    const rawRefreshToken = randomBytes(32).toString('base64url');
    const tokenHash = hashRefreshToken(rawRefreshToken);

    const role = await withTenantTransaction(this.prisma, tenant.id, async (tx) => {
      const membership = await tx.tenantMembership.findUnique({
        where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
      });
      if (!membership) {
        throw new ForbiddenException({
          code: 'TENANT_MEMBERSHIP_NOT_FOUND',
          message: 'User is not a member of the requested tenant.',
        });
      }

      await tx.refreshToken.create({
        data: {
          familyId,
          userId: user.id,
          tenantId: tenant.id,
          tokenHash,
          expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        },
      });

      return membership.role as Role;
    });

    await this.redis.set(
      REDIS_KEYS.rbacCache(tenant.id, user.id),
      JSON.stringify({ role }),
      'EX',
      60,
    );

    const accessToken = await this.jwks.signAccessToken(
      {
        sub: user.id,
        tenantId: tenant.id,
        role,
        sid: familyId,
        actorType: 'USER',
      },
      600,
    );

    await this.audit.record({
      tenantId: tenant.id,
      actorType: 'USER',
      actorId: user.id,
      action: 'auth.login',
      resourceType: 'session',
      resourceId: familyId,
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
      correlationId: meta.correlationId,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresInSec: 600,
      user: { id: user.id, email: user.email, fullName: user.fullName, role },
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
    };
  }

  async demoLogin(meta: RequestMeta): Promise<{
    accessToken: string;
    expiresInSec: number;
    tenant: { id: string; slug: string; name: string };
    user: { id: string; email: string; fullName: string; role: Role };
  }> {
    const slug = process.env.DEMO_TENANT_SLUG ?? 'fintech-ops-demo';
    const tenant = await this.prisma.tenant.findUnique({ where: { slug } });
    if (!tenant) {
      throw new UnauthorizedException({
        code: 'DEMO_TENANT_MISSING',
        message: 'Demo tenant is not seeded.',
      });
    }

    const demoUser = await this.prisma.user.findUnique({
      where: { email: 'demo-agent@pulsedesk.local' },
    });
    if (!demoUser) {
      throw new UnauthorizedException({
        code: 'DEMO_USER_MISSING',
        message: 'Demo user is not seeded.',
      });
    }

    const sid = `demo_${randomUUID()}`;
    const role: Role = 'AGENT';
    await this.redis.set(
      REDIS_KEYS.rbacCache(tenant.id, demoUser.id),
      JSON.stringify({ role }),
      'EX',
      900,
    );

    const accessToken = await this.jwks.signAccessToken(
      {
        sub: demoUser.id,
        tenantId: tenant.id,
        role,
        sid,
        actorType: 'USER',
        demo: true,
      },
      900,
    );

    await this.audit.record({
      tenantId: tenant.id,
      actorType: 'USER',
      actorId: demoUser.id,
      action: 'auth.demo_login',
      resourceType: 'session',
      resourceId: sid,
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
      correlationId: meta.correlationId,
    });

    return {
      accessToken,
      expiresInSec: 900,
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
      user: {
        id: demoUser.id,
        email: demoUser.email,
        fullName: demoUser.fullName,
        role,
      },
    };
  }

  async refresh(
    rawRefreshToken: string | undefined,
    meta: RequestMeta,
  ): Promise<{ accessToken: string; refreshToken: string; expiresInSec: number }> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException({
        code: 'MISSING_REFRESH_TOKEN',
        message: 'Refresh token cookie is required.',
      });
    }

    const tokenHash = hashRefreshToken(rawRefreshToken);
    const tenantLookup = await this.prisma.$queryRaw<Array<{ tenant_id: string | null }>>`
      SELECT lookup_refresh_token_tenant(${tokenHash}) AS tenant_id
    `;
    const tenantId = tenantLookup[0]?.tenant_id;
    if (!tenantId) {
      throw new UnauthorizedException({
        code: 'INVALID_REFRESH_TOKEN',
        message: 'Invalid refresh token.',
      });
    }

    const outcome = await withTenantTransaction(this.prisma, tenantId, async (tx) => {
      const rows = await tx.$queryRaw<RefreshTokenRow[]>`
        SELECT id, family_id, user_id, tenant_id, used_at, revoked_at, expires_at
        FROM refresh_tokens
        WHERE token_hash = ${tokenHash}
        FOR UPDATE
      `;
      const row = rows[0];
      if (!row) {
        return { kind: 'invalid' as const };
      }

      if (row.used_at !== null || row.revoked_at !== null) {
        await tx.$executeRaw`
          UPDATE refresh_tokens
          SET revoked_at = COALESCE(revoked_at, NOW())
          WHERE family_id = ${row.family_id}::uuid
        `;
        return {
          kind: 'reused' as const,
          familyId: row.family_id,
          userId: row.user_id,
          tenantId: row.tenant_id,
        };
      }

      if (row.expires_at.getTime() <= Date.now()) {
        return { kind: 'expired' as const };
      }

      const membership = await tx.tenantMembership.findUnique({
        where: { tenantId_userId: { tenantId: row.tenant_id, userId: row.user_id } },
      });
      if (!membership) {
        return { kind: 'invalid' as const };
      }

      await tx.$executeRaw`
        UPDATE refresh_tokens
        SET used_at = NOW()
        WHERE id = ${row.id}::uuid
      `;

      const nextRawToken = randomBytes(32).toString('base64url');
      const nextHash = hashRefreshToken(nextRawToken);
      await tx.refreshToken.create({
        data: {
          familyId: row.family_id,
          userId: row.user_id,
          tenantId: row.tenant_id,
          tokenHash: nextHash,
          expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        },
      });

      return {
        kind: 'rotated' as const,
        familyId: row.family_id,
        userId: row.user_id,
        tenantId: row.tenant_id,
        role: membership.role as Role,
        nextRawToken,
      };
    });

    if (outcome.kind === 'reused') {
      await this.redis.set(`pd:revoked:sid:${outcome.familyId}`, '1', 'EX', 900);
      this.metrics.authRefreshReuseDetectedTotal.inc();
      await this.audit.record({
        tenantId: outcome.tenantId,
        actorType: 'SYSTEM',
        actorId: outcome.userId,
        action: 'auth.refresh_reuse_detected',
        resourceType: 'refresh_family',
        resourceId: outcome.familyId,
        ipAddress: meta.ip,
        userAgent: meta.userAgent,
        correlationId: meta.correlationId,
      });
      throw new UnauthorizedException({
        code: 'TOKEN_REUSE_DETECTED',
        message: 'Refresh token reuse detected; session family revoked.',
      });
    }

    if (outcome.kind !== 'rotated') {
      throw new UnauthorizedException({
        code: 'INVALID_REFRESH_TOKEN',
        message: 'Refresh token is invalid or expired.',
      });
    }

    const accessToken = await this.jwks.signAccessToken(
      {
        sub: outcome.userId,
        tenantId: outcome.tenantId,
        role: outcome.role,
        sid: outcome.familyId,
        actorType: 'USER',
      },
      600,
    );

    return {
      accessToken,
      refreshToken: outcome.nextRawToken,
      expiresInSec: 600,
    };
  }

  async logout(
    user: { userId: string; tenantId: string; sid: string },
    allSessions: boolean,
    meta: RequestMeta,
  ): Promise<void> {
    await this.redis.set(`pd:revoked:sid:${user.sid}`, '1', 'EX', 900);

    await withTenantTransaction(this.prisma, user.tenantId, async (tx) => {
      if (allSessions) {
        const families = await tx.refreshToken.findMany({
          where: { tenantId: user.tenantId, userId: user.userId, revokedAt: null },
          select: { familyId: true },
          distinct: ['familyId'],
        });
        await tx.refreshToken.updateMany({
          where: { tenantId: user.tenantId, userId: user.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        for (const row of families) {
          await this.redis.set(`pd:revoked:sid:${row.familyId}`, '1', 'EX', 900);
        }
      } else if (/^[0-9a-f-]{36}$/i.test(user.sid)) {
        await tx.refreshToken.updateMany({
          where: { familyId: user.sid, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    });

    await this.audit.record({
      tenantId: user.tenantId,
      actorType: 'USER',
      actorId: user.userId,
      action: allSessions ? 'auth.logout_all' : 'auth.logout',
      resourceType: 'session',
      resourceId: user.sid,
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
      correlationId: meta.correlationId,
    });
  }

  async clientCredentialsToken(
    dto: OauthTokenDto,
    meta: RequestMeta,
  ): Promise<{ access_token: string; token_type: 'Bearer'; expires_in: number; scope: string }> {
    const tenantLookup = await this.prisma.$queryRaw<Array<{ tenant_id: string | null }>>`
      SELECT lookup_oauth_client_tenant(${dto.client_id}) AS tenant_id
    `;
    const tenantId = tenantLookup[0]?.tenant_id;
    if (!tenantId) {
      throw new UnauthorizedException({
        code: 'INVALID_CLIENT',
        message: 'Invalid or inactive OAuth client.',
      });
    }

    const client = await withTenantTransaction(this.prisma, tenantId, (tx) =>
      tx.oauthClient.findUnique({ where: { clientId: dto.client_id } }),
    );
    if (!client || !client.active) {
      throw new UnauthorizedException({
        code: 'INVALID_CLIENT',
        message: 'Invalid or inactive OAuth client.',
      });
    }

    const secretOk = await argon2.verify(client.clientSecretHash, dto.client_secret);
    if (!secretOk) {
      throw new UnauthorizedException({
        code: 'INVALID_CLIENT',
        message: 'Invalid client credentials.',
      });
    }

    const allowedScopes = new Set(client.scopes);
    const requestedScopes = dto.scope
      ? dto.scope
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : client.scopes;

    const serviceAllowed = getPermissionsForRole('SERVICE_ACCOUNT');
    for (const scope of requestedScopes) {
      if (!allowedScopes.has(scope) || !serviceAllowed.has(scope as Permission)) {
        throw new ForbiddenException({
          code: 'INSUFFICIENT_SCOPE',
          message: `Requested scope "${scope}" is not permitted for client.`,
        });
      }
    }

    const sid = `m2m_${randomUUID()}`;
    const accessToken = await this.jwks.signAccessToken(
      {
        sub: client.clientId,
        tenantId: client.tenantId,
        role: 'SERVICE_ACCOUNT',
        sid,
        actorType: 'M2M',
        scopes: requestedScopes as Permission[],
      },
      600,
    );

    await this.audit.record({
      tenantId: client.tenantId,
      actorType: 'M2M',
      actorId: client.clientId,
      action: 'oauth.token_issued',
      resourceType: 'oauth_client',
      resourceId: client.id,
      afterDiff: { scopes: requestedScopes },
      ipAddress: meta.ip,
      correlationId: meta.correlationId,
    });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 600,
      scope: requestedScopes.join(' '),
    };
  }

  buildOidcStart(
    provider: string,
    redirectTo?: string,
  ): { authorizeUrl: string; pkceCookieValue: string } {
    const providerCfg = this.getOidcProviderConfig(provider);
    if (!providerCfg.clientId) {
      throw new NotImplementedException({
        code: 'OIDC_NOT_CONFIGURED',
        message: `OIDC provider "${provider}" credentials are not configured.`,
      });
    }

    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const state = randomBytes(24).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');

    const callbackUrl = `${process.env.API_URL ?? 'http://localhost:4000'}/api/v1/auth/oauth/${provider}/callback`;
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: providerCfg.clientId,
      redirect_uri: callbackUrl,
      scope: providerCfg.scope,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      nonce,
    });

    return {
      authorizeUrl: `${providerCfg.authorizeEndpoint}?${params.toString()}`,
      pkceCookieValue: JSON.stringify({ provider, state, codeVerifier, nonce, redirectTo }),
    };
  }

  validateOidcCallbackState(
    provider: string,
    state: string | undefined,
    rawCookie: string | undefined,
  ): { redirectTo: string } {
    if (!state || !rawCookie) {
      throw new UnauthorizedException({
        code: 'INVALID_OIDC_STATE',
        message: 'Missing OIDC PKCE state.',
      });
    }
    let parsed: { provider?: string; state?: string; redirectTo?: string };
    try {
      parsed = JSON.parse(rawCookie) as { provider?: string; state?: string; redirectTo?: string };
    } catch {
      throw new UnauthorizedException({
        code: 'INVALID_OIDC_STATE',
        message: 'Malformed OIDC PKCE cookie.',
      });
    }

    if (parsed.provider !== provider || parsed.state !== state) {
      throw new UnauthorizedException({
        code: 'INVALID_OIDC_STATE',
        message: 'OIDC state mismatch.',
      });
    }

    throw new NotImplementedException({
      code: 'OIDC_EXCHANGE_REQUIRES_LIVE_IDP',
      message: 'OIDC token exchange requires configured live IdP credentials.',
    });
  }

  private getOidcProviderConfig(provider: string): {
    clientId: string | undefined;
    authorizeEndpoint: string;
    scope: string;
  } {
    switch (provider) {
      case 'google':
        return {
          clientId: process.env.OIDC_GOOGLE_CLIENT_ID,
          authorizeEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
          scope: 'openid email profile',
        };
      case 'github':
        return {
          clientId: process.env.OIDC_GITHUB_CLIENT_ID,
          authorizeEndpoint: 'https://github.com/login/oauth/authorize',
          scope: 'read:user user:email',
        };
      case 'entra': {
        const entraTenant = process.env.OIDC_ENTRA_TENANT_ID ?? 'common';
        return {
          clientId: process.env.OIDC_ENTRA_CLIENT_ID,
          authorizeEndpoint: `https://login.microsoftonline.com/${entraTenant}/oauth2/v2.0/authorize`,
          scope: 'openid email profile',
        };
      }
      default:
        throw new UnauthorizedException({
          code: 'UNSUPPORTED_OIDC_PROVIDER',
          message: `Unsupported OIDC provider: ${provider}`,
        });
    }
  }
}
