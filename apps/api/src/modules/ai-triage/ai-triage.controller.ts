import {
  Controller,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  type AuthenticatedPrincipal,
  CurrentUser,
  JwtAuthGuard,
  RbacGuard,
  RequirePermissions,
} from '../auth/auth.guards.js';
import { AiTriageService } from './ai-triage.service.js';

@Controller('api/v1/tenants/:tenantId/tickets/:ticketId/ai-triage')
@UseGuards(JwtAuthGuard, RbacGuard)
export class AiTriageController {
  constructor(@Inject(AiTriageService) private readonly aiTriageService: AiTriageService) {}

  @Post('stream')
  @RequirePermissions('ai:triage')
  async stream(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const abortController = new AbortController();
    req.on('close', () => abortController.abort());

    const correlationId = (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';
    await this.aiTriageService.streamTriage({
      principal: user,
      tenantId,
      ticketId,
      correlationId,
      signal: abortController.signal,
      res,
    });
  }
}
