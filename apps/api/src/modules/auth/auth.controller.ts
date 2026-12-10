import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@smart-fleet/shared/enums';
import type { CookieOptions, Request, Response } from 'express';
import {
  RequestContext,
  type RequestContextData,
} from '../../common/decorators/request-context.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { isSameOriginHttpRequest, resolveRequestProto } from '../../common/utils/http-origin';
import { normalizeCorsOriginEntry, parseCorsOrigins, type AppEnv } from '../../config/env';
import { PERMISSIONS } from '../rbac/rbac.constants';
import {
  CurrentUser,
  Public,
  RequirePermissions,
  Roles,
  type AuthenticatedUser,
} from '../rbac/rbac.decorators';
import {
  loginSchema,
  registerSchema,
  type LoginInput,
  type PublicUserDto,
  type RegisterInput,
} from './auth.schemas';
import { AuthService, type AuthSessionResult } from './auth.service';
import { JwtTokenService } from './jwt.service';
import { PasswordService } from './password.service';

export const REFRESH_COOKIE_NAME = 'sf_refresh_token';
export const CSRF_COOKIE_NAME = 'sf_csrf_token';
export const AUTH_COOKIE_PATH = '/api/v1/auth';

export interface AuthHttpResponse {
  user: PublicUserDto;
  accessToken: string;
  expiresInSeconds: number;
  permissions: string[];
}

function readSingleHeader(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readCookie(req: Request, name: string): string | null {
  const cookies = (req as Request & { cookies?: Record<string, unknown> }).cookies;
  const value = cookies?.[name];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(JwtTokenService) private readonly jwtTokenService: JwtTokenService,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  private getAllowedOrigins(): string[] {
    const configured = this.configService?.get('corsOrigins', { infer: true });
    if (Array.isArray(configured) && configured.length > 0) {
      return configured.map(normalizeCorsOriginEntry);
    }
    const raw = process.env.CORS_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000';
    return parseCorsOrigins(raw);
  }

  private getCookieSettings(req?: Request): { secure: boolean; domain?: string } {
    const nodeEnv = this.configService?.get('nodeEnv', { infer: true }) ?? process.env.NODE_ENV;
    const secureMode = this.configService?.get('cookieSecureMode', { infer: true });
    let secure: boolean;
    if (secureMode === 'auto' || process.env.COOKIE_SECURE?.trim().toLowerCase() === 'auto') {
      const sockEncrypted = Boolean((req?.socket as { encrypted?: boolean } | undefined)?.encrypted);
      secure = req
        ? Boolean(req.secure) || resolveRequestProto(req.headers, sockEncrypted) === 'https'
        : nodeEnv === 'production';
    } else {
      const configuredSecure = this.configService?.get('cookieSecure', { infer: true });
      secure =
        typeof configuredSecure === 'boolean' ? configuredSecure : nodeEnv === 'production';
    }
    const domain =
      this.configService?.get('cookieDomain', { infer: true }) ??
      (process.env.COOKIE_DOMAIN?.trim() || undefined);
    return { secure, ...(domain ? { domain } : {}) };
  }

  private buildRefreshCookieOptions(includeMaxAge: boolean, req?: Request): CookieOptions {
    const { secure, domain } = this.getCookieSettings(req);
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: AUTH_COOKIE_PATH,
      ...(domain ? { domain } : {}),
      ...(includeMaxAge ? { maxAge: this.jwtTokenService.getRefreshTtlMs() } : {}),
    };
  }

  private buildCsrfCookieOptions(includeMaxAge: boolean, req?: Request): CookieOptions {
    const { secure, domain } = this.getCookieSettings(req);
    return {
      httpOnly: false,
      sameSite: 'lax',
      secure,
      path: '/',
      ...(domain ? { domain } : {}),
      ...(includeMaxAge ? { maxAge: this.jwtTokenService.getRefreshTtlMs() } : {}),
    };
  }

  private setAuthCookies(
    res: Response,
    req: Request,
    refreshToken: string,
    csrfToken: string,
  ): void {
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, this.buildRefreshCookieOptions(true, req));
    res.cookie(CSRF_COOKIE_NAME, csrfToken, this.buildCsrfCookieOptions(true, req));
  }

  private clearAuthCookies(res: Response, req: Request): void {
    res.clearCookie(REFRESH_COOKIE_NAME, this.buildRefreshCookieOptions(false, req));
    res.clearCookie(CSRF_COOKIE_NAME, this.buildCsrfCookieOptions(false, req));
  }

  private assertOriginAndCsrf(req: Request): void {
    const origin = readSingleHeader(req.headers.origin);
    if (origin) {
      const allowedOrigins = this.getAllowedOrigins();
      const sockEncrypted = Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);
      const isAllowed =
        allowedOrigins.includes('*') ||
        allowedOrigins.includes(origin) ||
        isSameOriginHttpRequest(origin, req.headers, sockEncrypted);
      if (!isAllowed) {
        throw new ForbiddenException({
          errorCode: 'CSRF_ORIGIN_MISMATCH',
          message: 'مصدر الطلب غير مصرح به',
        });
      }
    }

    const csrfCookie = readCookie(req, CSRF_COOKIE_NAME);
    const csrfHeader = readSingleHeader(req.headers['x-csrf-token']);
    if (
      !csrfCookie ||
      !csrfHeader ||
      !this.passwordService.timingSafeEqualStrings(csrfCookie, csrfHeader)
    ) {
      throw new ForbiddenException({
        errorCode: 'CSRF_TOKEN_INVALID',
        message: 'رمز الحماية غير صالح أو مفقود',
      });
    }
  }

  private toHttpResponse(result: AuthSessionResult): AuthHttpResponse {
    return {
      user: result.user,
      accessToken: result.accessToken,
      expiresInSeconds: result.expiresInSeconds,
      permissions: result.permissions,
    };
  }

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Req() req: Request,
    @Body(new ZodValidationPipe(registerSchema)) body: RegisterInput,
    @RequestContext() ctx: RequestContextData,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthHttpResponse> {
    const result = await this.authService.register(body, ctx);
    this.setAuthCookies(res, req, result.refreshToken, result.csrfToken);
    return this.toHttpResponse(result);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Req() req: Request,
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @RequestContext() ctx: RequestContextData,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthHttpResponse> {
    const result = await this.authService.login(body, ctx);
    this.setAuthCookies(res, req, result.refreshToken, result.csrfToken);
    return this.toHttpResponse(result);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @RequestContext() ctx: RequestContextData,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthHttpResponse> {
    this.assertOriginAndCsrf(req);
    const rawRefreshToken = readCookie(req, REFRESH_COOKIE_NAME) ?? '';

    try {
      const result = await this.authService.refresh(rawRefreshToken, ctx);
      this.setAuthCookies(res, req, result.refreshToken, result.csrfToken);
      return this.toHttpResponse(result);
    } catch (error) {
      this.clearAuthCookies(res, req);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: Request,
    @RequestContext() ctx: RequestContextData,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ loggedOut: true }> {
    this.assertOriginAndCsrf(req);
    const rawRefreshToken = readCookie(req, REFRESH_COOKIE_NAME) ?? undefined;
    const outcome = await this.authService.logout(rawRefreshToken, ctx);
    this.clearAuthCookies(res, req);
    return outcome;
  }

  @Get('me')
  @Roles(UserRole.CUSTOMER, UserRole.DRIVER, UserRole.ADMIN)
  @RequirePermissions(PERMISSIONS.PROFILE_READ)
  getMe(@CurrentUser() user: AuthenticatedUser): { user: AuthenticatedUser } {
    return { user };
  }
}
