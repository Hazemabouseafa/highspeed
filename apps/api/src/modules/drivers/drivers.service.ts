import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DriverStatus, Prisma, UserAccountStatus } from '@prisma/client';
import { findCairoHubPreset } from '@smart-fleet/shared/contracts/gps';
import { GpsSource, UserRole } from '@smart-fleet/shared/enums';
import { normalizeEgyptPhone } from '@smart-fleet/shared/schemas/booking';
import type { DriverManualCheckInInput } from '@smart-fleet/shared/schemas/gps';
import { closeActiveAssignmentInTx } from '../../common/utils/fleet-assignment-tx';
import { isUniqueConstraintError } from '../../common/utils/prisma-errors';
import { lockRowForUpdate } from '../../common/utils/prisma-locks';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { PrismaService } from '../prisma/prisma.service';
import { OwnershipService } from '../rbac/ownership.service';
import type { AuthenticatedUser } from '../rbac/rbac.decorators';
import {
  SAFE_DRIVER_SUMMARY_USER_SELECT,
  SAFE_VEHICLE_SELECT,
  type VehicleWithCurrentAssignmentDto,
} from '../vehicles/vehicles.schemas';
import { VehiclesService } from '../vehicles/vehicles.service';
import {
  toDriverDto,
  type CreateDriverInput,
  type DriverDto,
  type DriverRowForDto,
  type DriverSelfVehicleDto,
  type ListDriversQuery,
  type PaginatedDriversResponse,
  type UpdateDriverInput,
} from './drivers.schemas';

export interface DriversActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

interface NormalizedDriverUserInput {
  fullName: string;
  phone: string;
  email: string | null;
  password: string;
  preferredLocale: 'ar' | 'en';
}

const DRIVER_WITH_ACTIVE_ASSIGNMENT_INCLUDE = {
  user: {
    select: SAFE_DRIVER_SUMMARY_USER_SELECT,
  },
  vehicleAssignments: {
    where: { isCurrent: true },
    take: 1,
    include: {
      vehicle: {
        select: SAFE_VEHICLE_SELECT,
      },
    },
  },
} as const;

