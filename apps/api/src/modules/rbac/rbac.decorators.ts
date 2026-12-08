import {
  SetMetadata,
  createParamDecorator,
  type CustomDecorator,
  type ExecutionContext,
} from '@nestjs/common';
import type { UserAccountStatus } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import type { Request } from 'express';

export const IS_PUBLIC_KEY = 'smart_fleet:is_public';
export const IS_OPTIONAL_AUTH_KEY = 'smart_fleet:is_optional_auth';
export const ROLES_KEY = 'smart_fleet:roles';
export const PERMISSIONS_KEY = 'smart_fleet:permissions';

export interface AuthenticatedUser {
  id: string;
  email: string | null;
  phone: string;
  fullName: string;
  primaryRole: UserRole;
  status: UserAccountStatus;
  preferredLocale: string;
  driverId: string | null;
  roleKeys: string[];
  permissions: string[];
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

export const Public = (): CustomDecorator<string> => SetMetadata(IS_PUBLIC_KEY, true);

export const OptionalAuth = (): CustomDecorator<string> => SetMetadata(IS_OPTIONAL_AUTH_KEY, true);

export const Roles = (...roles: UserRole[]): CustomDecorator<string> =>
  SetMetadata(ROLES_KEY, roles);

export const RequirePermissions = (...permissions: string[]): CustomDecorator<string> =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const CurrentUser = createParamDecorator(
  (
    data: keyof AuthenticatedUser | undefined,
    ctx: ExecutionContext,
  ): AuthenticatedUser | AuthenticatedUser[keyof AuthenticatedUser] | undefined => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.user;
    if (!user) {
      return undefined;
    }
    return data ? user[data] : user;
  },
);
