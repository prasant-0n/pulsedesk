import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  type AuditLogsQuery,
  AuditLogsQuerySchema,
  type UpdateMemberRoleDto,
  UpdateMemberRoleDtoSchema,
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
import { SecurityService } from './security.service.js';

@Controller('api/v1')
@UseGuards(JwtAuthGuard, RbacGuard)
export class SecurityController {
  constructor(@Inject(SecurityService) private readonly securityService: SecurityService) {}

  @Patch('members/:userId/role')
  @RequirePermissions('users:write')
  @HttpCode(HttpStatus.OK)
  async updateMemberRole(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body(new ZodValidationPipe(UpdateMemberRoleDtoSchema)) dto: UpdateMemberRoleDto,
    @Req() req: Request,
  ) {
    const correlationId = (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';
    const membership = await this.securityService.updateMemberRole(
      user,
      userId,
      dto,
      correlationId,
    );
    return { membership };
  }

  @Get('audit-logs')
  @RequirePermissions('audit:read')
  @HttpCode(HttpStatus.OK)
  listAuditLogs(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(AuditLogsQuerySchema)) query: AuditLogsQuery,
  ) {
    return this.securityService.listAuditLogs(user.tenantId, query);
  }

  @Delete('tenants/self')
  @RequirePermissions('tenant:delete')
  @HttpCode(HttpStatus.ACCEPTED)
  deleteTenantSelf(@CurrentUser() user: AuthenticatedPrincipal, @Req() req: Request) {
    const correlationId = (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';
    return this.securityService.requestTenantErasure(user, correlationId);
  }
}
