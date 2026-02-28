import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  type CreateWebhookEndpointDto,
  CreateWebhookEndpointDtoSchema,
} from '@pulsedesk/shared';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import {
  type AuthenticatedPrincipal,
  CurrentUser,
  JwtAuthGuard,
  RbacGuard,
  RequirePermissions,
} from '../auth/auth.guards.js';
import { WebhooksService } from './webhooks.service.js';

@Controller('api/v1/webhooks')
export class WebhooksController {
  constructor(@Inject(WebhooksService) private readonly webhooksService: WebhooksService) {}

  @Post('inbound/:source')
  async ingestInbound(
    @Param('source') source: string,
    @Headers('x-pulsedesk-tenant') tenantIdentifier: string | undefined,
    @Headers('x-pulsedesk-signature') signatureHeader: string | undefined,
    @Headers('x-pulsedesk-idempotency-key') headerIdemKey: string | undefined,
    @Headers('idempotency-key') stdIdemKey: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : (req as Request & { rawBody?: Buffer }).rawBody;

    if (!rawBody || !Buffer.isBuffer(rawBody)) {
      throw new BadRequestException({
        code: 'MISSING_RAW_BODY',
        message: 'Raw webhook body buffer is required.',
      });
    }

    const correlationId = (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';
    const ip = req.ip || req.socket.remoteAddress || '0.0.0.0';

    const result = await this.webhooksService.ingestInbound({
      sourceRaw: source,
      tenantIdentifier,
      signatureHeader,
      idempotencyKey: headerIdemKey ?? stdIdemKey,
      rawBody,
      headers: req.headers,
      ip,
      correlationId,
    });

    res.status(result.deduplicated ? HttpStatus.OK : HttpStatus.ACCEPTED);
    return result;
  }

  @Get()
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermissions('webhooks:read')
  @HttpCode(HttpStatus.OK)
  listEndpoints(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('cursor') cursor?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const limit = Math.min(100, Math.max(1, Number(limitRaw ?? 25) || 25));
    return this.webhooksService.listEndpoints(user.tenantId, cursor, limit);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermissions('webhooks:write')
  @HttpCode(HttpStatus.CREATED)
  createEndpoint(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateWebhookEndpointDtoSchema)) dto: CreateWebhookEndpointDto,
    @Req() req: Request,
  ) {
    const correlationId = (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';
    return this.webhooksService.createEndpoint(user, dto, correlationId);
  }

  @Post('deliveries/:id/replay')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequirePermissions('webhooks:write')
  @HttpCode(HttpStatus.ACCEPTED)
  replayDelivery(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') deliveryId: string,
    @Req() req: Request,
  ) {
    const correlationId = (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';
    return this.webhooksService.replayDelivery(user, deliveryId, correlationId);
  }
}
