import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import pino from 'pino';
import { AppModule } from './app.module.js';
import { correlationMiddleware } from './common/correlation.middleware.js';
import { ProblemDetailsFilter } from './common/problem-details.filter.js';

const logger = pino({
  name: 'pulsedesk-api',
  level: process.env.LOG_LEVEL ?? 'info',
  redact: ['req.headers.authorization', 'req.headers.cookie'],
});

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    logger: ['error', 'warn', 'log'],
  });

  app.use(helmet());
  app.use(cookieParser(process.env.COOKIE_SECRET));
  app.use(correlationMiddleware);

  const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  logger.info({ port }, 'PulseDesk AI API listening');
}

bootstrap().catch((err: unknown) => {
  logger.error({ err }, 'Failed to bootstrap PulseDesk AI API');
  process.exit(1);
});
