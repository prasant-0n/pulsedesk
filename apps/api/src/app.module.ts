import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { InfraModule } from './infra/infra.module.js';
import { AiTriageModule } from './modules/ai-triage/ai-triage.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { OpenApiController } from './modules/docs/openapi.controller.js';
import { KnowledgeModule } from './modules/knowledge/knowledge.module.js';
import { OpsController } from './modules/ops/ops.controller.js';
import { RealtimeModule } from './modules/realtime/realtime.module.js';
import { SecurityModule } from './modules/security/security.module.js';
import { TelemetryModule } from './modules/telemetry/telemetry.module.js';
import { TicketsModule } from './modules/tickets/tickets.module.js';
import { WebhooksModule } from './modules/webhooks/webhooks.module.js';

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
    RealtimeModule,
  ],
  controllers: [HealthController, OpenApiController, OpsController],
  providers: [HealthService],
})
export class AppModule {}
