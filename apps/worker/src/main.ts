import { createHash } from 'node:crypto';
import {
  AiRunAuditModel,
  AuditLogModel,
  KbChunkModel,
  WebhookEventModel,
  connectMongo,
  createRedisClient,
  disconnectMongo,
  disconnectPrisma,
  getPrismaClient,
} from '@pulsedesk/db';
import { QUEUE_NAMES, type QueueName } from '@pulsedesk/shared';
import { Emitter } from '@socket.io/redis-emitter';
import { Queue, Worker, type Job } from 'bullmq';
import pino from 'pino';
import {
  type AiTriageJobData,
  type KbIndexingJobData,
  type NotificationDispatchJobData,
  handleAiTriage,
  handleKbIndexing,
  handleNotificationDispatch,
} from './handlers/ai.handler.js';
import {
  type SlaMonitorJobData,
  type WebhookDispatchJobData,
  type WebhookIngestJobData,
  handleSlaMonitor,
  handleWebhookDispatch,
  handleWebhookIngest,
} from './handlers/webhooks.handler.js';

const logger = pino({
  name: 'pulsedesk-worker',
  level: process.env.LOG_LEVEL ?? 'info',
});

const ACTIVE_QUEUES: readonly QueueName[] = [
  QUEUE_NAMES.WEBHOOK_INGEST,
  QUEUE_NAMES.AI_TRIAGE,
  QUEUE_NAMES.KB_INDEXING,
  QUEUE_NAMES.NOTIFICATION_DISPATCH,
  QUEUE_NAMES.WEBHOOK_DISPATCH,
  QUEUE_NAMES.SLA_MONITOR,
  QUEUE_NAMES.TENANT_ERASURE,
];

async function handleTenantErasure(
  job: Job<{ tenantId: string; requestedBy: string; correlationId: string }>,
) {
  const { tenantId, requestedBy, correlationId } = job.data;
  const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
  await connectMongo(mongoUri);

  await Promise.all([
    KbChunkModel.deleteMany({ tenantId }),
    WebhookEventModel.deleteMany({ tenantId }),
    AiRunAuditModel.deleteMany({ tenantId }),
  ]);

  const prisma = getPrismaClient();
  await prisma.tenant.deleteMany({ where: { id: tenantId } });

  const actorHash = createHash('sha256').update(requestedBy).digest('hex');
  await AuditLogModel.create({
    tenantId,
    actorType: 'SYSTEM',
    actorId: actorHash,
    action: 'tenant.erasure_completed',
    resourceType: 'tenant',
    resourceId: tenantId,
    correlationId,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 365 * 86_400_000),
  });

  logger.info({ tenantId, jobId: job.id }, 'Completed GDPR tenant erasure');
  return { erased: true, tenantId };
}

async function bootstrap(): Promise<void> {
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6381';
  const connection = createRedisClient(redisUrl);
  const emitter = new Emitter(connection);

  const aiTriageQueue = new Queue(QUEUE_NAMES.AI_TRIAGE, { connection });
  const slaQueue = new Queue(QUEUE_NAMES.SLA_MONITOR, { connection });
  const dispatchQueue = new Queue(QUEUE_NAMES.WEBHOOK_DISPATCH, { connection });
  const dlqQueue = new Queue(QUEUE_NAMES.WEBHOOK_DLQ, { connection });
  const notificationQueue = new Queue(QUEUE_NAMES.NOTIFICATION_DISPATCH, { connection });

  const workers = ACTIVE_QUEUES.map((queueName) => {
    const worker = new Worker(
      queueName,
      async (job: Job) => {
        switch (queueName) {
          case QUEUE_NAMES.WEBHOOK_INGEST:
            return handleWebhookIngest(job as Job<WebhookIngestJobData>, {
              emitter,
              aiTriageQueue,
              slaQueue,
              dispatchQueue,
            });
          case QUEUE_NAMES.AI_TRIAGE:
            return handleAiTriage(job as Job<AiTriageJobData>, {
              redis: connection,
              emitter,
              notificationQueue,
            });
          case QUEUE_NAMES.KB_INDEXING:
            return handleKbIndexing(job as Job<KbIndexingJobData>, connection);
          case QUEUE_NAMES.NOTIFICATION_DISPATCH:
            return handleNotificationDispatch(
              job as Job<NotificationDispatchJobData>,
              emitter,
            );
          case QUEUE_NAMES.WEBHOOK_DISPATCH:
            return handleWebhookDispatch(job as Job<WebhookDispatchJobData>, dlqQueue);
          case QUEUE_NAMES.SLA_MONITOR:
            return handleSlaMonitor(job as Job<SlaMonitorJobData>, emitter);
          case QUEUE_NAMES.TENANT_ERASURE:
            return handleTenantErasure(
              job as Job<{ tenantId: string; requestedBy: string; correlationId: string }>,
            );
        }
      },
      { connection },
    );

    worker.on('failed', (job, err) => {
      logger.error({ queueName, jobId: job?.id, err }, 'BullMQ job failed');
    });

    return worker;
  });

  logger.info({ queues: ACTIVE_QUEUES }, 'PulseDesk AI Worker started');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down PulseDesk AI Worker');
    await Promise.all(workers.map((w) => w.close()));
    await Promise.allSettled([
      aiTriageQueue.close(),
      slaQueue.close(),
      dispatchQueue.close(),
      dlqQueue.close(),
      notificationQueue.close(),
      connection.quit(),
      disconnectMongo(),
      disconnectPrisma(),
    ]);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err: unknown) => {
  logger.error({ err }, 'Failed to start PulseDesk AI Worker');
  process.exit(1);
});
