import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  AiRunAuditModel,
  type PrismaClient,
  connectMongo,
  withTenantTransaction,
} from '@pulsedesk/db';
import { QUEUE_NAMES, REDIS_KEYS, SOCKET_ROOMS, runTriagePipeline } from '@pulsedesk/shared';
import { Emitter } from '@socket.io/redis-emitter';
import { Queue } from 'bullmq';
import type { Response } from 'express';
import type { Redis } from 'ioredis';
import { AuditService } from '../../infra/audit.service.js';
import { PRISMA_TOKEN, REDIS_TOKEN } from '../../infra/infra.module.js';
import { RateLimiterService } from '../../infra/rate-limiter.service.js';
import type { AuthenticatedPrincipal } from '../auth/auth.guards.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';

function writeSseFrame(res: Response, event: string, data: unknown): void {
  if (res.writableEnded) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

@Injectable()
export class AiTriageService implements OnModuleDestroy {
  private readonly emitter: Emitter;
  private readonly notificationQueue: Queue;

  constructor(
    @Inject(PRISMA_TOKEN) private readonly prisma: PrismaClient,
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
    @Inject(KnowledgeService) private readonly knowledge: KnowledgeService,
    @Inject(RateLimiterService) private readonly rateLimiter: RateLimiterService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    this.emitter = new Emitter(this.redis);
    this.notificationQueue = new Queue(QUEUE_NAMES.NOTIFICATION_DISPATCH, {
      connection: this.redis,
    });
  }

  async streamTriage(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    ticketId: string;
    correlationId: string;
    signal: AbortSignal;
    res: Response;
  }): Promise<void> {
    if (params.principal.tenantId !== params.tenantId) {
      throw new ForbiddenException({
        code: 'TENANT_MISMATCH',
        message: 'Cannot triage tickets outside authenticated tenant.',
      });
    }

    const rl = await this.rateLimiter.check(
      this.redis,
      REDIS_KEYS.rateLimit(params.tenantId, 'ai-triage'),
      30,
      60_000,
    );
    if (!rl.allowed) {
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'AI triage rate limit exceeded.',
          retryAfterSec: rl.retryAfterSec,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const { tenant, ticket } = await withTenantTransaction(
      this.prisma,
      params.tenantId,
      async (tx) => {
        const [t, tkt] = await Promise.all([
          tx.tenant.findUniqueOrThrow({ where: { id: params.tenantId } }),
          tx.ticket.findFirst({ where: { id: params.ticketId, tenantId: params.tenantId } }),
        ]);
        if (!tkt) {
          throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found.' });
        }
        return { tenant: t, ticket: tkt };
      },
    );

    const todayKey = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const quotaKey = REDIS_KEYS.aiDailyTokens(params.tenantId, todayKey);
    const usedTokens = Number((await this.redis.get(quotaKey)) ?? '0');

    params.res.status(HttpStatus.OK);
    params.res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    params.res.setHeader('Cache-Control', 'no-cache, no-transform');
    params.res.setHeader('Connection', 'keep-alive');
    params.res.setHeader('X-Accel-Buffering', 'no');
    params.res.flushHeaders?.();

    const heartbeat = setInterval(() => {
      if (!params.res.writableEnded) {
        params.res.write(': ping\n\n');
      }
    }, 15_000);

    try {
      if (usedTokens >= tenant.aiTokenBudgetDaily) {
        writeSseFrame(params.res, 'escalated', {
          ticketId: ticket.id,
          escalationReason: 'AI_QUOTA_EXHAUSTED',
          effectiveConfidence: 0,
          assignedQueue: 'human-triage',
        });
        writeSseFrame(params.res, 'done', { ticketId: ticket.id, status: 'completed' });
        return;
      }

      writeSseFrame(params.res, 'stage', {
        ticketId: ticket.id,
        stage: 'rag_retrieval',
        timestamp: new Date().toISOString(),
      });

      const retrievedChunks = await this.knowledge.retrieveHybrid(
        params.tenantId,
        { query: `${ticket.title}\n${ticket.bodySanitized}`, limit: 6 },
        params.signal,
      );

      writeSseFrame(params.res, 'retrieval', {
        ticketId: ticket.id,
        chunks: retrievedChunks.map((c) => ({
          chunkId: c.chunkId,
          docId: c.docId,
          title: c.title,
          rrfScore: c.rrfScore,
        })),
      });

      const result = await runTriagePipeline({
        ticketTitle: ticket.title,
        ticketBody: ticket.bodySanitized,
        retrievedChunks,
        tenantAutoReplyEnabled: tenant.autoReplyEnabled,
        signal: params.signal,
        onStage: (stage) => {
          writeSseFrame(params.res, 'stage', {
            ticketId: ticket.id,
            stage,
            timestamp: new Date().toISOString(),
          });
        },
        onTokenDelta: (delta) => {
          writeSseFrame(params.res, 'token', {
            ticketId: ticket.id,
            delta,
            field: 'draftReply',
          });
        },
      });

      if (params.signal.aborted) {
        writeSseFrame(params.res, 'done', { ticketId: ticket.id, status: 'aborted' });
        return;
      }

      const totalTokens = result.usage.promptTokens + result.usage.completionTokens;
      const newTotal = await this.redis.incrby(quotaKey, totalTokens);
      if (newTotal === totalTokens) {
        await this.redis.expire(quotaKey, 86_400);
      }

      const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
      await connectMongo(mongoUri);
      await AiRunAuditModel.create({
        tenantId: params.tenantId,
        ticketId: ticket.id,
        model: result.usage.model,
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        costUsd: result.usage.costUsd,
        latencyMs: result.usage.latencyMs,
        effectiveConfidence: result.outcome.effectiveConfidence,
        escalationReason: result.outcome.escalationReason,
        ruleViolations: result.ruleViolations,
        createdAt: new Date(),
      });

      const updatedTicket = await withTenantTransaction(this.prisma, params.tenantId, (tx) =>
        tx.ticket.update({
          where: { id: ticket.id },
          data: {
            status: result.outcome.status,
            aiConfidence: result.outcome.effectiveConfidence,
            category: result.decision?.category ?? ticket.category,
            severity: result.decision?.priority ?? ticket.severity,
            version: { increment: 1 },
          },
        }),
      );

      if (result.outcome.status === 'ESCALATED_TO_HUMAN') {
        writeSseFrame(params.res, 'escalated', {
          ticketId: ticket.id,
          escalationReason: result.outcome.escalationReason,
          effectiveConfidence: result.outcome.effectiveConfidence,
          assignedQueue: 'human-triage',
        });
        this.emitter.to(SOCKET_ROOMS.triage(params.tenantId)).emit('ticket:escalated', {
          ticket: updatedTicket,
          escalationReason: result.outcome.escalationReason,
        });
      } else {
        writeSseFrame(params.res, 'structured_result', {
          ticketId: ticket.id,
          decision: result.decision,
          effectiveConfidence: result.outcome.effectiveConfidence,
          status: result.outcome.status,
          usage: result.usage,
        });
        this.emitter.to(SOCKET_ROOMS.triage(params.tenantId)).emit('ticket:triaged', {
          ticket: updatedTicket,
          decision: result.decision,
          effectiveConfidence: result.outcome.effectiveConfidence,
        });

        if (result.outcome.status === 'AUTO_SEND_ELIGIBLE' && result.decision) {
          await this.notificationQueue.add(
            'send-auto-reply',
            {
              tenantId: params.tenantId,
              ticketId: ticket.id,
              draftReply: result.decision.draftReply,
              correlationId: params.correlationId,
            },
            { jobId: `notify:${ticket.id}:v${updatedTicket.version}` },
          );
        }
      }

      await this.audit.record({
        tenantId: params.tenantId,
        actorType: 'USER',
        actorId: params.principal.userId,
        action: 'ai.triage_streamed',
        resourceType: 'ticket',
        resourceId: ticket.id,
        afterDiff: {
          status: result.outcome.status,
          effectiveConfidence: result.outcome.effectiveConfidence,
          escalationReason: result.outcome.escalationReason,
        },
        correlationId: params.correlationId,
      });

      writeSseFrame(params.res, 'done', { ticketId: ticket.id, status: 'completed' });
    } catch (err: unknown) {
      writeSseFrame(params.res, 'error', {
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'AI triage stream failed.',
        retryable: true,
      });
    } finally {
      clearInterval(heartbeat);
      if (!params.res.writableEnded) {
        params.res.end();
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.notificationQueue.close();
  }
}
