import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createProblemDetails } from '@pulsedesk/shared';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import pino from 'pino';
import { AppModule } from './app.module.js';
import { correlationMiddleware } from './common/correlation.middleware.js';
import { ProblemDetailsFilter } from './common/problem-details.filter.js';
import { RedisIoAdapter } from './modules/realtime/redis-io.adapter.js';

const logger = pino({
  name: 'pulsedesk-api',
  level: process.env.LOG_LEVEL ?? 'info',
  redact: ['req.headers.authorization', 'req.headers.cookie'],
});

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    logger: ['error', 'warn', 'log'],
  });

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cookieParser(process.env.COOKIE_SECRET));
  app.use(correlationMiddleware);

  // Pre-parse raw-body 256kb guard strictly for inbound webhooks (DoS & HMAC before JSON.parse)
  const rawWebhookParser = express.raw({ type: '*/*', limit: '256kb' });
  const jsonParser = express.json({ limit: '1mb' });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/v1/webhooks/inbound')) {
      rawWebhookParser(req, res, (err: unknown) => {
        if (
          err &&
          typeof err === 'object' &&
          (err as { type?: string }).type === 'entity.too.large'
        ) {
          const correlationId =
            (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';
          res
            .status(413)
            .type('application/problem+json')
            .json(
              createProblemDetails({
                status: 413,
                title: 'Payload Too Large',
                detail: 'Inbound webhook payload exceeds 256kb limit.',
                code: 'PAYLOAD_TOO_LARGE',
                slug: 'payload-too-large',
                correlationId,
              }),
            );
          return;
        }
        next(err);
      });
      return;
    }
    jsonParser(req, res, next);
  });

  const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  app.useGlobalFilters(new ProblemDetailsFilter());

  const redisIoAdapter = new RedisIoAdapter(app);
  await redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);

  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  logger.info({ port }, 'PulseDesk AI API listening');
}

bootstrap().catch((err: unknown) => {
  logger.error({ err }, 'Failed to bootstrap PulseDesk AI API');
  process.exit(1);
});
