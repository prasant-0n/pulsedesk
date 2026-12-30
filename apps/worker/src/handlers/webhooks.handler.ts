import {
  WebhookDeliveryModel,
  WebhookEventModel,
  connectMongo,
  getPrismaClient,
  withTenantTransaction,
} from '@pulsedesk/db';
import {
  QUEUE_NAMES,
  SLA_MINUTES_BY_PRIORITY,
  SOCKET_ROOMS,
  type WebhookSource,
  decryptSecret,
  normalizeInboundWebhook,
  redactPii,
  signWebhookPayload,
  validateOutboundWebhookUrl,
} from '@pulsedesk/shared';
import type { Emitter } from '@socket.io/redis-emitter';
import type { Job, Queue } from 'bullmq';

export interface WebhookIngestJobData {
  tenantId: string;
  source: WebhookSource;
  eventId: string;
  traceId: string;
  aiDeferred?: boolean;
  correlationId: string;
}

export interface WebhookDispatchJobData {
  tenantId: string;
  deliveryId: string;
  endpointId: string;
  eventType: string;
  payload: Record<string, unknown>;
  correlationId: string;
}

export interface SlaMonitorJobData {
  tenantId: string;
  ticketId: string;
  version: number;
}

export async function handleWebhookIngest(
  job: Job<WebhookIngestJobData>,
  deps: {
    emitter: Emitter;
    aiTriageQueue: Queue;
    slaQueue: Queue;
    dispatchQueue: Queue;
  },
) {
  const { tenantId, source, eventId, traceId, aiDeferred, correlationId } = job.data;
  const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
  await connectMongo(mongoUri);

  const event = await WebhookEventModel.findOne({ _id: eventId, tenantId });
  if (!event) {
    throw new Error(`WebhookEvent ${eventId} not found for tenant ${tenantId}`);
  }

  await WebhookEventModel.updateOne(
    { _id: eventId, tenantId },
    { $set: { status: 'PROCESSING', attemptCount: job.attemptsMade + 1 } },
  );

  const normalized = normalizeInboundWebhook(
    source,
    (event.rawPayload ?? {}) as Record<string, unknown>,
    traceId,
  );
  const redactedDesc = redactPii(normalized.description);
  const redactedTitle = redactPii(normalized.title);
  const prisma = getPrismaClient();

  const result = await withTenantTransaction(prisma, tenantId, async (tx) => {
    // Thread deduplication so follow-ups attach to an existing active ticket
    if (normalized.threadId) {
      const existingByThread = await tx.ticket.findFirst({
        where: {
          tenantId,
          source,
          threadId: normalized.threadId,
          status: { not: 'RESOLVED' },
        },
      });
      if (existingByThread) {
        const updated = await tx.ticket.update({
          where: { id: existingByThread.id },
          data: {
            bodySanitized: `${existingByThread.bodySanitized}\n\n[Follow-up]: ${redactedDesc.sanitized}`,
            version: { increment: 1 },
          },
        });
        return { mode: 'updated' as const, ticket: updated };
      }
    }

    const existingByRef = await tx.ticket.findFirst({
      where: { tenantId, source, externalRef: normalized.externalRef },
    });
    if (existingByRef) {
      return { mode: 'existing' as const, ticket: existingByRef };
    }

    const slaMinutes = SLA_MINUTES_BY_PRIORITY[normalized.priority];
    const created = await tx.ticket.create({
      data: {
        tenantId,
        source,
        externalRef: normalized.externalRef,
        threadId: normalized.threadId,
        title: redactedTitle.sanitized,
        bodySanitized: redactedDesc.sanitized,
        severity: normalized.priority,
        category: normalized.category,
        status: 'OPEN',
        slaDueAt: new Date(Date.now() + slaMinutes * 60_000),
      },
    });
    return { mode: 'created' as const, ticket: created };
  });

  await WebhookEventModel.updateOne(
    { _id: eventId, tenantId },
    { $set: { status: 'PROCESSED', processedAt: new Date() } },
  );

  const eventName = result.mode === 'created' ? 'ticket:created' : 'ticket:updated';
  deps.emitter.to(SOCKET_ROOMS.triage(tenantId)).emit(eventName, {
    ticket: result.ticket,
    traceId,
    correlationId,
  });

  if (result.mode === 'created') {
    const slaMinutes = SLA_MINUTES_BY_PRIORITY[normalized.priority];
    await Promise.all([
      deps.slaQueue.add(
        'sla-warn',
        { tenantId, ticketId: result.ticket.id, version: result.ticket.version },
        {
          jobId: `sla-warn:${result.ticket.id}:v${result.ticket.version}`,
          delay: Math.max(1_000, Math.floor(slaMinutes * 60_000 * 0.8)),
        },
      ),
      deps.slaQueue.add(
        'sla-breach',
        { tenantId, ticketId: result.ticket.id, version: result.ticket.version },
        {
          jobId: `sla-breach:${result.ticket.id}:v${result.ticket.version}`,
          delay: slaMinutes * 60_000,
        },
      ),
    ]);
  }

  if (!aiDeferred) {
    await deps.aiTriageQueue.add(
      'ai-triage',
      {
        tenantId,
        ticketId: result.ticket.id,
        hasSensitivePaymentData: redactedDesc.hasSensitivePaymentData,
        correlationId,
      },
      {
        jobId: `triage:${result.ticket.id}:v${result.ticket.version}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
      },
    );
  }

  // Fan out outbound webhook deliveries to subscribed tenant endpoints
  const endpoints = await withTenantTransaction(prisma, tenantId, (tx) =>
    tx.webhookEndpoint.findMany({
      where: { tenantId, active: true, events: { has: eventName } },
      select: { id: true },
    }),
  );

  for (const ep of endpoints) {
    const delivery = await WebhookDeliveryModel.create({
      tenantId,
      endpointId: ep.id,
      eventType: eventName,
      payload: { ticketId: result.ticket.id, status: result.ticket.status, source, traceId },
      status: 'QUEUED',
      attemptCount: 0,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 86_400_000),
    });

    await deps.dispatchQueue.add(
      'dispatch-webhook',
      {
        tenantId,
        deliveryId: String(delivery._id),
        endpointId: ep.id,
        eventType: eventName,
        payload: delivery.payload as Record<string, unknown>,
        correlationId,
      },
      {
        jobId: `dispatch:${String(delivery._id)}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
      },
    );
  }

  return { mode: result.mode, ticketId: result.ticket.id };
}

