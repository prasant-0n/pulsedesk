import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type PrismaClient, withTenantTransaction } from '@pulsedesk/db';
import {
  type Permission,
  REDIS_KEYS,
  type Role,
  hasAllPermissions,
} from '@pulsedesk/shared';
import type { Request } from 'express';
import type { Redis } from 'ioredis';
import { PRISMA_TOKEN, REDIS_TOKEN } from '../../infra/infra.module.js';
import { JwksService } from './jwks.service.js';

export interface AuthenticatedPrincipal {
  userId: string;
  tenantId: string;
  role: Role;
  sid: string;
  actorType: 'USER' | 'M2M';
  scopes?: Permission[];
  demo: boolean;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedPrincipal;
}

export const PERMISSIONS_METADATA_KEY = 'pulsedesk:permissions';

export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_METADATA_KEY, permissions);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.user) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Authentication required.',
      });
    }
    return req.user;
  },
);

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(JwksService) private readonly jwks: JwksService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException({
        code: 'MISSING_BEARER_TOKEN',
        message: 'Authorization Bearer token is required.',
      });
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const verified = await this.jwks.verifyAccessToken(token);
    req.user = {
      userId: verified.sub,
      tenantId: verified.tenantId,
      role: verified.role,
      sid: verified.sid,
      actorType: verified.actorType,
      scopes: verified.scopes,
      demo: Boolean(verified.demo),
    };
    return true;
  }
}

@Injectable()
export class RbacGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PRISMA_TOKEN) private readonly prisma: PrismaClient,
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<Permission[] | undefined>(
      PERMISSIONS_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required || required.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const principal = req.user;
    if (!principal) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Authentication required.',
      });
    }

    if (principal.actorType === 'M2M') {
      const granted = new Set(principal.scopes ?? []);
      const allowed =
        hasAllPermissions('SERVICE_ACCOUNT', required) &&
        required.every((perm) => granted.has(perm));
      if (!allowed) {
        throw new ForbiddenException({
          code: 'INSUFFICIENT_SCOPE',
          message: 'M2M client lacks required scope.',
        });
      }
      return true;
    }

    const resolvedRole = await this.resolveLiveUserRole(principal);
    if (principal.demo && required.includes('tenant:delete')) {
      throw new ForbiddenException({
        code: 'DEMO_RESTRICTED',
        message: 'Destructive tenant actions are disabled in demo mode.',
      });
    }

    if (!hasAllPermissions(resolvedRole, required)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: `Role ${resolvedRole} lacks required permissions: ${required.join(', ')}`,
      });
    }
    return true;
  }

  private async resolveLiveUserRole(principal: AuthenticatedPrincipal): Promise<Role> {
    const cacheKey = REDIS_KEYS.rbacCache(principal.tenantId, principal.userId);
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached) as { role: Role };
      return parsed.role;
    }

    const membership = await withTenantTransaction(this.prisma, principal.tenantId, (tx) =>
      tx.tenantMembership.findUnique({
        where: {
          tenantId_userId: { tenantId: principal.tenantId, userId: principal.userId },
        },
        select: { role: true },
      }),
    );

    if (!membership) {
      throw new ForbiddenException({
        code: 'MEMBERSHIP_REVOKED',
        message: 'Tenant membership is no longer active.',
      });
    }

    const role = membership.role as Role;
    await this.redis.set(cacheKey, JSON.stringify({ role }), 'EX', 60);
    return role;
  }
}

@Injectable()
export class CsrfOriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const origin = req.headers.origin;
    const referer = req.headers.referer;

    if (!origin && !referer) {
      return true;
    }

    const allowedOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);

    const sourceOrigin = origin ?? (referer ? new URL(referer).origin : '');
    if (!allowedOrigins.includes(sourceOrigin)) {
      throw new ForbiddenException({
        code: 'CSRF_ORIGIN_REJECTED',
        message: 'Request Origin is not in CORS_ORIGINS allowlist.',
      });
    }
    return true;
  }
}
