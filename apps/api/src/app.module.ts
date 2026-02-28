import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { InfraModule } from './infra/infra.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import {
  AiTriageModule,
  KnowledgeModule,
  TelemetryModule,
  TicketsModule,
  WebhooksModule,
} from './modules/domain.modules.js';
import { SecurityModule } from './modules/security/security.module.js';

@Module({
  imports: [
    InfraModule,
    AuthModule,
    SecurityModule,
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