@Injectable()
export class DriversService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OwnershipService) private readonly ownershipService: OwnershipService,
    @Inject(VehiclesService) private readonly vehiclesService: VehiclesService,
  ) {}

  /**
   * Lists operational drivers with optional search, status, and flexible-availability filters.
   */
  async listDrivers(query: ListDriversQuery): Promise<PaginatedDriversResponse> {
    const where: Prisma.DriverWhereInput = {
      ...(query.status ? { status: query.status as DriverStatus } : {}),
      ...(query.isAvailableForFlexible !== undefined
        ? { isAvailableForFlexible: query.isAvailableForFlexible }
        : {}),
      ...(query.search
        ? {
            OR: [
              { licenseNumber: { contains: query.search, mode: 'insensitive' } },
              { user: { fullName: { contains: query.search, mode: 'insensitive' } } },
              { user: { phone: { contains: query.search, mode: 'insensitive' } } },
              { user: { email: { contains: query.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.driver.findMany({
        where,
        include: DRIVER_WITH_ACTIVE_ASSIGNMENT_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.driver.count({ where }),
    ]);

    return {
      items: (rows as unknown as DriverRowForDto[]).map((row) => toDriverDto(row)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  /**
   * Fetches a single driver profile and active vehicle assignment by driver UUID.
   */
  async getDriverById(driverId: string): Promise<DriverDto> {
    const driver = await this.prisma.driver.findUnique({
      where: { id: driverId },
      include: DRIVER_WITH_ACTIVE_ASSIGNMENT_INCLUDE,
    });

    if (!driver) {
      throw new NotFoundException({
        errorCode: 'DRIVER_NOT_FOUND',
        message: 'السائق غير موجود',
      });
    }

    return toDriverDto(driver as unknown as DriverRowForDto);
  }

  /**
   * Creates a driver record either for an existing non-ADMIN user or with a new `User(DRIVER)` atomically.
   */
  async createDriver(input: CreateDriverInput, actor: DriversActorContext): Promise<DriverDto> {
    const hasUserId = input.userId !== undefined;
    const hasNewUser = input.user !== undefined;
    if (hasUserId === hasNewUser) {
      throw new BadRequestException({
        errorCode: 'VALIDATION_ERROR',
        message: 'يجب تحديد userId لمستخدم حالي أو بيانات user لإنشاء حساب سائق جديد',
      });
    }

    const normalizedNewUser = input.user ? this.normalizeNewUserInput(input.user) : null;
    const passwordHash = normalizedNewUser
      ? await this.passwordService.hashPassword(normalizedNewUser.password)
      : null;

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const duplicateLicense = await tx.driver.findUnique({
          where: { licenseNumber: input.licenseNumber },
          select: { id: true },
        });
        if (duplicateLicense) {
          throw new ConflictException({
            errorCode: 'DRIVER_LICENSE_EXISTS',
            message: 'رقم رخصة القيادة مسجل بالفعل',
          });
        }

        const targetUserId =
          normalizedNewUser && passwordHash
            ? await this.createDriverUserInTx(tx, normalizedNewUser, passwordHash)
            : await this.promoteExistingUserInTx(tx, input.userId!);

        const driver = await tx.driver.create({
          data: {
            userId: targetUserId,
            licenseNumber: input.licenseNumber,
            licenseExpiryAt: input.licenseExpiryAt,
            nationalIdLast4: input.nationalIdLast4 ?? null,
            status: (input.status ?? 'OFF_DUTY') as DriverStatus,
            isAvailableForFlexible: input.isAvailableForFlexible ?? true,
            notes: input.notes ?? null,
          },
          include: DRIVER_WITH_ACTIVE_ASSIGNMENT_INCLUDE,
        });

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action: 'DRIVER_CREATED',
            entityType: 'Driver',
            entityId: driver.id,
            afterState: {
              driverId: driver.id,
              userId: driver.userId,
              licenseNumber: driver.licenseNumber,
              status: driver.status,
              mode: normalizedNewUser ? 'new_user' : 'existing_user',
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return driver;
      });

      return toDriverDto(created as unknown as DriverRowForDto);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          errorCode: 'DRIVER_CONFLICT',
          message: 'بيانات السائق أو الحساب مسجلة بالفعل',
        });
      }
      throw error;
    }
  }

  /**
   * Updates driver operational metadata/status and handles soft archival, unassignment, and session revocation.
   */
  async updateDriver(
    driverId: string,
    input: UpdateDriverInput,
    actor: DriversActorContext,
  ): Promise<DriverDto> {
    const nowUtc = new Date();

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        await lockRowForUpdate(tx, 'drivers', driverId);

        const existing = await tx.driver.findUnique({
          where: { id: driverId },
          include: DRIVER_WITH_ACTIVE_ASSIGNMENT_INCLUDE,
        });

        if (!existing) {
          throw new NotFoundException({
            errorCode: 'DRIVER_NOT_FOUND',
            message: 'السائق غير موجود',
          });
        }

        if (input.licenseNumber && input.licenseNumber !== existing.licenseNumber) {
          const dupLicense = await tx.driver.findUnique({
            where: { licenseNumber: input.licenseNumber },
            select: { id: true },
          });
          if (dupLicense && dupLicense.id !== driverId) {
            throw new ConflictException({
              errorCode: 'DRIVER_LICENSE_EXISTS',
              message: 'رقم رخصة القيادة مسجل بالفعل',
            });
          }
        }

        const nextUserStatus = this.resolveNextUserStatus(
          input,
          existing.user.primaryRole as UserRole,
          existing.userId,
          actor,
        );
        const effectiveUserStatus = nextUserStatus ?? existing.user.status;

        const requestedStatus = (input.status ?? existing.status) as DriverStatus;
        const nextStatus: DriverStatus =
          effectiveUserStatus === 'ARCHIVED'
            ? 'ARCHIVED'
            : effectiveUserStatus === 'SUSPENDED'
              ? requestedStatus === 'ARCHIVED'
                ? 'ARCHIVED'
                : 'SUSPENDED'
              : requestedStatus;

        const nextArchivedAt =
          nextStatus === 'ARCHIVED'
            ? (existing.archivedAt ?? nowUtc)
            : input.status !== undefined
              ? null
              : existing.archivedAt;

        const nextAvailableForFlexible =
          nextStatus === 'ARCHIVED' ||
          nextStatus === 'SUSPENDED' ||
          effectiveUserStatus === 'ARCHIVED' ||
          effectiveUserStatus === 'SUSPENDED'
            ? false
            : (input.isAvailableForFlexible ?? existing.isAvailableForFlexible);

        if (nextUserStatus !== undefined) {
          await tx.user.update({
            where: { id: existing.userId },
            data: {
              status: nextUserStatus,
              archivedAt:
                nextUserStatus === 'ARCHIVED' ? (existing.user.archivedAt ?? nowUtc) : null,
            },
          });
        }

        if (
          nextStatus === 'ARCHIVED' ||
          nextStatus === 'SUSPENDED' ||
          effectiveUserStatus === 'ARCHIVED' ||
          effectiveUserStatus === 'SUSPENDED'
        ) {
          await this.closeActiveDriverAssignmentInTx(
            tx,
            driverId,
            nowUtc,
            actor,
            input.reason ?? `DRIVER_${nextStatus}`,
          );
        }

        if (effectiveUserStatus === 'ARCHIVED' || effectiveUserStatus === 'SUSPENDED') {
          await tx.userSession.updateMany({
            where: { userId: existing.userId, revokedAt: null },
            data: { revokedAt: nowUtc },
          });
        }

        const nextDriver = await tx.driver.update({
          where: { id: driverId },
          data: {
            ...(input.licenseNumber !== undefined ? { licenseNumber: input.licenseNumber } : {}),
            ...(input.licenseExpiryAt !== undefined
              ? { licenseExpiryAt: input.licenseExpiryAt }
              : {}),
            ...(input.nationalIdLast4 !== undefined
              ? { nationalIdLast4: input.nationalIdLast4 }
              : {}),
            ...(input.status !== undefined || nextStatus !== existing.status
              ? { status: nextStatus }
              : {}),
            archivedAt: nextArchivedAt,
            isAvailableForFlexible: nextAvailableForFlexible,
            ...(input.notes !== undefined ? { notes: input.notes } : {}),
          },
          include: DRIVER_WITH_ACTIVE_ASSIGNMENT_INCLUDE,
        });

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action:
              nextStatus === 'ARCHIVED' && existing.status !== 'ARCHIVED'
                ? 'DRIVER_ARCHIVED'
                : 'DRIVER_UPDATED',
            entityType: 'Driver',
            entityId: driverId,
            beforeState: {
              status: existing.status,
              userStatus: existing.user.status,
              licenseNumber: existing.licenseNumber,
              isAvailableForFlexible: existing.isAvailableForFlexible,
            },
            afterState: {
              status: nextDriver.status,
              userStatus: effectiveUserStatus,
              licenseNumber: nextDriver.licenseNumber,
              isAvailableForFlexible: nextDriver.isAvailableForFlexible,
              ...(input.reason ? { reason: input.reason } : {}),
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return nextDriver;
      });

      return toDriverDto(updated as unknown as DriverRowForDto);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          errorCode: 'DRIVER_CONFLICT',
          message: 'رقم رخصة القيادة مسجل بالفعل',
        });
      }
      throw error;
    }
  }

  /**
   * Returns the authenticated driver's own operational profile strictly scoped via `@CurrentUser()`.
   */
  async getDriverSelfProfile(user: AuthenticatedUser): Promise<DriverDto> {
    const driver = await this.loadOwnedDriver(user);
    return toDriverDto(driver);
  }

  /**
   * Returns only the authenticated driver's currently assigned vehicle, or `null` when unassigned.
   */
  async getDriverSelfVehicle(user: AuthenticatedUser): Promise<DriverSelfVehicleDto> {
    const driver = await this.loadOwnedDriver(user);
    const dto = toDriverDto(driver);

    return {
      driverId: dto.id,
      assigned: dto.currentAssignment !== null,
      assignment: dto.currentAssignment
        ? {
            id: dto.currentAssignment.id,
            vehicleId: dto.currentAssignment.vehicleId,
            assignedAt: dto.currentAssignment.assignedAt,
            isCurrent: dto.currentAssignment.isCurrent,
            notes: dto.currentAssignment.notes,
          }
        : null,
      vehicle: dto.currentAssignment ? dto.currentAssignment.vehicle : null,
    };
  }

  /**
   * Allows an active authenticated driver to manually check in their server-resolved vehicle
   * (active assigned trip first, standing vehicle assignment fallback) via Cairo hub preset
   * or browser geolocation coordinates.
   */
  async checkInDriverVehicleLocation(
    user: AuthenticatedUser,
    input: DriverManualCheckInInput,
    actor: DriversActorContext,
  ): Promise<VehicleWithCurrentAssignmentDto> {
    const driver = await this.loadOwnedDriver(user);

    if (
      driver.status !== 'ACTIVE' ||
      driver.archivedAt !== null ||
      driver.user.status !== 'ACTIVE' ||
      driver.user.archivedAt !== null
    ) {
      throw new ForbiddenException({
        errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
        message: 'حساب السائق غير نشط ولا يمكنه تحديث موقع المركبة حالياً',
      });
    }

    let resolvedVehicleId: string | null = null;
    if (typeof this.prisma.trip?.findFirst === 'function') {
      const activeTrip = await this.prisma.trip.findFirst({
        where: {
          driverId: driver.id,
          status: { in: ['DRIVER_ASSIGNED', 'READY', 'IN_PROGRESS'] },
          vehicleId: { not: null },
          vehicle: {
            archivedAt: null,
            status: { not: 'ARCHIVED' },
          },
        },
        orderBy: [{ scheduledDepartureAt: 'asc' }, { id: 'asc' }],
        select: { vehicleId: true },
      });
      resolvedVehicleId = activeTrip?.vehicleId ?? null;
    }

    if (!resolvedVehicleId) {
      const standingVehicle = driver.vehicleAssignments?.[0]?.vehicle;
      if (
        standingVehicle &&
        standingVehicle.status !== 'ARCHIVED' &&
        standingVehicle.archivedAt === null
      ) {
        resolvedVehicleId = standingVehicle.id;
      }
    }

    if (!resolvedVehicleId) {
      throw new ConflictException({
        errorCode: 'DRIVER_NO_ACTIVE_VEHICLE',
        message: 'لا توجد مركبة معينة لك حالياً لتحديث موقعها',
      });
    }

    let latitude: number;
    let longitude: number;
    let zoneNameAr: string | null = null;

    if ('hubCode' in input) {
      const hub = findCairoHubPreset(input.hubCode);
      if (!hub) {
        throw new BadRequestException({
          errorCode: 'VALIDATION_ERROR',
          message: 'رمز الموقف المحدد غير صالح',
        });
      }
      latitude = hub.latitude;
      longitude = hub.longitude;
      zoneNameAr = hub.nameAr;
    } else {
      latitude = input.latitude;
      longitude = input.longitude;
      zoneNameAr = input.zoneNameAr?.trim() || null;
    }

    return this.vehiclesService.updateManualLocation(
      resolvedVehicleId,
      {
        clearLocation: false,
        latitude,
        longitude,
        zoneNameAr,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
      actor,
      GpsSource.MANUAL_DRIVER,
    );
  }

  private normalizeNewUserInput(
    userInput: NonNullable<CreateDriverInput['user']>,
  ): NormalizedDriverUserInput {
    let normalizedPhone: string;
    try {
      normalizedPhone = normalizeEgyptPhone(userInput.phone);
    } catch {
      throw new BadRequestException({
        errorCode: 'VALIDATION_ERROR',
        message: 'يرجى إدخال رقم هاتف مصري صحيح يبدأ بـ 010 أو 011 أو 012 أو 015',
      });
    }

    return {
      fullName: userInput.fullName.trim(),
      phone: normalizedPhone,
      email: userInput.email ? userInput.email.trim().toLowerCase() : null,
      password: userInput.password,
      preferredLocale: userInput.preferredLocale ?? 'ar',
    };
  }

  private async createDriverUserInTx(
    tx: Prisma.TransactionClient,
    userInput: NormalizedDriverUserInput,
    passwordHash: string,
  ): Promise<string> {
    const duplicateAccount = await tx.user.findFirst({
      where: {
        OR: [
          { phone: userInput.phone },
          ...(userInput.email ? [{ email: userInput.email }] : []),
        ],
      },
      select: { id: true },
    });
    if (duplicateAccount) {
      throw new ConflictException({
        errorCode: 'AUTH_ACCOUNT_EXISTS',
        message: 'رقم الهاتف أو البريد الإلكتروني مسجل بالفعل',
      });
    }

    const createdUser = await tx.user.create({
      data: {
        fullName: userInput.fullName,
        phone: userInput.phone,
        email: userInput.email,
        passwordHash,
        primaryRole: UserRole.DRIVER,
        status: 'ACTIVE',
        preferredLocale: userInput.preferredLocale,
      },
    });
    return createdUser.id;
  }

  private async promoteExistingUserInTx(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<string> {
    const existingUser = await tx.user.findUnique({
      where: { id: userId },
      include: { driverProfile: { select: { id: true } } },
    });

    if (!existingUser) {
      throw new NotFoundException({
        errorCode: 'USER_NOT_FOUND',
        message: 'المستخدم غير موجود',
      });
    }
    if (existingUser.primaryRole === UserRole.ADMIN) {
      throw new BadRequestException({
        errorCode: 'DRIVER_ADMIN_USER_FORBIDDEN',
        message: 'لا يمكن تحويل حساب مدير نظام إلى حساب سائق',
      });
    }
    if (existingUser.status !== 'ACTIVE') {
      throw new BadRequestException({
        errorCode: 'DRIVER_USER_INACTIVE',
        message: 'لا يمكن إنشاء ملف سائق لحساب موقوف أو مؤرشف',
      });
    }
    if (existingUser.driverProfile) {
      throw new ConflictException({
        errorCode: 'DRIVER_PROFILE_EXISTS',
        message: 'هذا المستخدم لديه ملف سائق بالفعل',
      });
    }

    if (existingUser.primaryRole !== UserRole.DRIVER) {
      await tx.user.update({
        where: { id: existingUser.id },
        data: { primaryRole: UserRole.DRIVER },
      });
    }
    return existingUser.id;
  }

  private resolveNextUserStatus(
    input: UpdateDriverInput,
    targetPrimaryRole: UserRole,
    targetUserId: string,
    actor: DriversActorContext,
  ): UserAccountStatus | undefined {
    let nextUserStatus: UserAccountStatus | undefined;
    if (input.userStatus !== undefined) {
      nextUserStatus = input.userStatus as UserAccountStatus;
    } else if (input.archiveUser === true) {
      nextUserStatus = 'ARCHIVED';
    }

    if (nextUserStatus !== undefined && nextUserStatus !== 'ACTIVE') {
      if (targetPrimaryRole === UserRole.ADMIN) {
        throw new BadRequestException({
          errorCode: 'DRIVER_ADMIN_USER_FORBIDDEN',
          message: 'لا يمكن إيقاف أو أرشفة حساب مدير نظام من وحدة السائقين',
        });
      }
      if (actor.userId && actor.userId === targetUserId) {
        throw new BadRequestException({
          errorCode: 'USER_SELF_DEACTIVATION_FORBIDDEN',
          message: 'لا يمكنك إيقاف أو أرشفة حسابك الشخصي',
        });
      }
    }

    return nextUserStatus;
  }

  private async closeActiveDriverAssignmentInTx(
    tx: Prisma.TransactionClient,
    driverId: string,
    nowUtc: Date,
    actor: DriversActorContext,
    reason: string,
  ): Promise<void> {
    await closeActiveAssignmentInTx(
      tx,
      this.auditService,
      { driverId },
      nowUtc,
      actor,
      reason,
    );
  }

  private async loadOwnedDriver(user: AuthenticatedUser): Promise<DriverRowForDto> {
    if (!user.driverId) {
      throw new NotFoundException({
        errorCode: 'DRIVER_PROFILE_NOT_FOUND',
        message: 'ملف السائق غير موجود لهذا الحساب',
      });
    }

    await this.ownershipService.assertDriverOwns(user, user.driverId, {
      allowAdmin: false,
      entityType: 'Driver',
      entityId: user.driverId,
    });

    const driver = await this.prisma.driver.findUnique({
      where: { userId: user.id },
      include: DRIVER_WITH_ACTIVE_ASSIGNMENT_INCLUDE,
    });

    if (!driver || driver.id !== user.driverId) {
      throw new NotFoundException({
        errorCode: 'DRIVER_PROFILE_NOT_FOUND',
        message: 'ملف السائق غير موجود لهذا الحساب',
      });
    }

    return driver as unknown as DriverRowForDto;
  }
}
