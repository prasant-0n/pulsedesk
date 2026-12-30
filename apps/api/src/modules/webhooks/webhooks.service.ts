import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  type PrismaClient,
  WebhookDeliveryModel,
  WebhookEventModel,
  connectMongo,
  withTenantTransaction,
} from '@pulsedesk/db';
import {
  type CreateWebhookEndpointDto,
  QUEUE_NAMES,
  REDIS_KEYS,
  type WebhookSource,
  WebhookSourceSchema,
  decodeCursor,
  encryptSecret,
  encodeCursor,
  validateOutboundWebhookUrl,
  verifyWebhookSignature,
} from '@pulsedesk/shared';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { AuditService } from '../../infra/audit.service.js';
import { PRISMA_TOKEN, REDIS_TOKEN } from '../../infra/infra.module.js';
import { RateLimiterService } from '../../infra/rate-limiter.service.js';
import type { AuthenticatedPrincipal } from '../auth/auth.guards.js';

export function deriveTenantInboundSecret(tenantId: string, masterKeyHex?: string): string {
  const key =
    masterKeyHex ??
    process.env.WEBHOOK_MASTER_KEY_HEX ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  return `whsec_${createHmac('sha256', key).update(`inbound:${tenantId}`).digest('hex')}`;
}

@Injectable()
export class WebhooksService implements OnModuleDestroy {
  private readonly ingestQueue: Queue;
  private readonly dispatchQueue: Queue;

  constructor(
    @Inject(PRISMA_TOKEN) private readonly prisma: PrismaClient,
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
    @Inject(RateLimiterService) private readonly rateLimiter: RateLimiterService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    this.ingestQueue = new Queue(QUEUE_NAMES.WEBHOOK_INGEST, { connection: this.redis });
    this.dispatchQueue = new Queue(QUEUE_NAMES.WEBHOOK_DISPATCH, { connection: this.redis });
  }

