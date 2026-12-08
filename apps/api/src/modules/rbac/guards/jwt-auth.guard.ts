import {
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { UserAccountStatus } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import type { AppEnv } from '../../../config/env';
import {
  resolveJwtAccessSecret,
  verifyAccessTokenWithSecret,
} from '../../auth/jwt.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  IS_OPTIONAL_AUTH_KEY,
  IS_PUBLIC_KEY,
  type AuthenticatedRequest,
} from '../rbac.decorators';
import { RbacService } from '../rbac.service';

interface LoadedAuthUser {
  id: string;
  email: string | null;
  phone: string;
  fullName: string;
  primaryRole: UserRole;
  status: UserAccountStatus;
  preferredLocale: string;
  driverProfile?: { id: string } | null;
}

function extractBearerToken(authorizationHeader: string | string[] | undefined): string | null {
  const header = Array.isArray(authorizationHeader) ? authorizationHeader[0] : authorizationHeader;
  if (typeof header !== 'string') {
    return null;
  }
  const trimmed = header.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) {
    return null;
  }
  const token = trimmed.slice(7).trim();
  return token.length > 0 ? token : null;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RbacService) private readonly rbacService: RbacService,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const isOptionalAuth = this.reflector.getAllAndOverride<boolean>(IS_OPTIONAL_AUTH_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic && !isOptionalAuth) {
      return true;
    }

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      if (isPublic) {
        return true;
      }
      throw new UnauthorizedException({
        errorCode: 'AUTH_TOKEN_MISSING',
        message: 'مطلوب تسجيل الدخول للوصول إلى هذا المورد',
      });
    }

    try {
      await this.resolveAndAttachUser(token, req);
    } catch (error) {
      if (isPublic) {
        req.user = undefined;
        return true;
      }
      throw error;
    }

    return true;
  }

  private async resolveAndAttachUser(token: string, req: AuthenticatedRequest): Promise<void> {
    const secret = resolveJwtAccessSecret(this.configService);
    const payload = verifyAccessTokenWithSecret(token, secret);

    const user = (await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        phone: true,
        fullName: true,
        primaryRole: true,
        status: true,
        preferredLocale: true,
        driverProfile: {
          select: { id: true },
        },
      },
    })) as LoadedAuthUser | null;

    if (!user) {
      throw new UnauthorizedException({
        errorCode: 'AUTH_USER_NOT_FOUND',
        message: 'المستخدم غير موجود',
      });
    }

    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        errorCode: 'AUTH_ACCOUNT_INACTIVE',
        message: 'الحساب موقوف أو غير نشط',
      });
    }

    const { roleKeys, permissions } = await this.rbacService.getUserAuthorization(
      user.id,
      user.primaryRole,
    );

    req.user = {
      id: user.id,
      email: user.email,
      phone: user.phone,
      fullName: user.fullName,
      primaryRole: user.primaryRole,
      status: user.status,
      preferredLocale: user.preferredLocale,
      driverId: user.driverProfile?.id ?? null,
      roleKeys,
      permissions,
    };
  }
}
