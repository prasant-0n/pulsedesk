import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  type CreateTicketDto,
  CreateTicketDtoSchema,
  type ListTicketsQuery,
  ListTicketsQuerySchema,
  type UpdateTicketDto,
  UpdateTicketDtoSchema,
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
import { TicketsService } from './tickets.service.js';

@Controller('api/v1/tickets')
@UseGuards(JwtAuthGuard, RbacGuard)
export class TicketsController {
  constructor(@Inject(TicketsService) private readonly ticketsService: TicketsService) {}

  @Get()
  @RequirePermissions('tickets:read')
  @HttpCode(HttpStatus.OK)
  list(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(ListTicketsQuerySchema)) query: ListTicketsQuery,
  ) {
    return this.ticketsService.list(user.tenantId, query);
  }

  @Get(':id')
  @RequirePermissions('tickets:read')
  @HttpCode(HttpStatus.OK)
  getById(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.ticketsService.getById(user.tenantId, id);
  }

  @Post()
  @RequirePermissions('tickets:write')
  async create(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateTicketDtoSchema)) dto: CreateTicketDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const correlationId = (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';
    const result = await this.ticketsService.create(user, dto, idempotencyKey, correlationId);
    res.status(result.deduplicated ? HttpStatus.OK : HttpStatus.CREATED);
    return result;
  }

  @Patch(':id')
  @RequirePermissions('tickets:write')
  @HttpCode(HttpStatus.OK)
  update(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateTicketDtoSchema)) dto: UpdateTicketDto,
    @Headers('if-match') ifMatch: string | undefined,
    @Req() req: Request,
  ) {
    const correlationId = (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';
    return this.ticketsService.update(user, id, dto, ifMatch, correlationId);
  }
}