  async ingestInbound(params: {
    sourceRaw: string;
    tenantIdentifier: string | undefined;
    signatureHeader: string | undefined;
    idempotencyKey: string | undefined;
    rawBody: Buffer;
    headers: Record<string, string | string[] | undefined>;
    ip: string;
    correlationId: string;
  }) {
    const sourceParsed = WebhookSourceSchema.safeParse(params.sourceRaw);
    if (!sourceParsed.success) {
      throw new BadRequestException({
        code: 'UNSUPPORTED_WEBHOOK_SOURCE',
        message: `Unsupported webhook source: ${params.sourceRaw}`,
      });
    }
    const source: WebhookSource = sourceParsed.data;

    // IP sliding-window defense before DB/JSON work
    const ipLimit = await this.rateLimiter.check(
      this.redis,
      `pd:rl:webhook_ip:${params.ip}`,
      120,
      60_000,
    );
    if (!ipLimit.allowed) {
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Webhook ingress IP rate limit exceeded.',
          retryAfterSec: ipLimit.retryAfterSec,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (!params.tenantIdentifier) {
      throw new BadRequestException({
        code: 'MISSING_TENANT_HEADER',
        message: 'x-pulsedesk-tenant header is required.',
      });
    }

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      params.tenantIdentifier,
    );
    const tenant = await this.prisma.tenant.findUnique({
      where: isUuid ? { id: params.tenantIdentifier } : { slug: params.tenantIdentifier },
    });
    if (!tenant) {
      throw new UnauthorizedException({
        code: 'UNKNOWN_WEBHOOK_TENANT',
        message: 'Invalid tenant identifier.',
      });
    }

    const candidateSecrets = [deriveTenantInboundSecret(tenant.id)];
    if (process.env.WEBHOOK_PREVIOUS_MASTER_KEY_HEX) {
      candidateSecrets.push(
        deriveTenantInboundSecret(tenant.id, process.env.WEBHOOK_PREVIOUS_MASTER_KEY_HEX),
      );
    }

    // Pre-parse HMAC-SHA256 verification on raw bytes
    const sigCheck = verifyWebhookSignature(
      params.rawBody,
      params.signatureHeader,
      candidateSecrets,
    );
    if (!sigCheck.valid) {
      throw new UnauthorizedException({
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: `Webhook signature verification failed (${sigCheck.reason}).`,
      });
    }

    // Per-tenant rate limit
    const tenantLimit = await this.rateLimiter.check(
      this.redis,
      REDIS_KEYS.rateLimit(tenant.id, `webhook:${source}`),
      tenant.rateLimitRpm,
      60_000,
    );
    if (!tenantLimit.allowed) {
      throw new HttpException(
        {
          code: 'TENANT_RATE_LIMITED',
          message: 'Tenant webhook rate limit exceeded.',
          retryAfterSec: tenantLimit.retryAfterSec,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const payloadHash = createHash('sha256').update(params.rawBody).digest('hex');
    const idempotencyKey = params.idempotencyKey?.trim() || payloadHash;

    // L1 Redis Idempotency (24h)
    const l1Key = REDIS_KEYS.idempotency(tenant.id, source, idempotencyKey);
    const traceId = `wh_${randomUUID()}`;
    const l1Val = JSON.stringify({ traceId, payloadHash });
    const l1Acquired = await this.redis.set(l1Key, l1Val, 'PX', 86_400_000, 'NX');
    if (!l1Acquired) {
      const existingRaw = await this.redis.get(l1Key);
      if (existingRaw) {
        const existing = JSON.parse(existingRaw) as { traceId: string; payloadHash: string };
        if (existing.payloadHash !== payloadHash) {
          throw new ConflictException({
            code: 'PAYLOAD_HASH_CONFLICT',
            message: 'Idempotency key reused with a mismatched webhook payload.',
          });
        }
        return { deduplicated: true, traceId: existing.traceId };
      }
    }

    // Safe to JSON.parse only AFTER raw-body size cap, rate limit, HMAC, and L1 check
    let parsedPayload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(params.rawBody.toString('utf8')) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('Payload must be a JSON object');
      }
      parsedPayload = parsed as Record<string, unknown>;
    } catch {
      await this.redis.del(l1Key).catch(() => undefined);
      throw new BadRequestException({
        code: 'INVALID_JSON_PAYLOAD',
        message: 'Webhook body must be a valid JSON object.',
      });
    }

    // Backpressure check
    const waitingCount = await this.ingestQueue.getWaitingCount();
    if (waitingCount > 2000) {
      await this.redis.del(l1Key).catch(() => undefined);
      throw new ServiceUnavailableException({
        code: 'QUEUE_BACKPRESSURE_SHED',
        message: 'Webhook ingest queue saturated; please retry.',
        retryAfterSec: 10,
      });
    }
    const aiDeferred = waitingCount > 500;

    // L2 MongoDB Unique Index Idempotency
    const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
    await connectMongo(mongoUri);

    let eventId: string;
    try {
      const doc = await WebhookEventModel.create({
        tenantId: tenant.id,
        source,
        idempotencyKey,
        signatureKeyId: 'v1',
        payloadHash,
        headers: {
          'content-type': params.headers['content-type'],
          'user-agent': params.headers['user-agent'],
        },
        rawPayload: parsedPayload,
        status: 'QUEUED',
        attemptCount: 0,
        traceId,
        receivedAt: new Date(),
        expiresAt: new Date(Date.now() + 30 * 86_400_000),
      });
      eventId = String(doc._id);
    } catch (err: unknown) {
      const mongoErr = err as { code?: number };
      if (mongoErr.code === 11000) {
        const existing = await WebhookEventModel.findOne({
          tenantId: tenant.id,
          source,
          idempotencyKey,
        }).lean();
        if (existing && existing.payloadHash !== payloadHash) {
          throw new ConflictException({
            code: 'PAYLOAD_HASH_CONFLICT',
            message: 'Idempotency key reused with a mismatched webhook payload.',
          });
        }
        return { deduplicated: true, traceId: existing?.traceId ?? traceId };
      }
      throw err;
    }

    await this.ingestQueue.add(
      'ingest-webhook',
      {
        tenantId: tenant.id,
        source,
        eventId,
        traceId,
        aiDeferred,
        correlationId: params.correlationId,
      },
      {
        jobId: `${tenant.id}:${source}:${idempotencyKey}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
      },
    );

    return {
      deduplicated: false,
      eventId,
      traceId,
      aiDeferred,
    };
  }

  async listEndpoints(tenantId: string, cursor?: string, limit = 25) {
    const decoded = cursor ? decodeCursor(cursor) : null;
    const rows = await withTenantTransaction(this.prisma, tenantId, (tx) => {
      const andClauses: Record<string, unknown>[] = [{ tenantId }];
      if (decoded) {
        const ts = new Date(decoded.ts);
        andClauses.push({
          OR: [{ createdAt: { lt: ts } }, { createdAt: ts, id: { lt: decoded.id } }],
        });
      }
      return tx.webhookEndpoint.findMany({
        where: { AND: andClauses },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true,
          tenantId: true,
          url: true,
          events: true,
          active: true,
          secretGraceUntil: true,
          createdAt: true,
        },
      });
    });

    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map((ep) => ({
      ...ep,
      signingSecretMasked: 'whsec_••••••••',
    }));
    const last = rows[limit - 1];

    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  async createEndpoint(
    principal: AuthenticatedPrincipal,
    dto: CreateWebhookEndpointDto,
    correlationId: string,
  ) {
    try {
      await validateOutboundWebhookUrl(dto.url);
    } catch (err: unknown) {
      throw new UnprocessableEntityException({
        code: 'SSRF_BLOCKED',
        message:
          err instanceof Error ? err.message : 'Outbound webhook URL blocked by SSRF policy.',
      });
    }

    const signingSecretOnce = `whsec_${randomBytes(24).toString('hex')}`;
    const activeSecretEnc = encryptSecret(signingSecretOnce);

    const endpoint = await withTenantTransaction(this.prisma, principal.tenantId, (tx) =>
      tx.webhookEndpoint.create({
        data: {
          tenantId: principal.tenantId,
          url: dto.url,
          events: dto.events,
          activeSecretEnc,
          active: true,
        },
        select: {
          id: true,
          tenantId: true,
          url: true,
          events: true,
          active: true,
          createdAt: true,
        },
      }),
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorType: principal.actorType,
      actorId: principal.userId,
      action: 'webhook_endpoint.created',
      resourceType: 'webhook_endpoint',
      resourceId: endpoint.id,
      afterDiff: { url: endpoint.url, events: endpoint.events },
      correlationId,
    });

    return { endpoint, signingSecretOnce };
  }

  async replayDelivery(
    principal: AuthenticatedPrincipal,
    deliveryId: string,
    correlationId: string,
  ) {
    const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
    await connectMongo(mongoUri);

    const delivery = await WebhookDeliveryModel.findOne({
      _id: deliveryId,
      tenantId: principal.tenantId,
    });
    if (!delivery) {
      throw new NotFoundException({
        code: 'DELIVERY_NOT_FOUND',
        message: 'Webhook delivery record not found.',
      });
    }
    if (delivery.status !== 'DEAD_LETTERED' && delivery.status !== 'FAILED_RETRYING') {
      throw new UnprocessableEntityException({
        code: 'DELIVERY_NOT_REPLAYABLE',
        message: `Delivery in status ${delivery.status} cannot be replayed.`,
      });
    }

    await WebhookDeliveryModel.updateOne(
      { _id: deliveryId, tenantId: principal.tenantId },
      { $set: { status: 'QUEUED' } },
    );

    const jobId = `replay_${deliveryId}_${Date.now()}`;
    await this.dispatchQueue.add(
      'dispatch-webhook',
      {
        tenantId: principal.tenantId,
        deliveryId,
        endpointId: delivery.endpointId,
        eventType: delivery.eventType,
        payload: delivery.payload,
        correlationId,
      },
      {
        jobId,
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
      },
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorType: principal.actorType,
      actorId: principal.userId,
      action: 'webhook_delivery.replayed',
      resourceType: 'webhook_delivery',
      resourceId: deliveryId,
      correlationId,
    });

    return { deliveryId, jobId };
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.ingestQueue.close(), this.dispatchQueue.close()]);
  }
}
