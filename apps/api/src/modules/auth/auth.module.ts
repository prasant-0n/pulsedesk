import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { CsrfOriginGuard, JwtAuthGuard, RbacGuard } from './auth.guards.js';
import { AuthService } from './auth.service.js';
import { JwksService } from './jwks.service.js';

@Module({
  controllers: [AuthController],
  providers: [JwksService, AuthService, JwtAuthGuard, RbacGuard, CsrfOriginGuard],
  exports: [JwksService, AuthService, JwtAuthGuard, RbacGuard],
})
export class AuthModule {}
