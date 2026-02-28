import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import {
  AiTriageModule,
  AuthModule,
  KnowledgeModule,
  TelemetryModule,
  TicketsModule,
  WebhooksModule,
} from './modules/domain.modules.js';

@Module({
  imports: [
    AuthModule,
    TicketsModule,
    WebhooksModule,
    KnowledgeModule,
    AiTriageModule,
    TelemetryModule,
  ],
  controllers: [HealthController],
  providers: [HealthService],
})
export class AppModule {}
