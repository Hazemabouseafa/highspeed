import {
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { extractRequestContext } from '../../../common/decorators/request-context.decorator';
import { AuditService } from '../../audit/audit.service';
import {
  IS_PUBLIC_KEY,
  PERMISSIONS_KEY,
  type AuthenticatedRequest,
} from '../rbac.decorators';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Optional() @Inject(AuditService) private readonly auditService?: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException({
        errorCode: 'AUTH_TOKEN_MISSING',
        message: 'مطلوب تسجيل الدخول للوصول إلى هذا المورد',
      });
    }

    const grantedSet = new Set(user.permissions);
    const missingPermissions = requiredPermissions.filter((perm) => !grantedSet.has(perm));
    if (missingPermissions.length === 0) {
      return true;
    }

    if (this.auditService) {
      const reqCtx = extractRequestContext(req);
      await this.auditService
        .record({
          actorUserId: user.id,
          actorRole: user.primaryRole,
          action: 'AUTH_FORBIDDEN',
          entityType: 'PermissionCheck',
          entityId: req.path,
          afterState: {
            reason: 'MISSING_PERMISSIONS',
            requiredPermissions,
            missingPermissions,
          },
          ipAddress: reqCtx.ipAddress,
          userAgent: reqCtx.userAgent,
          traceId: reqCtx.traceId,
        })
        .catch(() => undefined);
    }

    throw new ForbiddenException({
      errorCode: 'AUTH_FORBIDDEN_PERMISSION',
      message: 'الصلاحيات المطلوبة غير متوفرة',
    });
  }
}
