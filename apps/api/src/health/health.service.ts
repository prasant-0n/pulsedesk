import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  connectMongo,
  createRedisClient,
  disconnectMongo,
  disconnectPrisma,
  getPrismaClient,
} from '@pulsedesk/db';
import type { Redis } from 'ioredis';

export interface ReadinessCheckResult {
  ready: boolean;
  checks: {
    postgres: 'ok' | 'down';
    mongodb: 'ok' | 'down';
    redis: 'ok' | 'down';
  };
}

@Injectable()
export class HealthService implements OnModuleDestroy {
  private redisClient: Redis | undefined;

  private getRedis(): Redis {
    if (!this.redisClient) {
      const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6381';
      this.redisClient = createRedisClient(redisUrl, {
        lazyConnect: true,
        connectTimeout: 2000,
        commandTimeout: 2000,
      });
    }
    return this.redisClient;
  }

  async checkReadiness(): Promise<ReadinessCheckResult> {
    const [pgOk, mongoOk, redisOk] = await Promise.all([
      this.checkPostgres(),
      this.checkMongo(),
      this.checkRedis(),
    ]);

    return {
      ready: pgOk && mongoOk && redisOk,
      checks: {
        postgres: pgOk ? 'ok' : 'down',
        mongodb: mongoOk ? 'ok' : 'down',
        redis: redisOk ? 'ok' : 'down',
      },
    };
  }

  private async checkPostgres(): Promise<boolean> {
    try {
      const prisma = getPrismaClient();
      await prisma.$queryRawUnsafe('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  private async checkMongo(): Promise<boolean> {
    try {
      const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
      const mongoose = await connectMongo(uri);
      await mongoose.connection.db?.admin().ping();
      return mongoose.connection.readyState === 1;
    } catch {
      return false;
    }
  }

  private async checkRedis(): Promise<boolean> {
    try {
      const redis = this.getRedis();
      if (redis.status === 'wait') {
        await redis.connect();
      }
      const pong = await redis.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([
      disconnectPrisma(),
      disconnectMongo(),
      this.redisClient ? this.redisClient.quit() : Promise.resolve(),
    ]);
  }
}
