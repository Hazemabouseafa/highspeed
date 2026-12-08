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
import type { UserRole } from '@smart-fleet/shared/enums';
import { extractRequestContext } from '../../../common/decorators/request-context.decorator';
import { AuditService } from '../../audit/audit.service';
import {
  IS_PUBLIC_KEY,
  ROLES_KEY,
  type AuthenticatedRequest,
} from '../rbac.decorators';

@Injectable()
export class RolesGuard implements CanActivate {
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

    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) {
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

    if (requiredRoles.includes(user.primaryRole)) {
      return true;
    }

    if (this.auditService) {
      const reqCtx = extractRequestContext(req);
      await this.auditService
        .record({
          actorUserId: user.id,
          actorRole: user.primaryRole,
          action: 'AUTH_FORBIDDEN',
          entityType: 'RouteAccess',
          entityId: req.path,
          afterState: {
            reason: 'ROLE_MISMATCH',
            requiredRoles,
            actualRole: user.primaryRole,
          },
          ipAddress: reqCtx.ipAddress,
          userAgent: reqCtx.userAgent,
          traceId: reqCtx.traceId,
        })
        .catch(() => undefined);
    }

    throw new ForbiddenException({
      errorCode: 'AUTH_FORBIDDEN',
      message: 'ليس لديك صلاحية للوصول إلى هذا المورد',
    });
  }
}
