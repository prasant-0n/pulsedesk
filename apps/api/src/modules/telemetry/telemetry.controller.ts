import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  type IngestTelemetryDto,
  IngestTelemetryDtoSchema,
  type TelemetryOverviewQuery,
  TelemetryOverviewQuerySchema,
} from '@pulsedesk/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import {
  type AuthenticatedPrincipal,
  CurrentUser,
  JwtAuthGuard,
  RbacGuard,
  RequirePermissions,
} from '../auth/auth.guards.js';
import { TelemetryService } from './telemetry.service.js';

@Controller('api/v1/telemetry')
@UseGuards(JwtAuthGuard, RbacGuard)
export class TelemetryController {
  constructor(@Inject(TelemetryService) private readonly telemetryService: TelemetryService) {}

  @Get('overview')
  @RequirePermissions('telemetry:read')
  @HttpCode(HttpStatus.OK)
  overview(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(TelemetryOverviewQuerySchema)) query: TelemetryOverviewQuery,
  ) {
    return this.telemetryService.overview(user.tenantId, query);
  }

  @Post('events')
  @RequirePermissions('telemetry:ingest')
  @HttpCode(HttpStatus.ACCEPTED)
  ingest(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(IngestTelemetryDtoSchema)) dto: IngestTelemetryDto,
  ) {
    return this.telemetryService.ingest(user.tenantId, dto);
  }
}
