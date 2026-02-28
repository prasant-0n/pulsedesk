import { Inject, Injectable, type OnModuleInit, UnauthorizedException } from '@nestjs/common';
import type { Permission, Role } from '@pulsedesk/shared';
import type { Redis } from 'ioredis';
import {
  SignJWT,
  exportJWK,
  generateKeyPair,
  importJWK,
  importPKCS8,
  jwtVerify,
  type JWK,
} from 'jose';
import { REDIS_TOKEN } from '../../infra/infra.module.js';

type CryptoKeyLike = Awaited<ReturnType<typeof importPKCS8>>;

export interface AccessTokenClaims {
  sub: string;
  tenantId: string;
  role: Role;
  sid: string;
  actorType: 'USER' | 'M2M';
  scopes?: Permission[];
  demo?: boolean;
}

export interface VerifiedAccessToken extends AccessTokenClaims {
  jti: string;
}

@Injectable()
export class JwksService implements OnModuleInit {
  private activeKid = process.env.JWT_KEY_ID ?? 'pulsedesk-dev-2026-01';
  private privateKey!: CryptoKeyLike;
  private publicKeysByKid = new Map<string, CryptoKeyLike>();
  private publicJwks: JWK[] = [];
  private initPromise: Promise<void> | undefined;

  constructor(@Inject(REDIS_TOKEN) private readonly redis: Redis) {}

  async onModuleInit(): Promise<void> {
    await this.ensureInitialized();
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.loadKeys();
    }
    await this.initPromise;
  }

  private async loadKeys(): Promise<void> {
    const privatePem = process.env.JWT_PRIVATE_KEY_PEM?.replace(/\\n/g, '\n');
    const jwksJson = process.env.JWT_JWKS_PUBLIC_KEYS_JSON;

    if (privatePem) {
      this.privateKey = await importPKCS8(privatePem, 'RS256');
      if (jwksJson) {
        const parsed = JSON.parse(jwksJson) as { keys: JWK[] };
        for (const jwk of parsed.keys) {
          if (jwk.kid) {
            const key = (await importJWK(jwk, 'RS256')) as CryptoKeyLike;
            this.publicKeysByKid.set(jwk.kid, key);
            this.publicJwks.push({ ...jwk, use: 'sig', alg: 'RS256' });
          }
        }
      }
      return;
    }

    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_PRIVATE_KEY_PEM is required in production');
    }

    const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
    this.privateKey = privateKey;
    const publicJwk = await exportJWK(publicKey);
    publicJwk.kid = this.activeKid;
    publicJwk.use = 'sig';
    publicJwk.alg = 'RS256';
    this.publicKeysByKid.set(this.activeKid, publicKey);
    this.publicJwks = [publicJwk];
  }

  async signAccessToken(claims: AccessTokenClaims, ttlSeconds = 600): Promise<string> {
    await this.ensureInitialized();
    const now = Math.floor(Date.now() / 1000);

    return new SignJWT({
      tenantId: claims.tenantId,
      role: claims.role,
      sid: claims.sid,
      actorType: claims.actorType,
      scopes: claims.scopes,
      demo: claims.demo ?? false,
    })
      .setProtectedHeader({ alg: 'RS256', kid: this.activeKid, typ: 'JWT' })
      .setSubject(claims.sub)
      .setIssuer('https://pulsedesk.dev')
      .setAudience('pulsedesk-api')
      .setIssuedAt(now)
      .setExpirationTime(now + ttlSeconds)
      .setJti(claims.sid)
      .sign(this.privateKey);
  }

  async verifyAccessToken(token: string): Promise<VerifiedAccessToken> {
    await this.ensureInitialized();

    try {
      const { payload } = await jwtVerify(
        token,
        async (protectedHeader) => {
          const kid = protectedHeader.kid ?? this.activeKid;
          const key = this.publicKeysByKid.get(kid);
          if (!key) {
            throw new Error(`Unknown JWT kid: ${kid}`);
          }
          return key;
        },
        {
          algorithms: ['RS256'],
          issuer: 'https://pulsedesk.dev',
          audience: 'pulsedesk-api',
        },
      );

      const sid = String(payload.sid ?? payload.jti ?? '');
      if (sid) {
        const revoked = await this.redis.get(`pd:revoked:sid:${sid}`);
        if (revoked) {
          throw new UnauthorizedException({
            code: 'TOKEN_REVOKED',
            message: 'Session has been revoked.',
          });
        }
      }

      return {
        sub: String(payload.sub),
        tenantId: String(payload.tenantId),
        role: payload.role as Role,
        sid,
        actorType: (payload.actorType as 'USER' | 'M2M') ?? 'USER',
        scopes: Array.isArray(payload.scopes) ? (payload.scopes as Permission[]) : undefined,
        demo: Boolean(payload.demo),
        jti: String(payload.jti ?? sid),
      };
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        throw err;
      }
      throw new UnauthorizedException({
        code: 'INVALID_ACCESS_TOKEN',
        message: 'Invalid or expired access token.',
      });
    }
  }

  async getJwks(): Promise<{ keys: JWK[] }> {
    await this.ensureInitialized();
    return { keys: this.publicJwks };
  }
}
