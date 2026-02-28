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
import { MetricsService } from '../common/metrics.service.js';
import { HealthService } from './health.service.js';

@Controller()
export class HealthController {
  constructor(
    @Inject(HealthService) private readonly healthService: HealthService,
    @Inject(MetricsService) private readonly metricsService: MetricsService,
  ) {}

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
  @HttpCode(HttpStatus.OK)
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async metrics(@Res() res: Response): Promise<void> {
    res.send(await this.metricsService.registry.metrics());
  }
}
