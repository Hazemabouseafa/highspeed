import { Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { USER_ROLES, type UserRole } from '@smart-fleet/shared/enums';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { parseDurationToMs, type AppEnv } from '../../config/env';

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  type: 'access';
  iat?: number;
  exp?: number;
}

const DEV_FALLBACK_ACCESS_SECRET =
  'dev_local_only_access_secret_replace_in_production_32chars';

export function resolveJwtAccessSecret(configService?: ConfigService<AppEnv>): string {
  const configured =
    configService?.get('jwtAccessSecret', { infer: true }) ?? process.env.JWT_ACCESS_SECRET;
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  const nodeEnv = configService?.get('nodeEnv', { infer: true }) ?? process.env.NODE_ENV;
  if (nodeEnv === 'production') {
    throw new Error('JWT_ACCESS_SECRET is missing in production environment');
  }
  return DEV_FALLBACK_ACCESS_SECRET;
}

export function signAccessTokenWithSecret(
  user: { id: string; primaryRole: UserRole },
  secret: string,
  expiresIn: SignOptions['expiresIn'],
): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    role: user.primaryRole,
    type: 'access',
  };
  return jwt.sign(payload, secret, {
    algorithm: 'HS256',
    expiresIn,
  });
}

export function verifyAccessTokenWithSecret(token: string, secret: string): AccessTokenPayload {
  if (!token || typeof token !== 'string') {
    throw new UnauthorizedException({
      errorCode: 'AUTH_TOKEN_INVALID',
      message: 'رمز الدخول غير صالح أو منتهي الصلاحية',
    });
  }

  let decoded: unknown;
  try {
    decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch {
    throw new UnauthorizedException({
      errorCode: 'AUTH_TOKEN_INVALID',
      message: 'رمز الدخول غير صالح أو منتهي الصلاحية',
    });
  }

  if (typeof decoded !== 'object' || decoded === null) {
    throw new UnauthorizedException({
      errorCode: 'AUTH_TOKEN_INVALID',
      message: 'رمز الدخول غير صالح',
    });
  }

  const candidate = decoded as Partial<AccessTokenPayload>;
  if (
    candidate.type !== 'access' ||
    typeof candidate.sub !== 'string' ||
    candidate.sub.trim().length === 0 ||
    !candidate.role ||
    !USER_ROLES.includes(candidate.role)
  ) {
    throw new UnauthorizedException({
      errorCode: 'AUTH_TOKEN_INVALID',
      message: 'بيانات رمز الدخول غير صالحة',
    });
  }

  return candidate as AccessTokenPayload;
}

@Injectable()
export class JwtTokenService {
  constructor(
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  getAccessSecret(): string {
    return resolveJwtAccessSecret(this.configService);
  }

  getAccessTtl(): string {
    return (
      this.configService?.get('jwtAccessTtl', { infer: true }) ??
      process.env.JWT_ACCESS_TTL ??
      '15m'
    );
  }

  getAccessTtlSeconds(): number {
    const precomputed = this.configService?.get('jwtAccessTtlSeconds', { infer: true });
    if (typeof precomputed === 'number' && precomputed > 0) {
      return precomputed;
    }
    return Math.max(1, Math.floor(parseDurationToMs(this.getAccessTtl(), 'JWT_ACCESS_TTL') / 1000));
  }

  getRefreshTtlMs(): number {
    const precomputed = this.configService?.get('jwtRefreshTtlSeconds', { infer: true });
    if (typeof precomputed === 'number' && precomputed > 0) {
      return precomputed * 1000;
    }
    const raw =
      this.configService?.get('jwtRefreshTtl', { infer: true }) ??
      process.env.JWT_REFRESH_TTL ??
      '30d';
    return parseDurationToMs(raw, 'JWT_REFRESH_TTL');
  }

  signAccessToken(user: { id: string; primaryRole: UserRole }): string {
    const ttl = this.getAccessTtl() as SignOptions['expiresIn'];
    return signAccessTokenWithSecret(user, this.getAccessSecret(), ttl);
  }

  verifyAccessToken(token: string): AccessTokenPayload {
    return verifyAccessTokenWithSecret(token, this.getAccessSecret());
  }
}
