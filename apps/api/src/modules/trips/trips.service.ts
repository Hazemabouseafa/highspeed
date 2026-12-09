import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma, type TripKind, type TripStatus } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import {
  InvalidStateTransitionError,
  assertTripTransition,
} from '@smart-fleet/shared/state-machines';
import { cascadeCancelTripBookingsInTx } from '../../common/utils/booking-cancellation-tx';
import { lockRowForUpdate } from '../../common/utils/prisma-locks';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { OwnershipService } from '../rbac/ownership.service';
import type { AuthenticatedUser } from '../rbac/rbac.decorators';
import { RealtimePublisherService } from '../realtime/realtime-publisher.service';
import { SAFE_VEHICLE_SELECT } from '../vehicles/vehicles.schemas';
import {
  ADMIN_TRIP_SELECT,
  PUBLIC_TRIP_SELECT,
  SAFE_TRIP_ROUTE_SUMMARY_SELECT,
  SAFE_TRIP_SCALAR_SELECT,
  getCairoDayBounds,
  resolveTripDateFilterRange,
  toAdminTripDto,
  toDriverTripDto,
  toPublicTripDto,
  type AdminTransitionTripStatusInput,
  type AdminTripDto,
  type DriverTransitionTripStatusInput,
  type DriverTripDto,
  type ListAdminTripsQuery,
  type ListDriverTripsQuery,
  type PaginatedAdminTripsResponse,
  type PaginatedDriverTripsResponse,
  type PaginatedPublicTripsResponse,
  type SearchPublicTripsQuery,
  type TripRowForDto,
  type UpdateTripInput,
} from './trips.schemas';
import { TripsSqlRepository } from './trips.sql';

export interface TripsActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

const DRIVER_TRIP_SELECT = {
  ...SAFE_TRIP_SCALAR_SELECT,
  route: {
    select: SAFE_TRIP_ROUTE_SUMMARY_SELECT,
  },
  vehicle: {
    select: SAFE_VEHICLE_SELECT,
  },
} as const;

const DRIVER_ALLOWED_TRANSITIONS: Partial<Record<TripStatus, TripStatus>> = {
  DRIVER_ASSIGNED: 'READY',
  READY: 'IN_PROGRESS',
  IN_PROGRESS: 'COMPLETED',
};

const ASSIGNMENT_REQUIRED_STATUSES = new Set<TripStatus>([
  'DRIVER_ASSIGNED',
  'READY',
  'IN_PROGRESS',
]);

const PRICE_CAPACITY_EDITABLE_STATUSES = new Set<TripStatus>([
  'SCHEDULED',
  'ACCEPTING_REQUESTS',
]);

