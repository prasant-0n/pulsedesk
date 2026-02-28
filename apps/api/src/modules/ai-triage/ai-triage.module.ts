import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { AiTriageController } from './ai-triage.controller.js';
import { AiTriageService } from './ai-triage.service.js';

@Module({
  imports: [AuthModule, KnowledgeModule],
  controllers: [AiTriageController],
  providers: [AiTriageService],
  exports: [AiTriageService],
})
export class AiTriageModule {}
