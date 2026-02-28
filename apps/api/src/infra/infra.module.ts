import { Global, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  connectMongo,
  createRedisClient,
  disconnectMongo,
  disconnectPrisma,
  getPrismaClient,
} from '@pulsedesk/db';
import type { PrismaClient } from '@pulsedesk/db';
import type { Redis } from 'ioredis';
import { MetricsService } from '../common/metrics.service.js';
import { AuditService } from './audit.service.js';
import { RateLimiterService } from './rate-limiter.service.js';

export const PRISMA_TOKEN = Symbol('PRISMA_TOKEN');
export const REDIS_TOKEN = Symbol('REDIS_TOKEN');

@Global()
@Module({
  providers: [
    {
      provide: PRISMA_TOKEN,
      useFactory: (): PrismaClient => getPrismaClient(),
    },
    {
      provide: REDIS_TOKEN,
      useFactory: (): Redis => {
        const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6381';
        return createRedisClient(redisUrl);
      },
    },
    MetricsService,
    RateLimiterService,
    AuditService,
  ],
  exports: [PRISMA_TOKEN, REDIS_TOKEN, MetricsService, RateLimiterService, AuditService],
})
export class InfraModule implements OnModuleInit, OnModuleDestroy {
  constructor() {}

  async onModuleInit(): Promise<void> {
    const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
    await connectMongo(mongoUri).catch(() => {
      // Allow API boot when Mongo is temporarily unreachable; /health/ready reports degraded
    });
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([disconnectPrisma(), disconnectMongo()]);
  }
}
