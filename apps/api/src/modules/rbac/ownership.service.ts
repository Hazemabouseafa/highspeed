import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from './rbac.decorators';

export interface OwnershipCheckOptions {
  allowAdmin?: boolean;
  entityType?: string;
  entityId?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

@Injectable()
export class OwnershipService {
  constructor(@Inject(AuditService) private readonly auditService: AuditService) {}

  async assertCustomerOwns(
    user: AuthenticatedUser,
    ownerUserId: string,
    options?: OwnershipCheckOptions,
  ): Promise<void> {
    const allowAdmin = options?.allowAdmin ?? true;
    if (allowAdmin && user.primaryRole === UserRole.ADMIN) {
      return;
    }
    if (user.id === ownerUserId) {
      return;
    }

    await this.recordForbiddenAndThrow(user, 'CUSTOMER_OWNERSHIP_MISMATCH', ownerUserId, options);
  }

  async assertDriverOwns(
    user: AuthenticatedUser,
    driverId: string,
    options?: OwnershipCheckOptions,
  ): Promise<void> {
    const allowAdmin = options?.allowAdmin ?? true;
    if (allowAdmin && user.primaryRole === UserRole.ADMIN) {
      return;
    }
    if (user.primaryRole === UserRole.DRIVER && user.driverId && user.driverId === driverId) {
      return;
    }

    await this.recordForbiddenAndThrow(user, 'DRIVER_OWNERSHIP_MISMATCH', driverId, options);
  }

  private async recordForbiddenAndThrow(
    user: AuthenticatedUser,
    reason: string,
    expectedOwnerId: string,
    options?: OwnershipCheckOptions,
  ): Promise<never> {
    await this.auditService.record({
      actorUserId: user.id,
      actorRole: user.primaryRole,
      action: 'AUTH_FORBIDDEN',
      entityType: options?.entityType ?? 'OwnershipGuard',
      entityId: options?.entityId ?? expectedOwnerId,
      afterState: {
        reason,
        expectedOwnerId,
        actorDriverId: user.driverId,
      },
      ipAddress: options?.ipAddress ?? null,
      userAgent: options?.userAgent ?? null,
      traceId: options?.traceId ?? null,
    });

    throw new ForbiddenException({
      errorCode: 'AUTH_FORBIDDEN',
      message: 'ليس لديك صلاحية للوصول إلى هذا المورد',
    });
  }
}
