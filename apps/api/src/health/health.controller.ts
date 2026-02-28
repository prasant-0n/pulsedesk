import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';
import { Registry, collectDefaultMetrics } from 'prom-client';
import { HealthService } from './health.service.js';

const metricsRegistry = new Registry();
collectDefaultMetrics({ register: metricsRegistry, prefix: 'pulsedesk_' });

@Controller()
export class HealthController {
  constructor(@Inject(HealthService) private readonly healthService: HealthService) {}

  @Get('api/v1/health/live')
  @HttpCode(HttpStatus.OK)
  live() {
    return { status: 'ok', service: 'pulsedesk-api', timestamp: new Date().toISOString() };
  }

  @Get('api/v1/health/ready')
  @HttpCode(HttpStatus.OK)
  async ready() {
    const result = await this.healthService.checkReadiness();
    if (!result.ready) {
      throw new ServiceUnavailableException({
        code: 'DEPENDENCY_UNAVAILABLE',
        message: `Dependencies unavailable: ${JSON.stringify(result.checks)}`,
      });
    }
    return {
      status: 'ready',
      service: 'pulsedesk-api',
      checks: result.checks,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('metrics')
  @Header('Content-Type', metricsRegistry.contentType)
  async metrics(@Res() res: Response): Promise<void> {
    res.send(await metricsRegistry.metrics());
  }
}
