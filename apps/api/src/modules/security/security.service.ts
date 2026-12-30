import { Inject, Injectable, NotFoundException, type OnModuleDestroy } from '@nestjs/common';
import {
  AuditLogModel,
  type PrismaClient,
  connectMongo,
  withTenantTransaction,
} from '@pulsedesk/db';
import {
  type AuditLogsQuery,
  QUEUE_NAMES,
  REDIS_KEYS,
  type UpdateMemberRoleDto,
  decodeCursor,
  encodeCursor,
} from '@pulsedesk/shared';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { AuditService } from '../../infra/audit.service.js';
import { PRISMA_TOKEN, REDIS_TOKEN } from '../../infra/infra.module.js';
import type { AuthenticatedPrincipal } from '../auth/auth.guards.js';

@Injectable()
export class SecurityService implements OnModuleDestroy {
  private readonly erasureQueue: Queue;

  constructor(
    @Inject(PRISMA_TOKEN) private readonly prisma: PrismaClient,
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    this.erasureQueue = new Queue(QUEUE_NAMES.TENANT_ERASURE, { connection: this.redis });
  }

  async updateMemberRole(
    principal: AuthenticatedPrincipal,
    targetUserId: string,
    dto: UpdateMemberRoleDto,
    correlationId: string,
  ) {
    const updated = await withTenantTransaction(this.prisma, principal.tenantId, async (tx) => {
      const existing = await tx.tenantMembership.findUnique({
        where: { tenantId_userId: { tenantId: principal.tenantId, userId: targetUserId } },
      });
      if (!existing) {
        throw new NotFoundException({
          code: 'MEMBERSHIP_NOT_FOUND',
          message: 'Tenant membership not found.',
        });
      }

      return tx.tenantMembership.update({
        where: { tenantId_userId: { tenantId: principal.tenantId, userId: targetUserId } },
        data: { role: dto.role },
      });
    });

    await this.redis.del(REDIS_KEYS.rbacCache(principal.tenantId, targetUserId));
    await this.redis.publish(
      'tenant:rbac:invalidated',
      JSON.stringify({ tenantId: principal.tenantId, userId: targetUserId, role: dto.role }),
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorType: 'USER',
      actorId: principal.userId,
      action: 'member.role_updated',
      resourceType: 'tenant_membership',
      resourceId: updated.id,
      afterDiff: { targetUserId, role: dto.role },
      correlationId,
    });

    return updated;
  }

  async listAuditLogs(tenantId: string, query: AuditLogsQuery) {
    const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
    await connectMongo(uri);

    const filter: Record<string, unknown> = { tenantId };
    if (query.actorId) {
      filter.actorId = query.actorId;
    }
    if (query.action) {
      filter.action = query.action;
    }

    const createdAtFilter: Record<string, Date> = {};
    if (query.from) {
      createdAtFilter.$gte = new Date(query.from);
    }
    if (query.to) {
      createdAtFilter.$lte = new Date(query.to);
    }
    if (Object.keys(createdAtFilter).length > 0) {
      filter.createdAt = createdAtFilter;
    }

    if (query.cursor) {
      const decoded = decodeCursor(query.cursor);
      const cursorDate = new Date(decoded.ts);
      filter.$or = [
        { createdAt: { $lt: cursorDate } },
        { createdAt: cursorDate, _id: { $lt: decoded.id } },
      ];
    }

    const limit = query.limit ?? 50;
    const rows = await AuditLogModel.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(new Date(last.createdAt), String(last._id)) : null,
    };
  }

  async requestTenantErasure(principal: AuthenticatedPrincipal, correlationId: string) {
    await withTenantTransaction(this.prisma, principal.tenantId, async (tx) => {
      await tx.refreshToken.updateMany({
        where: { tenantId: principal.tenantId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.oauthClient.updateMany({
        where: { tenantId: principal.tenantId, active: true },
        data: { active: false },
      });
    });

    const job = await this.erasureQueue.add(
      'erase-tenant',
      {
        tenantId: principal.tenantId,
        requestedBy: principal.userId,
        correlationId,
      },
      {
        jobId: `erasure_${principal.tenantId}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
      },
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorType: 'USER',
      actorId: principal.userId,
      action: 'tenant.erasure_requested',
      resourceType: 'tenant',
      resourceId: principal.tenantId,
      correlationId,
    });

    return { erasureJobId: String(job.id ?? `erasure_${principal.tenantId}`) };
  }

  async onModuleDestroy(): Promise<void> {
    await this.erasureQueue.close();
  }
}
