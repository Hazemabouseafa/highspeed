import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DriverStatus, Prisma, UserAccountStatus } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import { closeActiveAssignmentInTx } from '../../common/utils/fleet-assignment-tx';
import { lockRowForUpdate } from '../../common/utils/prisma-locks';
import { AuditService } from '../audit/audit.service';
import { toPublicUser, type PublicUserDto, type UserRowForDto } from '../auth/auth.schemas';
import { PrismaService } from '../prisma/prisma.service';
import type { ListUsersQuery, UpdateUserStatusInput } from './users.schemas';

export interface PaginatedUsersResponse {
  items: PublicUserDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface UsersActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

const SAFE_USER_SELECT = {
  id: true,
  email: true,
  phone: true,
  fullName: true,
  primaryRole: true,
  status: true,
  preferredLocale: true,
  emailVerifiedAt: true,
  phoneVerifiedAt: true,
  lastLoginAt: true,
  createdAt: true,
  driverProfile: {
    select: { id: true },
  },
} as const;

@Injectable()
export class UsersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listUsers(query: ListUsersQuery): Promise<PaginatedUsersResponse> {
    const where: Prisma.UserWhereInput = {
      ...(query.role ? { primaryRole: query.role } : {}),
      ...(query.status ? { status: query.status as UserAccountStatus } : {}),
      ...(query.search
        ? {
            OR: [
              { fullName: { contains: query.search, mode: 'insensitive' } },
              { phone: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: SAFE_USER_SELECT,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items: (rows as unknown as UserRowForDto[]).map((row) => toPublicUser(row)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async updateUserStatus(
    userId: string,
    input: UpdateUserStatusInput,
    actor: UsersActorContext,
  ): Promise<PublicUserDto> {
    if (actor.userId && actor.userId === userId && input.status !== 'ACTIVE') {
      throw new BadRequestException({
        errorCode: 'USER_SELF_DEACTIVATION_FORBIDDEN',
        message: 'لا يمكنك إيقاف أو أرشفة حسابك الشخصي',
      });
    }

    const now = new Date();
    const isDeactivating = input.status === 'SUSPENDED' || input.status === 'ARCHIVED';

    const updated = await this.prisma.$transaction(async (tx) => {
      const initialLookup = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          driverProfile: { select: { id: true } },
        },
      });

      if (!initialLookup) {
        throw new NotFoundException({
          errorCode: 'USER_NOT_FOUND',
          message: 'المستخدم غير موجود',
        });
      }

      if (initialLookup.driverProfile && isDeactivating) {
        // Lock drivers before users to match DriversService.updateDriver lock ordering and prevent deadlocks.
        await lockRowForUpdate(tx, 'drivers', initialLookup.driverProfile.id);
      }

      const existing = await tx.user.findUnique({
        where: { id: userId },
        select: {
          ...SAFE_USER_SELECT,
          archivedAt: true,
        },
      });

      if (!existing) {
        throw new NotFoundException({
          errorCode: 'USER_NOT_FOUND',
          message: 'المستخدم غير موجود',
        });
      }

      if (!initialLookup.driverProfile && existing.driverProfile && isDeactivating) {
        await lockRowForUpdate(tx, 'drivers', existing.driverProfile.id);
      }

      const nextUserArchivedAt = input.status === 'ARCHIVED' ? (existing.archivedAt ?? now) : null;

      const nextUser = await tx.user.update({
        where: { id: userId },
        data: {
          status: input.status as UserAccountStatus,
          archivedAt: nextUserArchivedAt,
        },
        select: SAFE_USER_SELECT,
      });

      let driverBefore: {
        id: string;
        status: DriverStatus;
        archivedAt: Date | null;
        isAvailableForFlexible: boolean;
      } | null = null;
      let syncedDriver: {
        id: string;
        status: DriverStatus;
        archivedAt: Date | null;
        isAvailableForFlexible: boolean;
      } | null = null;

      if (isDeactivating) {
        await tx.userSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });

        if (existing.driverProfile) {
          const driverRecord = await tx.driver.findUnique({
            where: { id: existing.driverProfile.id },
            select: {
              id: true,
              status: true,
              archivedAt: true,
              isAvailableForFlexible: true,
            },
          });

          if (driverRecord) {
            driverBefore = {
              id: driverRecord.id,
              status: driverRecord.status,
              archivedAt: driverRecord.archivedAt,
              isAvailableForFlexible: driverRecord.isAvailableForFlexible,
            };

            await closeActiveAssignmentInTx(
              tx,
              this.auditService,
              { driverId: driverRecord.id },
              now,
              actor,
              input.reason ?? `USER_${input.status}`,
            );

            const nextDriverStatus: DriverStatus =
              input.status === 'ARCHIVED'
                ? 'ARCHIVED'
                : driverRecord.status === 'ARCHIVED'
                  ? 'ARCHIVED'
                  : 'SUSPENDED';
            const nextDriverArchivedAt =
              nextDriverStatus === 'ARCHIVED' ? (driverRecord.archivedAt ?? now) : null;

            await tx.driver.update({
              where: { id: driverRecord.id },
              data: {
                status: nextDriverStatus,
                archivedAt: nextDriverArchivedAt,
                isAvailableForFlexible: false,
              },
              select: { id: true },
            });

            syncedDriver = {
              id: driverRecord.id,
              status: nextDriverStatus,
              archivedAt: nextDriverArchivedAt,
              isAvailableForFlexible: false,
            };
          }
        }
      }

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? null,
          actorRole: actor.actorRole ?? null,
          action: 'USER_STATUS_UPDATED',
          entityType: 'User',
          entityId: userId,
          beforeState: {
            status: existing.status,
            archivedAt: existing.archivedAt,
            ...(driverBefore ? { driver: driverBefore } : {}),
          },
          afterState: {
            status: nextUser.status,
            archivedAt: nextUserArchivedAt,
            ...(syncedDriver ? { syncedDriver } : {}),
            ...(input.reason ? { reason: input.reason } : {}),
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return nextUser;
    });

    return toPublicUser(updated as unknown as UserRowForDto);
  }
}
