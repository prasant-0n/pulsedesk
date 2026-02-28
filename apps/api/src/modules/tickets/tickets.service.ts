import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
  UnprocessableEntityException,
} from '@nestjs/common';
import { type PrismaClient, withTenantTransaction } from '@pulsedesk/db';
import {
  type CreateTicketDto,
  type ListTicketsQuery,
  QUEUE_NAMES,
  REDIS_KEYS,
  SLA_MINUTES_BY_PRIORITY,
  type TicketPriority,
  type TicketStatus,
  type UpdateTicketDto,
  decodeCursor,
  encodeCursor,
  isValidTicketTransition,
  redactPii,
} from '@pulsedesk/shared';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { AuditService } from '../../infra/audit.service.js';
import { PRISMA_TOKEN, REDIS_TOKEN } from '../../infra/infra.module.js';
import type { AuthenticatedPrincipal } from '../auth/auth.guards.js';

interface CachedIdempotencyRecord {
  status: 'PENDING' | 'COMPLETED';
  payloadHash: string;
  ticket?: Record<string, unknown>;
}

function parseIfMatchHeader(raw: string | undefined): number {
  if (!raw) {
    throw new BadRequestException({
      code: 'MISSING_IF_MATCH',
      message: 'If-Match header with ticket version is required.',
    });
  }
  const cleaned = raw.trim().replace(/^W\//, '').replace(/^"|"$/g, '').replace(/^v/i, '');
  const version = Number(cleaned);
  if (!Number.isInteger(version) || version < 1) {
    throw new BadRequestException({
      code: 'INVALID_IF_MATCH',
      message: 'If-Match header must contain a positive integer version.',
    });
  }
  return version;
}

@Injectable()
export class TicketsService implements OnModuleDestroy {
  private readonly slaQueue: Queue;

  constructor(
    @Inject(PRISMA_TOKEN) private readonly prisma: PrismaClient,
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    this.slaQueue = new Queue(QUEUE_NAMES.SLA_MONITOR, { connection: this.redis });
  }

  async list(tenantId: string, query: ListTicketsQuery) {
    const limit = query.limit ?? 25;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    const rows = await withTenantTransaction(this.prisma, tenantId, (tx) => {
      const andClauses: Record<string, unknown>[] = [{ tenantId }];
      if (query.status) {
        andClauses.push({ status: query.status });
      }
      if (query.priority) {
        andClauses.push({ severity: query.priority });
      }
      if (query.updatedAfter) {
        andClauses.push({ updatedAt: { gte: new Date(query.updatedAfter) } });
      }
      if (cursor) {
        const cursorDate = new Date(cursor.ts);
        andClauses.push({
          OR: [
            { createdAt: { lt: cursorDate } },
            { createdAt: cursorDate, id: { lt: cursor.id } },
          ],
        });
      }

      return tx.ticket.findMany({
        where: { AND: andClauses },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  async getById(tenantId: string, ticketId: string) {
    const ticket = await withTenantTransaction(this.prisma, tenantId, (tx) =>
      tx.ticket.findFirst({
        where: { id: ticketId, tenantId },
      }),
    );

    if (!ticket) {
      throw new NotFoundException({
        code: 'TICKET_NOT_FOUND',
        message: 'Ticket not found.',
      });
    }
    return { ticket };
  }

  async create(
    principal: AuthenticatedPrincipal,
    dto: CreateTicketDto,
    idempotencyKey: string | undefined,
    correlationId: string,
  ) {
    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      throw new BadRequestException({
        code: 'MISSING_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key header is required.',
      });
    }

    const cleanKey = idempotencyKey.trim();
    const payloadHash = createHash('sha256').update(JSON.stringify(dto)).digest('hex');
    const idemRedisKey = REDIS_KEYS.idempotency(principal.tenantId, 'api-ticket', cleanKey);

    const acquired = await this.redis.set(
      idemRedisKey,
      JSON.stringify({ status: 'PENDING', payloadHash } satisfies CachedIdempotencyRecord),
      'PX',
      86_400_000,
      'NX',
    );

    if (!acquired) {
      const existingRaw = await this.redis.get(idemRedisKey);
      if (existingRaw) {
        const existing = JSON.parse(existingRaw) as CachedIdempotencyRecord;
        if (existing.payloadHash !== payloadHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_KEY_MISMATCH',
            message: 'Idempotency-Key was already used with a different request payload.',
          });
        }
        if (existing.status === 'COMPLETED' && existing.ticket) {
          return { ticket: existing.ticket, deduplicated: true };
        }
      }
      throw new ConflictException({
        code: 'IDEMPOTENCY_IN_FLIGHT',
        message: 'A request with this Idempotency-Key is currently being processed.',
      });
    }

    try {
      const redacted = redactPii(dto.description);
      const slaMinutes = SLA_MINUTES_BY_PRIORITY[dto.priority as TicketPriority];
      const slaDueAt = new Date(Date.now() + slaMinutes * 60_000);

      const ticket = await withTenantTransaction(this.prisma, principal.tenantId, (tx) =>
        tx.ticket.create({
          data: {
            tenantId: principal.tenantId,
            source: dto.source,
            externalRef: dto.externalRef ?? null,
            threadId: dto.threadId ?? null,
            title: dto.title,
            bodySanitized: redacted.sanitized,
            severity: dto.priority,
            category: dto.category,
            status: 'OPEN',
            slaDueAt,
          },
        }),
      );

      await this.redis.set(
        idemRedisKey,
        JSON.stringify({
          status: 'COMPLETED',
          payloadHash,
          ticket: ticket as unknown as Record<string, unknown>,
        } satisfies CachedIdempotencyRecord),
        'PX',
        86_400_000,
      );

      const warnDelayMs = Math.max(1_000, Math.floor(slaMinutes * 60_000 * 0.8));
      const breachDelayMs = slaMinutes * 60_000;
      await Promise.all([
        this.slaQueue.add(
          'sla-warn',
          { tenantId: principal.tenantId, ticketId: ticket.id, version: ticket.version },
          { jobId: `sla-warn:${ticket.id}:v${ticket.version}`, delay: warnDelayMs },
        ),
        this.slaQueue.add(
          'sla-breach',
          { tenantId: principal.tenantId, ticketId: ticket.id, version: ticket.version },
          { jobId: `sla-breach:${ticket.id}:v${ticket.version}`, delay: breachDelayMs },
        ),
      ]);

      await this.audit.record({
        tenantId: principal.tenantId,
        actorType: principal.actorType,
        actorId: principal.userId,
        action: 'ticket.created',
        resourceType: 'ticket',
        resourceId: ticket.id,
        afterDiff: { status: ticket.status, priority: ticket.severity, source: ticket.source },
        correlationId,
      });

      return { ticket, deduplicated: false };
    } catch (err) {
      await this.redis.del(idemRedisKey).catch(() => undefined);
      throw err;
    }
  }

  async update(
    principal: AuthenticatedPrincipal,
    ticketId: string,
    dto: UpdateTicketDto,
    ifMatchHeader: string | undefined,
    correlationId: string,
  ) {
    const expectedVersion = parseIfMatchHeader(ifMatchHeader);

    const updated = await withTenantTransaction(this.prisma, principal.tenantId, async (tx) => {
      const existing = await tx.ticket.findFirst({
        where: { id: ticketId, tenantId: principal.tenantId },
      });
      if (!existing) {
        throw new NotFoundException({
          code: 'TICKET_NOT_FOUND',
          message: 'Ticket not found.',
        });
      }

      if (dto.status && !isValidTicketTransition(existing.status as TicketStatus, dto.status)) {
        throw new UnprocessableEntityException({
          code: 'INVALID_STATE_TRANSITION',
          message: `Cannot transition ticket from ${existing.status} to ${dto.status}.`,
        });
      }

      if (existing.version !== expectedVersion) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: `Ticket version ${expectedVersion} is stale; current version is ${existing.version}.`,
        });
      }

      const data: Record<string, unknown> = {
        version: { increment: 1 },
      };
      if (dto.status !== undefined) {
        data.status = dto.status;
        if (dto.status === 'RESOLVED' && !existing.firstRespondedAt) {
          data.firstRespondedAt = new Date();
        }
      }
      if (dto.assigneeId !== undefined) {
        data.assigneeId = dto.assigneeId;
      }
      if (dto.priority !== undefined) {
        data.severity = dto.priority;
      }

      const res = await tx.ticket.updateMany({
        where: { id: ticketId, tenantId: principal.tenantId, version: expectedVersion },
        data,
      });

      if (res.count === 0) {
        const latest = await tx.ticket.findFirst({
          where: { id: ticketId, tenantId: principal.tenantId },
          select: { version: true },
        });
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: `Ticket version ${expectedVersion} is stale; current version is ${latest?.version ?? 'unknown'}.`,
        });
      }

      return tx.ticket.findFirstOrThrow({
        where: { id: ticketId, tenantId: principal.tenantId },
      });
    });

    await this.audit.record({
      tenantId: principal.tenantId,
      actorType: principal.actorType,
      actorId: principal.userId,
      action: 'ticket.updated',
      resourceType: 'ticket',
      resourceId: updated.id,
      afterDiff: { ...dto, version: updated.version },
      correlationId,
    });

    return { ticket: updated };
  }

  async onModuleDestroy(): Promise<void> {
    await this.slaQueue.close();
  }
}
