import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DemoWebhookController } from './demo-webhook.controller.js';
import { WebhooksController } from './webhooks.controller.js';
import { WebhooksService } from './webhooks.service.js';

@Module({
  imports: [AuthModule],
  controllers: [WebhooksController, DemoWebhookController],
  providers: [WebhooksService],
  exports: [WebhooksService],
})
export class WebhooksModule {}
