import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  type CreateKbDocumentDto,
  CreateKbDocumentDtoSchema,
  type KbSearchDebugDto,
  KbSearchDebugDtoSchema,
} from '@pulsedesk/shared';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import {
  type AuthenticatedPrincipal,
  CurrentUser,
  JwtAuthGuard,
  RbacGuard,
  RequirePermissions,
} from '../auth/auth.guards.js';
import { KnowledgeService } from './knowledge.service.js';

@Controller('api/v1/kb')
@UseGuards(JwtAuthGuard, RbacGuard)
export class KnowledgeController {
  constructor(@Inject(KnowledgeService) private readonly knowledgeService: KnowledgeService) {}

  @Post('documents')
  @RequirePermissions('kb:write')
  @HttpCode(HttpStatus.ACCEPTED)
  enqueueIndex(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateKbDocumentDtoSchema)) dto: CreateKbDocumentDto,
    @Req() req: Request,
  ) {
    const correlationId = (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';
    return this.knowledgeService.enqueueDocumentIndex(user, dto, correlationId);
  }

  @Get('documents')
  @RequirePermissions('kb:read')
  @HttpCode(HttpStatus.OK)
  list(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.knowledgeService.listDocuments(user.tenantId);
  }

  @Post('search-debug')
  @RequirePermissions('kb:read')
  @HttpCode(HttpStatus.OK)
  async searchDebug(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(KbSearchDebugDtoSchema)) dto: KbSearchDebugDto,
  ) {
    const chunks = await this.knowledgeService.retrieveHybrid(user.tenantId, dto);
    return { chunks };
  }
}