@Injectable()
export class TripsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OwnershipService) private readonly ownershipService: OwnershipService,
    @Inject(TripsSqlRepository) private readonly tripsSql: TripsSqlRepository,
    @Optional()
    @Inject(RealtimePublisherService)
    private readonly realtimePublisher?: RealtimePublisherService,
    @Optional()
    @Inject(NotificationsService)
    private readonly notificationsService?: NotificationsService,
  ) {}

  async listAdminTrips(query: ListAdminTripsQuery): Promise<PaginatedAdminTripsResponse> {
    const dateRange = resolveTripDateFilterRange(query.from, query.to);
    const where: Prisma.TripWhereInput = {
      ...(query.status ? { status: query.status as TripStatus } : {}),
      ...(query.tripKind ? { tripKind: query.tripKind as TripKind } : {}),
      ...(query.routeId ? { routeId: query.routeId } : {}),
      ...(query.driverId ? { driverId: query.driverId } : {}),
      ...(query.vehicleId ? { vehicleId: query.vehicleId } : {}),
      ...(dateRange ? { scheduledDepartureAt: dateRange } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.trip.findMany({
        where,
        select: ADMIN_TRIP_SELECT,
        orderBy: [{ scheduledDepartureAt: 'asc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.trip.count({ where }),
    ]);

    return {
      items: (rows as unknown as TripRowForDto[]).map(toAdminTripDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getAdminTripById(tripId: string): Promise<AdminTripDto> {
    const trip = await this.prisma.trip.findUnique({
      where: { id: tripId },
      select: ADMIN_TRIP_SELECT,
    });

    if (!trip) {
      throw new NotFoundException({
        errorCode: 'TRIP_NOT_FOUND',
        message: 'الرحلة غير موجودة',
      });
    }

    return toAdminTripDto(trip as unknown as TripRowForDto);
  }

  async updateAdminTrip(
    tripId: string,
    input: UpdateTripInput,
    actor: TripsActorContext,
  ): Promise<AdminTripDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockRowForUpdate(tx, 'trips', tripId);

      const existing = await tx.trip.findUnique({
        where: { id: tripId },
        select: SAFE_TRIP_SCALAR_SELECT,
      });
      if (!existing) {
        throw new NotFoundException({
          errorCode: 'TRIP_NOT_FOUND',
          message: 'الرحلة غير موجودة',
        });
      }

      if (existing.status === 'COMPLETED' || existing.status === 'CANCELLED') {
        throw new ConflictException({
          errorCode: 'TRIP_TERMINAL_STATUS',
          message: 'لا يمكن تعديل رحلة مكتملة أو ملغاة',
        });
      }

      const isEditingPricesOrCapacity =
        input.seatPrice !== undefined ||
        input.fullVehiclePrice !== undefined ||
        input.totalSeatCapacity !== undefined;

      if (isEditingPricesOrCapacity && !PRICE_CAPACITY_EDITABLE_STATUSES.has(existing.status)) {
        throw new ConflictException({
          errorCode: 'TRIP_PRICING_OR_CAPACITY_LOCKED',
          message: 'يمكن تعديل الأسعار أو السعة فقط عندما تكون الرحلة مجدولة أو تستقبل الطلبات',
        });
      }

      const nextTotalSeatCapacity = input.totalSeatCapacity ?? existing.totalSeatCapacity;

      if (
        input.totalSeatCapacity !== undefined &&
        input.totalSeatCapacity < existing.bookedSeatsCount
      ) {
        throw new ConflictException({
          errorCode: 'TRIP_CAPACITY_BELOW_BOOKED',
          message: 'لا يمكن تقليل السعة الكلية للرحلة عن عدد المقاعد المحجوزة بالفعل',
        });
      }

      if (input.vehicleId !== undefined) {
        if (input.vehicleId === null) {
          if (ASSIGNMENT_REQUIRED_STATUSES.has(existing.status)) {
            throw new ConflictException({
              errorCode: 'TRIP_ASSIGNMENT_REQUIRED',
              message: 'لا يمكن إزالة المركبة في هذه الحالة التشغيلية للرحلة',
            });
          }
        } else {
          await this.assertVehicleEligibleForTripInTx(tx, input.vehicleId, {
            minBookedSeats: existing.bookedSeatsCount,
            requiredCapacity: nextTotalSeatCapacity,
          });
        }
      } else if (input.totalSeatCapacity !== undefined && existing.vehicleId) {
        const assignedVehicle = await tx.vehicle.findUnique({
          where: { id: existing.vehicleId },
          select: { id: true, seatCapacity: true },
        });
        if (assignedVehicle && assignedVehicle.seatCapacity < nextTotalSeatCapacity) {
          throw new ConflictException({
            errorCode: 'VEHICLE_CAPACITY_BELOW_TRIP_CAPACITY',
            message: 'سعة المركبة المعينة أقل من السعة الكلية المطلوبة للرحلة',
          });
        }
      }

      if (input.driverId !== undefined) {
        if (input.driverId === null) {
          if (ASSIGNMENT_REQUIRED_STATUSES.has(existing.status)) {
            throw new ConflictException({
              errorCode: 'TRIP_ASSIGNMENT_REQUIRED',
              message: 'لا يمكن إزالة السائق في هذه الحالة التشغيلية للرحلة',
            });
          }
        } else {
          await this.assertDriverEligibleForTripInTx(tx, input.driverId);
        }
      }

      const nextTrip = await tx.trip.update({
        where: { id: tripId },
        data: {
          ...(input.vehicleId !== undefined ? { vehicleId: input.vehicleId } : {}),
          ...(input.driverId !== undefined ? { driverId: input.driverId } : {}),
          ...(input.seatPrice !== undefined
            ? { seatPrice: new Prisma.Decimal(input.seatPrice) }
            : {}),
          ...(input.fullVehiclePrice !== undefined
            ? { fullVehiclePrice: new Prisma.Decimal(input.fullVehiclePrice) }
            : {}),
          ...(input.totalSeatCapacity !== undefined
            ? { totalSeatCapacity: input.totalSeatCapacity }
            : {}),
          ...(input.allowSeatBooking !== undefined
            ? { allowSeatBooking: input.allowSeatBooking }
            : {}),
          ...(input.allowFullVehicleBooking !== undefined
            ? { allowFullVehicleBooking: input.allowFullVehicleBooking }
            : {}),
        },
        select: ADMIN_TRIP_SELECT,
      });

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? null,
          actorRole: actor.actorRole ?? null,
          action: 'TRIP_UPDATED',
          entityType: 'Trip',
          entityId: tripId,
          beforeState: {
            vehicleId: existing.vehicleId,
            driverId: existing.driverId,
            totalSeatCapacity: existing.totalSeatCapacity,
            seatPrice: existing.seatPrice.toString(),
            fullVehiclePrice: existing.fullVehiclePrice.toString(),
          },
          afterState: {
            vehicleId: nextTrip.vehicleId,
            driverId: nextTrip.driverId,
            totalSeatCapacity: nextTrip.totalSeatCapacity,
            seatPrice: nextTrip.seatPrice.toString(),
            fullVehiclePrice: nextTrip.fullVehiclePrice.toString(),
            ...(input.reason ? { reason: input.reason } : {}),
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return nextTrip;
    });

    return toAdminTripDto(updated as unknown as TripRowForDto);
  }

  async transitionAdminTripStatus(
    tripId: string,
    input: AdminTransitionTripStatusInput,
    actor: TripsActorContext,
  ): Promise<AdminTripDto> {
    if (input.status === 'CANCELLED' && (!input.reason || input.reason.trim().length === 0)) {
      throw new BadRequestException({
        errorCode: 'VALIDATION_ERROR',
        message: 'سبب الإلغاء مطلوب عند إلغاء الرحلة',
      });
    }

    const nowUtc = new Date();
    const {
      nextTrip: updated,
      tripStatusEvent,
      cascadedBookingEvents,
    } = await this.prisma.$transaction(async (tx) => {
      await lockRowForUpdate(tx, 'trips', tripId);

      const existing = await tx.trip.findUnique({
        where: { id: tripId },
        select: SAFE_TRIP_SCALAR_SELECT,
      });
      if (!existing) {
        throw new NotFoundException({
          errorCode: 'TRIP_NOT_FOUND',
          message: 'الرحلة غير موجودة',
        });
      }

      try {
        assertTripTransition(existing.status, input.status);
      } catch (err) {
        if (err instanceof InvalidStateTransitionError) {
          throw new ConflictException({
            errorCode: 'INVALID_STATE_TRANSITION',
            message: `لا يمكن نقل الرحلة من ${existing.status} إلى ${input.status}`,
          });
        }
        throw err;
      }

      if (ASSIGNMENT_REQUIRED_STATUSES.has(input.status)) {
        if (!existing.driverId || !existing.vehicleId) {
          throw new ConflictException({
            errorCode: 'TRIP_ASSIGNMENT_REQUIRED',
            message: 'يجب تعيين السائق والمركبة للرحلة قبل الانتقال لهذه الحالة',
          });
        }

        await this.assertVehicleEligibleForTripInTx(tx, existing.vehicleId, {
          requiredCapacity: existing.totalSeatCapacity,
          notFoundAsConflict: true,
        });
        await this.assertDriverEligibleForTripInTx(tx, existing.driverId, {
          notFoundAsConflict: true,
        });
      }

      const cascadedBookings =
        input.status === 'CANCELLED'
          ? await cascadeCancelTripBookingsInTx({
              tx,
              auditService: this.auditService,
              tripId,
              driverId: existing.driverId ?? null,
              reason: input.reason!.trim(),
              nowUtc,
              actor,
            })
          : [];

      const nextTrip = await tx.trip.update({
        where: { id: tripId },
        data: {
          status: input.status,
          ...(input.status === 'IN_PROGRESS'
            ? { actualDepartureAt: existing.actualDepartureAt ?? nowUtc }
            : {}),
          ...(input.status === 'COMPLETED'
            ? { actualArrivalAt: existing.actualArrivalAt ?? nowUtc }
            : {}),
          ...(input.status === 'CANCELLED'
            ? {
                bookedSeatsCount: 0,
                cancellationReason: input.reason!.trim(),
              }
            : {}),
        },
        select: ADMIN_TRIP_SELECT,
      });

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? null,
          actorRole: actor.actorRole ?? null,
          action: input.status === 'CANCELLED' ? 'TRIP_CANCELLED' : 'TRIP_STATUS_UPDATED',
          entityType: 'Trip',
          entityId: tripId,
          beforeState: { status: existing.status },
          afterState: {
            status: nextTrip.status,
            ...(input.reason ? { reason: input.reason.trim() } : {}),
            ...(input.status === 'CANCELLED'
              ? { cascadedCancelledBookings: cascadedBookings.length }
              : {}),
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return {
        nextTrip,
        cascadedBookingEvents: cascadedBookings,
        tripStatusEvent: {
          tripId: nextTrip.id,
          driverId: nextTrip.driverId ?? null,
          previousStatus: existing.status,
          status: nextTrip.status,
          actualDepartureAt: nextTrip.actualDepartureAt
            ? nextTrip.actualDepartureAt.toISOString()
            : null,
          actualArrivalAt: nextTrip.actualArrivalAt ? nextTrip.actualArrivalAt.toISOString() : null,
          cancellationReason: nextTrip.cancellationReason ?? null,
          updatedAt: nowUtc.toISOString(),
        },
      };
    });

    this.realtimePublisher?.publishTripStatusUpdated(tripStatusEvent);
    await this.notificationsService?.notifyTripStatusChanged({
      tripId: tripStatusEvent.tripId,
      status: tripStatusEvent.status,
      previousStatus: tripStatusEvent.previousStatus,
      cancellationReason: tripStatusEvent.cancellationReason,
    });
    for (const evt of cascadedBookingEvents) {
      this.realtimePublisher?.publishBookingUpdated(evt);
      await this.notificationsService?.notifyBookingCancelled({
        bookingId: evt.bookingId,
        bookingCode: evt.bookingCode,
        customerId: evt.customerId,
        reason: input.reason?.trim() ?? null,
      });
    }

    return toAdminTripDto(updated as unknown as TripRowForDto);
  }

  async listDriverTrips(
    user: AuthenticatedUser,
    query: ListDriverTripsQuery,
    actor: TripsActorContext,
  ): Promise<PaginatedDriverTripsResponse> {
    const driverId = await this.assertDriverScope(user, actor);
    const dateRange = resolveTripDateFilterRange(query.from, query.to);

    const where: Prisma.TripWhereInput = {
      driverId,
      ...(query.status ? { status: query.status as TripStatus } : {}),
      ...(dateRange ? { scheduledDepartureAt: dateRange } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.trip.findMany({
        where,
        select: DRIVER_TRIP_SELECT,
        orderBy: [{ scheduledDepartureAt: 'asc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.trip.count({ where }),
    ]);

    return {
      items: (rows as unknown as TripRowForDto[]).map(toDriverTripDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getDriverTripById(
    user: AuthenticatedUser,
    tripId: string,
    actor: TripsActorContext,
  ): Promise<DriverTripDto> {
    await this.assertDriverScope(user, actor);

    const trip = await this.prisma.trip.findUnique({
      where: { id: tripId },
      select: DRIVER_TRIP_SELECT,
    });
    if (!trip) {
      throw new NotFoundException({
        errorCode: 'TRIP_NOT_FOUND',
        message: 'الرحلة غير موجودة',
      });
    }

    await this.ownershipService.assertDriverOwns(user, trip.driverId ?? 'UNASSIGNED', {
      allowAdmin: false,
      entityType: 'Trip',
      entityId: trip.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      traceId: actor.traceId,
    });

    return toDriverTripDto(trip as unknown as TripRowForDto);
  }

  async transitionDriverTripStatus(
    user: AuthenticatedUser,
    tripId: string,
    input: DriverTransitionTripStatusInput,
    actor: TripsActorContext,
  ): Promise<DriverTripDto> {
    const driverId = await this.assertDriverScope(user, actor);
    const nowUtc = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      await lockRowForUpdate(tx, 'trips', tripId);

      const driver = await tx.driver.findUnique({
        where: { id: driverId },
        select: {
          id: true,
          status: true,
          user: { select: { status: true } },
        },
      });
      if (
        !driver ||
        driver.status === 'SUSPENDED' ||
        driver.status === 'ARCHIVED' ||
        driver.user?.status !== 'ACTIVE'
      ) {
        throw new ForbiddenException({
          errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
          message: 'حساب السائق موقوف أو مؤرشف ولا يمكنه تنفيذ الرحلات',
        });
      }

      const existing = await tx.trip.findUnique({
        where: { id: tripId },
        select: SAFE_TRIP_SCALAR_SELECT,
      });
      if (!existing) {
        throw new NotFoundException({
          errorCode: 'TRIP_NOT_FOUND',
          message: 'الرحلة غير موجودة',
        });
      }

      await this.ownershipService.assertDriverOwns(user, existing.driverId ?? 'UNASSIGNED', {
        allowAdmin: false,
        entityType: 'Trip',
        entityId: existing.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        traceId: actor.traceId,
      });

      const allowedNextStatus = DRIVER_ALLOWED_TRANSITIONS[existing.status];
      if (!allowedNextStatus || allowedNextStatus !== input.status) {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `لا يمكن للسائق نقل الرحلة من ${existing.status} إلى ${input.status}`,
        });
      }

      try {
        assertTripTransition(existing.status, input.status);
      } catch (err) {
        if (err instanceof InvalidStateTransitionError) {
          throw new ConflictException({
            errorCode: 'INVALID_STATE_TRANSITION',
            message: `لا يمكن نقل الرحلة من ${existing.status} إلى ${input.status}`,
          });
        }
        throw err;
      }

      if (!existing.driverId || !existing.vehicleId) {
        throw new ConflictException({
          errorCode: 'TRIP_ASSIGNMENT_REQUIRED',
          message: 'يجب تعيين السائق والمركبة للرحلة قبل التنفيذ',
        });
      }

      const nextTrip = await tx.trip.update({
        where: { id: tripId },
        data: {
          status: input.status,
          ...(input.status === 'IN_PROGRESS'
            ? { actualDepartureAt: existing.actualDepartureAt ?? nowUtc }
            : {}),
          ...(input.status === 'COMPLETED'
            ? { actualArrivalAt: existing.actualArrivalAt ?? nowUtc }
            : {}),
        },
        select: DRIVER_TRIP_SELECT,
      });

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? user.id,
          actorRole: actor.actorRole ?? user.primaryRole,
          action: 'TRIP_STATUS_UPDATED',
          entityType: 'Trip',
          entityId: tripId,
          beforeState: { status: existing.status },
          afterState: { status: nextTrip.status, executedByDriverId: user.driverId },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return nextTrip;
    });

    await this.notificationsService?.notifyTripStatusChanged({
      tripId: updated.id,
      status: updated.status,
    });

    return toDriverTripDto(updated as unknown as TripRowForDto);
  }

  async searchPublicTrips(query: SearchPublicTripsQuery): Promise<PaginatedPublicTripsResponse> {
    const dayBounds = query.date ? getCairoDayBounds(query.date) : null;
    const skip = (query.page - 1) * query.limit;

    const { ids, total } = await this.tripsSql.searchBookablePublicTripIds(this.prisma, {
      routeId: query.routeId ?? null,
      dayStartUtc: dayBounds?.startUtc ?? null,
      dayEndUtc: dayBounds?.endUtc ?? null,
      seats: query.seats,
      now: new Date(),
      skip,
      limit: query.limit,
    });

    if (ids.length === 0) {
      return {
        items: [],
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      };
    }

    const rows = (await this.prisma.trip.findMany({
      where: { id: { in: ids } },
      select: PUBLIC_TRIP_SELECT,
      orderBy: [{ scheduledDepartureAt: 'asc' }, { id: 'asc' }],
    })) as unknown as TripRowForDto[];

    return {
      items: rows.map(toPublicTripDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  private async assertDriverScope(
    user: AuthenticatedUser,
    actor: TripsActorContext,
  ): Promise<string> {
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
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      traceId: actor.traceId,
    });

    return user.driverId;
  }

  private async assertVehicleEligibleForTripInTx(
    tx: Prisma.TransactionClient,
    vehicleId: string,
    opts: {
      minBookedSeats?: number;
      requiredCapacity: number;
      notFoundAsConflict?: boolean;
    },
  ): Promise<void> {
    const vehicle = await tx.vehicle.findUnique({
      where: { id: vehicleId },
      select: { id: true, status: true, seatCapacity: true },
    });
    if (!vehicle) {
      if (opts.notFoundAsConflict) {
        throw new ConflictException({
          errorCode: 'VEHICLE_INELIGIBLE',
          message: 'المركبة المعينة غير موجودة أو غير صالحة',
        });
      }
      throw new NotFoundException({
        errorCode: 'VEHICLE_NOT_FOUND',
        message: 'المركبة غير موجودة',
      });
    }
    if (vehicle.status !== 'ACTIVE') {
      throw new ConflictException({
        errorCode: 'VEHICLE_INELIGIBLE',
        message: 'يجب أن تكون المركبة نشطة وغير مؤرشفة أو في الصيانة',
      });
    }
    if (opts.minBookedSeats !== undefined && vehicle.seatCapacity < opts.minBookedSeats) {
      throw new ConflictException({
        errorCode: 'VEHICLE_CAPACITY_BELOW_BOOKED',
        message: 'سعة المركبة المختارة أقل من عدد المقاعد المحجوزة بالفعل',
      });
    }
    if (vehicle.seatCapacity < opts.requiredCapacity) {
      throw new ConflictException({
        errorCode: 'VEHICLE_CAPACITY_BELOW_TRIP_CAPACITY',
        message: 'سعة المركبة أقل من السعة الكلية المحددة للرحلة',
      });
    }
  }

  private async assertDriverEligibleForTripInTx(
    tx: Prisma.TransactionClient,
    driverId: string,
    opts?: { notFoundAsConflict?: boolean },
  ): Promise<void> {
    const driver = await tx.driver.findUnique({
      where: { id: driverId },
      select: {
        id: true,
        status: true,
        user: { select: { status: true } },
      },
    });
    if (!driver) {
      if (opts?.notFoundAsConflict) {
        throw new ConflictException({
          errorCode: 'DRIVER_INELIGIBLE',
          message: 'السائق المعين غير موجود أو غير نشط',
        });
      }
      throw new NotFoundException({
        errorCode: 'DRIVER_NOT_FOUND',
        message: 'السائق غير موجود',
      });
    }
    if (
      driver.status === 'ARCHIVED' ||
      driver.status === 'SUSPENDED' ||
      driver.user?.status !== 'ACTIVE'
    ) {
      throw new ConflictException({
        errorCode: 'DRIVER_INELIGIBLE',
        message: 'لا يمكن تعيين سائق موقوف أو مؤرشف أو حسابه غير نشط',
      });
    }
  }
}
