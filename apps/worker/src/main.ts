import { createRedisClient } from '@pulsedesk/db';
import { QUEUE_NAMES, type QueueName } from '@pulsedesk/shared';
import { Emitter } from '@socket.io/redis-emitter';
import { Worker, type Job } from 'bullmq';
import pino from 'pino';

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

async function bootstrap(): Promise<void> {
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
  const connection = createRedisClient(redisUrl);
  const emitter = new Emitter(connection);

  const workers = ACTIVE_QUEUES.map((queueName) => {
    const worker = new Worker(
      queueName,
      async (job: Job) => {
        logger.info({ queueName, jobId: job.id, name: job.name }, 'Processing BullMQ job');
        return { processed: true, queueName, jobId: job.id };
      },
      { connection },
    );

    worker.on('failed', (job, err) => {
      logger.error({ queueName, jobId: job?.id, err }, 'BullMQ job failed');
    });

    return worker;
  });

  logger.info(
    { queues: ACTIVE_QUEUES, emitterReady: Boolean(emitter) },
    'PulseDesk AI Worker started',
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down PulseDesk AI Worker');
    await Promise.all(workers.map((w) => w.close()));
    await connection.quit();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err: unknown) => {
  logger.error({ err }, 'Failed to start PulseDesk AI Worker');
  process.exit(1);
});
