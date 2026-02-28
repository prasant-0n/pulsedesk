import { randomUUID } from 'node:crypto';
import {
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { signWebhookPayload } from '@pulsedesk/shared';
import type { Request } from 'express';
import {
  type AuthenticatedPrincipal,
  CurrentUser,
  JwtAuthGuard,
} from '../auth/auth.guards.js';
import { WebhooksService, deriveTenantInboundSecret } from './webhooks.service.js';

@Controller('api/v1/demo')
@UseGuards(JwtAuthGuard)
export class DemoWebhookController {
  constructor(@Inject(WebhooksService) private readonly webhooksService: WebhooksService) {}

  @Post('simulate-webhook')
  @HttpCode(HttpStatus.ACCEPTED)
  async simulateBurst(@CurrentUser() user: AuthenticatedPrincipal, @Req() req: Request) {
    if (!user.demo && user.role !== 'OWNER' && user.role !== 'ADMIN') {
      throw new ForbiddenException({
        code: 'DEMO_ONLY',
        message: 'Simulation endpoint is available in Demo Sandbox or Admin sessions.',
      });
    }

    const evtId = `evt_sim_${randomUUID().slice(0, 8)}`;
    const chargeId = `ch_sim_${randomUUID().slice(0, 8)}`;
    const rawBody = Buffer.from(
      JSON.stringify({
        id: evtId,
        type: 'charge.dispute.created',
        data: {
          object: {
            id: `dp_${evtId}`,
            charge: chargeId,
            amount: 24900,
            reason: 'duplicate',
            description:
              'Simulated Stripe duplicate settlement dispute on card 4111-1111-1111-1111; customer requesting SLA credit.',
          },
        },
      }),
      'utf8',
    );

    const secret = deriveTenantInboundSecret(user.tenantId);
    const sig = signWebhookPayload(rawBody, Math.floor(Date.now() / 1000), secret);
    const correlationId = (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_demo';

    return this.webhooksService.ingestInbound({
      sourceRaw: 'stripe',
      tenantIdentifier: user.tenantId,
      signatureHeader: sig,
      idempotencyKey: evtId,
      rawBody,
      headers: { 'content-type': 'application/json', 'user-agent': 'PulseDesk-Demo-Simulator/1.0' },
      ip: req.ip || '127.0.0.1',
      correlationId,
    });
  }
}
