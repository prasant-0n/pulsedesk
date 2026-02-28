import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  type OnModuleDestroy,
  UseGuards,
} from '@nestjs/common';
import { WebhookDeliveryModel, connectMongo } from '@pulsedesk/db';
import { QUEUE_NAMES } from '@pulsedesk/shared';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { REDIS_TOKEN } from '../../infra/infra.module.js';
import {
  type AuthenticatedPrincipal,
  CurrentUser,
  JwtAuthGuard,
  RbacGuard,
  RequirePermissions,
} from '../auth/auth.guards.js';

@Controller('api/v1')
@UseGuards(JwtAuthGuard, RbacGuard)
export class OpsController implements OnModuleDestroy {
  private readonly queues: Array<{ name: string; queue: Queue }>;

  constructor(@Inject(REDIS_TOKEN) private readonly redis: Redis) {
    this.queues = Object.values(QUEUE_NAMES).map((name) => ({
      name,
      queue: new Queue(name, { connection: this.redis }),
    }));
  }

  @Get('ops/queues')
  @RequirePermissions('telemetry:read')
  @HttpCode(HttpStatus.OK)
  async getQueues() {
    const stats = await Promise.all(
      this.queues.map(async ({ name, queue }) => {
        const counts = await queue.getJobCounts(
          'waiting',
          'active',
          'completed',
          'failed',
          'delayed',
        );
        return { name, counts };
      }),
    );
    return { queues: stats, timestamp: new Date().toISOString() };
  }

  @Get('webhooks/deliveries')
  @RequirePermissions('webhooks:read')
  @HttpCode(HttpStatus.OK)
  async listDeliveries(@CurrentUser() user: AuthenticatedPrincipal) {
    const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
    await connectMongo(uri);
    const items = await WebhookDeliveryModel.find({ tenantId: user.tenantId })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return { items };
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled(this.queues.map((q) => q.queue.close()));
  }
}
