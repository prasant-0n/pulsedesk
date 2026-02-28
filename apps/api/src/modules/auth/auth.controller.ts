import {
  Body,
  Controller,
  Get,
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
  type LoginDto,
  LoginDtoSchema,
  type LogoutDto,
  LogoutDtoSchema,
  type OauthTokenDto,
  OauthTokenDtoSchema,
} from '@pulsedesk/shared';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import {
  type AuthenticatedPrincipal,
  CsrfOriginGuard,
  CurrentUser,
  JwtAuthGuard,
} from './auth.guards.js';
import { AuthService, type RequestMeta } from './auth.service.js';
import { JwksService } from './jwks.service.js';

const REFRESH_COOKIE_NAME = 'pd_refresh';
const PKCE_COOKIE_NAME = 'pd_pkce';

function extractMeta(req: Request): RequestMeta {
  return {
    ip: req.ip || req.socket.remoteAddress || '0.0.0.0',
    userAgent: req.headers['user-agent'],
    correlationId: (req.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown',
  };
}

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/v1/auth',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

@Controller()
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(JwksService) private readonly jwksService: JwksService,
  ) {}

  @Get('.well-known/jwks.json')
  @HttpCode(HttpStatus.OK)
  jwks() {
    return this.jwksService.getJwks();
  }

  @Post('api/v1/auth/login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodValidationPipe(LoginDtoSchema)) dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto, extractMeta(req));
    setRefreshCookie(res, result.refreshToken);
    return {
      accessToken: result.accessToken,
      expiresInSec: result.expiresInSec,
      user: result.user,
      tenant: result.tenant,
    };
  }

  @Post('api/v1/auth/demo-login')
  @HttpCode(HttpStatus.OK)
  demoLogin(@Req() req: Request) {
    return this.authService.demoLogin(extractMeta(req));
  }

  @Post('api/v1/auth/refresh')
  @UseGuards(CsrfOriginGuard)
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
    const rawRefresh = cookies?.[REFRESH_COOKIE_NAME];
    const result = await this.authService.refresh(rawRefresh, extractMeta(req));
    setRefreshCookie(res, result.refreshToken);
    return {
      accessToken: result.accessToken,
      expiresInSec: result.expiresInSec,
    };
  }

  @Post('api/v1/auth/logout')
  @UseGuards(CsrfOriginGuard, JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(LogoutDtoSchema)) dto: LogoutDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.authService.logout(user, dto.allSessions, extractMeta(req));
    res.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/v1/auth' });
  }

  @Post('api/v1/oauth/token')
  @HttpCode(HttpStatus.OK)
  oauthToken(
    @Body(new ZodValidationPipe(OauthTokenDtoSchema)) dto: OauthTokenDto,
    @Req() req: Request,
  ) {
    return this.authService.clientCredentialsToken(dto, extractMeta(req));
  }

  @Get('api/v1/auth/oauth/:provider/start')
  oauthStart(
    @Param('provider') provider: string,
    @Query('redirect_to') redirectTo: string | undefined,
    @Res() res: Response,
  ): void {
    const { authorizeUrl, pkceCookieValue } = this.authService.buildOidcStart(provider, redirectTo);
    res.cookie(PKCE_COOKIE_NAME, pkceCookieValue, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/v1/auth/oauth',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(HttpStatus.FOUND, authorizeUrl);
  }

  @Get('api/v1/auth/oauth/:provider/callback')
  oauthCallback(
    @Param('provider') provider: string,
    @Query('code') _code: string | undefined,
    @Query('state') state: string | undefined,
    @Req() req: Request,
  ): void {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
    this.authService.validateOidcCallbackState(provider, state, cookies?.[PKCE_COOKIE_NAME]);
  }
}