export async function handleWebhookDispatch(job: Job<WebhookDispatchJobData>, dlqQueue: Queue) {
  const { tenantId, deliveryId, endpointId, eventType, payload, correlationId } = job.data;
  const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
  await connectMongo(mongoUri);

  const prisma = getPrismaClient();
  const endpoint = await withTenantTransaction(prisma, tenantId, (tx) =>
    tx.webhookEndpoint.findFirst({ where: { id: endpointId, tenantId, active: true } }),
  );

  if (!endpoint) {
    await WebhookDeliveryModel.updateOne(
      { _id: deliveryId, tenantId },
      { $set: { status: 'DEAD_LETTERED', lastError: 'Endpoint inactive or deleted' } },
    );
    return { skipped: true };
  }

  try {
    // Re-validate DNS/CIDR at delivery time to defend against DNS rebinding SSRF
    await validateOutboundWebhookUrl(endpoint.url);

    const secret = decryptSecret(endpoint.activeSecretEnc);
    const bodyStr = JSON.stringify({ event: eventType, tenantId, correlationId, data: payload });
    const sigHeader = signWebhookPayload(bodyStr, Math.floor(Date.now() / 1000), secret);

    const resp = await fetch(endpoint.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PulseDesk-Signature': sigHeader,
        'X-Correlation-ID': correlationId,
      },
      body: bodyStr,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }

    await WebhookDeliveryModel.updateOne(
      { _id: deliveryId, tenantId },
      {
        $set: {
          status: 'DELIVERED',
          httpStatus: resp.status,
          deliveredAt: new Date(),
          attemptCount: job.attemptsMade + 1,
        },
      },
    );
    return { delivered: true, status: resp.status };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Delivery failed';
    const maxAttempts = job.opts.attempts ?? 5;
    const isFinal = job.attemptsMade + 1 >= maxAttempts;

    await WebhookDeliveryModel.updateOne(
      { _id: deliveryId, tenantId },
      {
        $set: {
          status: isFinal ? 'DEAD_LETTERED' : 'FAILED_RETRYING',
          attemptCount: job.attemptsMade + 1,
          lastError: msg.slice(0, 500),
        },
      },
    );

    if (isFinal) {
      await dlqQueue.add(
        QUEUE_NAMES.WEBHOOK_DLQ,
        { tenantId, deliveryId, endpointId, eventType, lastError: msg },
        { jobId: `dlq:${deliveryId}` },
      );
    }

    throw err;
  }
}

export async function handleSlaMonitor(job: Job<SlaMonitorJobData>, emitter: Emitter) {
  const { tenantId, ticketId } = job.data;
  const prisma = getPrismaClient();

  const ticket = await withTenantTransaction(prisma, tenantId, async (tx) => {
    const current = await tx.ticket.findFirst({ where: { id: ticketId, tenantId } });
    if (!current || current.firstRespondedAt !== null || current.status === 'RESOLVED') {
      return null;
    }

    if (job.name === 'sla-breach') {
      const updatedCount = await tx.ticket.updateMany({
        where: { id: ticketId, tenantId, firstRespondedAt: null, slaBreached: false },
        data: { slaBreached: true, version: { increment: 1 } },
      });
      if (updatedCount.count === 0) {
        return null;
      }
      return {
        action: 'breached' as const,
        ticket: await tx.ticket.findFirstOrThrow({ where: { id: ticketId, tenantId } }),
      };
    }

    return { action: 'warning' as const, ticket: current };
  });

  if (!ticket) {
    return { skipped: true };
  }

  emitter
    .to(SOCKET_ROOMS.slaAlerts(tenantId))
    .emit(ticket.action === 'breached' ? 'sla:breached' : 'sla:warning', {
      ticketId,
      tenantId,
      slaDueAt: ticket.ticket.slaDueAt,
    });

  return { emitted: ticket.action, ticketId };
}
