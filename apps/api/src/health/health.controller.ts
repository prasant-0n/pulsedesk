import { Controller, Get, Header, HttpCode, HttpStatus, Res } from '@nestjs/common';
import { Registry, collectDefaultMetrics } from 'prom-client';
import type { Response } from 'express';

const metricsRegistry = new Registry();
collectDefaultMetrics({ register: metricsRegistry, prefix: 'pulsedesk_' });

@Controller()
export class HealthController {
  @Get('api/v1/health/live')
  @HttpCode(HttpStatus.OK)
  live() {
    return { status: 'ok', service: 'pulsedesk-api', timestamp: new Date().toISOString() };
  }

  @Get('api/v1/health/ready')
  @HttpCode(HttpStatus.OK)
  ready() {
    return {
      status: 'ready',
      service: 'pulsedesk-api',
      checks: {
        api: 'ok',
      },
      timestamp: new Date().toISOString(),
    };
  }

  @Get('metrics')
  @Header('Content-Type', metricsRegistry.contentType)
  async metrics(@Res() res: Response): Promise<void> {
    res.send(await metricsRegistry.metrics());
  }
}
