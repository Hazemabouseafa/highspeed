import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma, type BookingStatus, type BookingType, type PaymentStatus } from '@prisma/client';
import {
  BookingStatus as SharedBookingStatus,
  BookingType as SharedBookingType,
  PaymentMethod as SharedPaymentMethod,
  PaymentStatus as SharedPaymentStatus,
  type UserRole,
} from '@smart-fleet/shared/enums';
import {
  InvalidStateTransitionError,
  assertBookingTransition,
} from '@smart-fleet/shared/state-machines';
import { CANCELLABLE_BOOKING_STATUSES } from '../../common/utils/booking-cancellation-tx';
import { isBookingConcurrencyConstraintError } from '../../common/utils/prisma-errors';
import { lockRowForUpdate } from '../../common/utils/prisma-locks';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { OwnershipService } from '../rbac/ownership.service';
import type { AuthenticatedUser } from '../rbac/rbac.decorators';
import { RealtimePublisherService } from '../realtime/realtime-publisher.service';
import type { BookingUpdatedPayload } from '../realtime/realtime.types';
import { SettingsService } from '../settings/settings.service';
import { serializeDecimalMoney } from '../routes/routes.schemas';
import { SAFE_TRIP_SCALAR_SELECT, resolveTripDateFilterRange } from '../trips/trips.schemas';
import {
  SAFE_BOOKING_HISTORY_ADMIN_SELECT,
  SAFE_BOOKING_HISTORY_CUSTOMER_SELECT,
  SAFE_BOOKING_SEAT_SELECT,
  SAFE_BOOKING_STOP_SELECT,
  SAFE_BOOKING_TRIP_FOR_ADMIN_SELECT,
  SAFE_BOOKING_TRIP_FOR_CUSTOMER_SELECT,
  SAFE_BOOKING_VEHICLE_SELECT,
  extractBookingSeatNumbers,
  toAdminBookingDetailDto,
  toCustomerBookingDetailDto,
  toCustomerBookingSummaryDto,
  type AdminBookingDetailDto,
  type AdminCancelBookingBodyInput,
  type BookingRowForDto,
  type CancelBookingBodyInput,
  type CancellationQuoteDto,
  type CreateBookingBodyInput,
  type CustomerBookingDetailDto,
  type DriverManifestBookingDto,
  type ListAdminBookingsQuery,
  type ListCustomerBookingsQuery,
  type ListDriverTripBookingsQuery,
  type PaginatedAdminBookingsResponse,
  type PaginatedCustomerBookingsResponse,
  type PaginatedDriverManifestResponse,
} from './bookings.schemas';
import { IdempotencyService } from './idempotency.service';
import { PricingService, assertFixedTripBookable } from './pricing.service';

export interface BookingsActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

export interface CreateBookingOutcome {
  statusCode: number;
  booking: CustomerBookingDetailDto;
  replayed: boolean;
}

export interface CancelBookingOutcome {
  booking: CustomerBookingDetailDto | AdminBookingDetailDto;
  cancellation: CancellationQuoteDto;
}

const DEFAULT_DRIVER_MANIFEST_STATUSES: BookingStatus[] = [
  'PENDING',
  'AWAITING_APPROVAL',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
];

const CUSTOMER_BOOKING_SUMMARY_SELECT: Prisma.BookingSelect = {
  id: true,
  bookingCode: true,
  customerId: true,
  tripId: true,
  tripRequestId: true,
  bookingType: true,
  status: true,
  paymentMethod: true,
  paymentStatus: true,
  seatCount: true,
  unitPrice: true,
  totalAmount: true,
  currency: true,
  pickupStopId: true,
  dropoffStopId: true,
  pickupAddress: true,
  dropoffAddress: true,
  notes: true,
  holdExpiresAt: true,
  confirmedAt: true,
  cancelledAt: true,
  cancellationReason: true,
  createdAt: true,
  updatedAt: true,
  seatAllocations: {
    select: SAFE_BOOKING_SEAT_SELECT,
    orderBy: { seatNumber: 'asc' },
  },
  trip: {
    select: SAFE_BOOKING_TRIP_FOR_CUSTOMER_SELECT,
  },
};

const CUSTOMER_BOOKING_DETAIL_SELECT: Prisma.BookingSelect = {
  ...CUSTOMER_BOOKING_SUMMARY_SELECT,
  pickupStop: { select: SAFE_BOOKING_STOP_SELECT },
  dropoffStop: { select: SAFE_BOOKING_STOP_SELECT },
  vehicleAllocation: { select: SAFE_BOOKING_VEHICLE_SELECT },
  statusHistory: {
    select: SAFE_BOOKING_HISTORY_CUSTOMER_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
};

const ADMIN_BOOKING_DETAIL_SELECT: Prisma.BookingSelect = {
  ...CUSTOMER_BOOKING_DETAIL_SELECT,
  cancelledByUserId: true,
  customer: {
    select: {
      id: true,
      fullName: true,
      phone: true,
      email: true,
    },
  },
  trip: {
    select: SAFE_BOOKING_TRIP_FOR_ADMIN_SELECT,
  },
  statusHistory: {
    select: SAFE_BOOKING_HISTORY_ADMIN_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
};

function generateBookingCode(): string {
  const token = randomBytes(5).toString('hex').toUpperCase();
  return `SF-${token}`;
}

@Injectable()
export class BookingsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OwnershipService) private readonly ownershipService: OwnershipService,
    @Inject(SettingsService) private readonly settingsService: SettingsService,
    @Inject(PricingService) private readonly pricingService: PricingService,
    @Inject(IdempotencyService) private readonly idempotencyService: IdempotencyService,
    @Optional()
    @Inject(RealtimePublisherService)
    private readonly realtimePublisher?: RealtimePublisherService,
    @Optional()
    @Inject(NotificationsService)
    private readonly notificationsService?: NotificationsService,
  ) {}

  async createBooking(
    user: AuthenticatedUser,
    input: CreateBookingBodyInput,
    rawIdempotencyKey: string | string[] | undefined,
    actor: BookingsActorContext,
  ): Promise<CreateBookingOutcome> {
    const idempotencyKey = this.idempotencyService.validateIdempotencyKey(rawIdempotencyKey);
    const nowUtc = new Date();
    let postCommitEvent: BookingUpdatedPayload | null = null;

    const canonicalPayload = {
      tripId: input.tripId,
      bookingType: input.bookingType,
      ...(input.bookingType === SharedBookingType.SEAT ? { seatCount: input.seatCount } : {}),
      paymentMethod: input.paymentMethod,
      pickupStopId: input.pickupStopId ?? null,
      dropoffStopId: input.dropoffStopId ?? null,
      notes: input.notes ?? null,
    };

    const result = await this.idempotencyService.execute<CustomerBookingDetailDto>({
      userId: user.id,
      endpoint: 'POST /api/v1/bookings',
      idempotencyKey,
      payload: canonicalPayload,
      nowUtc,
      runInTx: async (tx) => {
        await lockRowForUpdate(tx, 'trips', input.tripId);

        const trip = (await tx.trip.findUnique({
          where: { id: input.tripId },
          select: {
            ...SAFE_TRIP_SCALAR_SELECT,
            route: {
              select: {
                id: true,
                code: true,
                nameAr: true,
                nameEn: true,
                isActive: true,
                archivedAt: true,
              },
            },
            vehicle: {
              select: {
                id: true,
                status: true,
                seatCapacity: true,
              },
            },
          },
        })) as unknown as {
          id: string;
          tripKind: 'FIXED_ROUTE' | 'FLEXIBLE_TRIP';
          status: string;
          routeId: string | null;
          vehicleId: string | null;
          driverId: string | null;
          originNameAr: string;
          destinationNameAr: string;
          scheduledDepartureAt: Date;
          scheduledArrivalAt: Date | null;
          totalSeatCapacity: number;
          bookedSeatsCount: number;
          seatPrice: Prisma.Decimal;
          fullVehiclePrice: Prisma.Decimal;
          allowSeatBooking: boolean;
          allowFullVehicleBooking: boolean;
          route: {
            id: string;
            code: string;
            nameAr: string;
            nameEn: string | null;
            isActive: boolean;
            archivedAt: Date | null;
          } | null;
          vehicle: {
            id: string;
            status: string;
            seatCapacity: number;
          } | null;
        } | null;

        if (!trip) {
          throw new NotFoundException({
            errorCode: 'TRIP_NOT_FOUND',
            message: 'الرحلة غير موجودة',
          });
        }

        assertFixedTripBookable(trip, nowUtc);

        if (trip.vehicle && (trip.vehicle.status === 'ARCHIVED' || trip.vehicle.status === 'MAINTENANCE')) {
          throw new ConflictException({
            errorCode: 'VEHICLE_UNAVAILABLE',
            message: 'المركبة المخصصة لهذه الرحلة غير متاحة حالياً',
          });
        }

        // Validate route stops if provided
        let pickupStop: {
          id: string;
          routeId: string;
          stopOrder: number;
          nameAr: string;
          pickupAllowed: boolean;
        } | null = null;
        let dropoffStop: {
          id: string;
          routeId: string;
          stopOrder: number;
          nameAr: string;
          dropoffAllowed: boolean;
        } | null = null;

        if (input.pickupStopId) {
          pickupStop = await tx.routeStop.findUnique({
            where: { id: input.pickupStopId },
            select: {
              id: true,
              routeId: true,
              stopOrder: true,
              nameAr: true,
              pickupAllowed: true,
            },
          });
          if (!pickupStop || pickupStop.routeId !== trip.routeId) {
            throw new BadRequestException({
              errorCode: 'INVALID_ROUTE_STOP',
              message: 'محطة الركوب غير تابعة لمسار هذه الرحلة',
            });
          }
          if (!pickupStop.pickupAllowed) {
            throw new BadRequestException({
              errorCode: 'PICKUP_STOP_NOT_ALLOWED',
              message: 'محطة الركوب المحددة لا تسمح بالصعود',
            });
          }
        }

        if (input.dropoffStopId) {
          dropoffStop = await tx.routeStop.findUnique({
            where: { id: input.dropoffStopId },
            select: {
              id: true,
              routeId: true,
              stopOrder: true,
              nameAr: true,
              dropoffAllowed: true,
            },
          });
          if (!dropoffStop || dropoffStop.routeId !== trip.routeId) {
            throw new BadRequestException({
              errorCode: 'INVALID_ROUTE_STOP',
              message: 'محطة النزول غير تابعة لمسار هذه الرحلة',
            });
          }
          if (!dropoffStop.dropoffAllowed) {
            throw new BadRequestException({
              errorCode: 'DROPOFF_STOP_NOT_ALLOWED',
              message: 'محطة النزول المحددة لا تسمح بالنزول',
            });
          }
        }

        if (pickupStop && dropoffStop && pickupStop.stopOrder >= dropoffStop.stopOrder) {
          throw new BadRequestException({
            errorCode: 'INVALID_STOP_ORDER',
            message: 'ترتيب محطة الركوب يجب أن يسبق محطة النزول',
          });
        }

        // Strict SEAT vs FULL_VEHICLE mutual exclusion
        const activeVehicleLock = await tx.bookingVehicle.findFirst({
          where: { tripId: trip.id, isActive: true },
          select: { id: true },
        });
        if (activeVehicleLock) {
          throw new ConflictException({
            errorCode: 'VEHICLE_FULL_BOOKED',
            message: 'تم حجز المركبة بالكامل بالفعل لهذه الرحلة',
          });
        }

        const allocatedSeatNumbers: number[] = [];

        if (input.bookingType === SharedBookingType.FULL_VEHICLE) {
          if (!trip.allowFullVehicleBooking) {
            throw new ConflictException({
              errorCode: 'FULL_VEHICLE_BOOKING_NOT_ALLOWED',
              message: 'حجز المركبة بالكامل غير متاح لهذه الرحلة',
            });
          }

          const existingActiveSeats = await tx.bookingSeat.count({
            where: { tripId: trip.id, isActive: true },
          });
          if (existingActiveSeats > 0 || trip.bookedSeatsCount > 0) {
            throw new ConflictException({
              errorCode: 'TRIP_HAS_EXISTING_BOOKINGS',
              message: 'لا يمكن حجز المركبة بالكامل لوجود مقاعد محجوزة مسبقاً على هذه الرحلة',
            });
          }
        } else {
          if (!trip.allowSeatBooking) {
            throw new ConflictException({
              errorCode: 'SEAT_BOOKING_NOT_ALLOWED',
              message: 'حجز المقاعد الفردية غير متاح لهذه الرحلة',
            });
          }

          const availableSeats = trip.totalSeatCapacity - trip.bookedSeatsCount;
          if (availableSeats < input.seatCount) {
            throw new ConflictException({
              errorCode: 'INSUFFICIENT_SEAT_CAPACITY',
              message: 'عذراً، لا تتوفر مقاعد كافية على هذه الرحلة',
            });
          }

          const activeSeats = await tx.bookingSeat.findMany({
            where: { tripId: trip.id, isActive: true },
            select: { seatNumber: true },
            orderBy: { seatNumber: 'asc' },
          });
          const taken = new Set(activeSeats.map((s) => s.seatNumber));
          for (let seatNum = 1; seatNum <= trip.totalSeatCapacity; seatNum += 1) {
            if (!taken.has(seatNum)) {
              allocatedSeatNumbers.push(seatNum);
              if (allocatedSeatNumbers.length === input.seatCount) {
                break;
              }
            }
          }
          if (allocatedSeatNumbers.length < input.seatCount) {
            throw new ConflictException({
              errorCode: 'INSUFFICIENT_SEAT_CAPACITY',
              message: 'عذراً، تم حجز المقاعد المتبقية للتو',
            });
          }
        }

        const pricing = this.pricingService.quoteFixedTripAmounts({
          seatPrice: trip.seatPrice,
          fullVehiclePrice: trip.fullVehiclePrice,
          totalSeatCapacity: trip.totalSeatCapacity,
          bookingType: input.bookingType,
          seatCount: input.bookingType === SharedBookingType.SEAT ? input.seatCount : undefined,
        });

        const companySettings = await this.settingsService.getCompanySettings();
        const isCash = input.paymentMethod === SharedPaymentMethod.CASH;

        let initialStatus: BookingStatus;
        let confirmedAt: Date | null = null;
        let holdExpiresAt: Date | null = null;

        if (isCash) {
          assertBookingTransition(SharedBookingStatus.PENDING, SharedBookingStatus.CONFIRMED);
          initialStatus = SharedBookingStatus.CONFIRMED;
          confirmedAt = nowUtc;
        } else {
          const holdTtlMinutes = await this.pricingService.resolveHoldTtlMinutes(tx);
          initialStatus = SharedBookingStatus.PENDING;
          holdExpiresAt = new Date(nowUtc.getTime() + holdTtlMinutes * 60_000);
        }

        const booking = await tx.booking.create({
          data: {
            bookingCode: generateBookingCode(),
            customerId: user.id,
            tripId: trip.id,
            bookingType: input.bookingType,
            status: initialStatus,
            paymentMethod: input.paymentMethod,
            paymentStatus: SharedPaymentStatus.UNPAID,
            seatCount: pricing.seatCount,
            unitPrice: new Prisma.Decimal(pricing.unitPrice),
            totalAmount: new Prisma.Decimal(pricing.totalAmount),
            currency: companySettings.currency,
            pickupStopId: pickupStop?.id ?? null,
            dropoffStopId: dropoffStop?.id ?? null,
            pickupAddress: pickupStop?.nameAr ?? trip.originNameAr,
            dropoffAddress: dropoffStop?.nameAr ?? trip.destinationNameAr,
            notes: input.notes ?? null,
            holdExpiresAt,
            confirmedAt,
          },
          select: { id: true, bookingCode: true },
        });

        try {
          if (input.bookingType === SharedBookingType.FULL_VEHICLE) {
            const reservedFrom = trip.scheduledDepartureAt;
            const reservedTo =
              trip.scheduledArrivalAt &&
              trip.scheduledArrivalAt.getTime() > reservedFrom.getTime()
                ? trip.scheduledArrivalAt
                : new Date(reservedFrom.getTime() + 4 * 3_600_000);

            await tx.bookingVehicle.create({
              data: {
                bookingId: booking.id,
                tripId: trip.id,
                vehicleId: trip.vehicleId,
                reservedFrom,
                reservedTo,
                isActive: true,
              },
            });

            await tx.trip.update({
              where: { id: trip.id },
              data: { bookedSeatsCount: trip.totalSeatCapacity },
            });
          } else {
            await tx.bookingSeat.createMany({
              data: allocatedSeatNumbers.map((seatNumber) => ({
                bookingId: booking.id,
                tripId: trip.id,
                seatNumber,
                isActive: true,
              })),
            });

            await tx.trip.update({
              where: { id: trip.id },
              data: { bookedSeatsCount: trip.bookedSeatsCount + pricing.seatCount },
            });
          }
        } catch (err) {
          if (isBookingConcurrencyConstraintError(err)) {
            throw new ConflictException({
              errorCode: 'VEHICLE_OR_SEAT_CONFLICT',
              message: 'تعارض متزامن في حجز المقعد أو المركبة، يرجى تحديث الرحلات المتاحة والمحاولة مجدداً',
            });
          }
          throw err;
        }

        const historyEntries: Prisma.BookingStatusHistoryCreateManyInput[] = isCash
          ? [
              {
                bookingId: booking.id,
                fromStatus: null,
                toStatus: SharedBookingStatus.PENDING,
                changedByUserId: user.id,
                actorRole: user.primaryRole,
                reason: 'تم إنشاء الحجز',
                createdAt: nowUtc,
              },
              {
                bookingId: booking.id,
                fromStatus: SharedBookingStatus.PENDING,
                toStatus: SharedBookingStatus.CONFIRMED,
                changedByUserId: user.id,
                actorRole: user.primaryRole,
                reason: 'تأكيد تلقائي لحجز الخط الثابت (الدفع نقداً)',
                createdAt: new Date(nowUtc.getTime() + 1),
              },
            ]
          : [
              {
                bookingId: booking.id,
                fromStatus: null,
                toStatus: SharedBookingStatus.PENDING,
                changedByUserId: user.id,
                actorRole: user.primaryRole,
                reason: 'حجز مؤقت بانتظار إتمام الدفع الإلكتروني',
                createdAt: nowUtc,
              },
            ];

        await tx.bookingStatusHistory.createMany({ data: historyEntries });

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? user.id,
            actorRole: actor.actorRole ?? user.primaryRole,
            action: 'BOOKING_CREATED',
            entityType: 'Booking',
            entityId: booking.id,
            afterState: {
              bookingCode: booking.bookingCode,
              tripId: trip.id,
              bookingType: input.bookingType,
              seatCount: pricing.seatCount,
              status: initialStatus,
              paymentMethod: input.paymentMethod,
              paymentStatus: SharedPaymentStatus.UNPAID,
              unitPrice: pricing.unitPrice,
              totalAmount: pricing.totalAmount,
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        const loaded = (await tx.booking.findUnique({
          where: { id: booking.id },
          select: CUSTOMER_BOOKING_DETAIL_SELECT,
        })) as unknown as BookingRowForDto | null;

        if (!loaded) {
          throw new Error('Failed to load created booking');
        }

        const cancellationQuote = await this.pricingService.evaluateCancellationPolicy({
          totalAmount: loaded.totalAmount,
          scheduledDepartureAt: trip.scheduledDepartureAt,
          nowUtc,
          paymentStatus: loaded.paymentStatus,
          tx,
        });

        const dto = toCustomerBookingDetailDto(loaded, cancellationQuote);

        postCommitEvent = {
          bookingId: dto.id,
          bookingCode: dto.bookingCode,
          customerId: dto.customerId,
          tripId: dto.tripId,
          driverId: trip.driverId,
          status: dto.status,
          paymentStatus: dto.paymentStatus,
          updatedAt: dto.updatedAt,
        };

        return {
          statusCode: 201,
          body: dto,
        };
      },
    });

    if (!result.replayed && postCommitEvent) {
      this.realtimePublisher?.publishBookingUpdated(postCommitEvent);
      await this.notificationsService?.notifyBookingCreated({
        bookingId: result.body.id,
        bookingCode: result.body.bookingCode,
        customerId: result.body.customerId,
        status: result.body.status,
        totalAmount: result.body.totalAmount,
        currency: result.body.currency,
      });
    }

    return {
      statusCode: result.statusCode,
      booking: result.body,
      replayed: result.replayed,
    };
  }

  async listCustomerBookings(
    user: AuthenticatedUser,
    query: ListCustomerBookingsQuery,
  ): Promise<PaginatedCustomerBookingsResponse> {
    const where: Prisma.BookingWhereInput = {
      customerId: user.id,
      ...(query.status ? { status: query.status as BookingStatus } : {}),
      ...(query.bookingType ? { bookingType: query.bookingType as BookingType } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.booking.findMany({
        where,
        select: CUSTOMER_BOOKING_SUMMARY_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.booking.count({ where }),
    ]);

    return {
      items: (rows as unknown as BookingRowForDto[]).map(toCustomerBookingSummaryDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getCustomerBookingById(
    user: AuthenticatedUser,
    bookingId: string,
    actor: BookingsActorContext,
  ): Promise<CustomerBookingDetailDto> {
    const row = (await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: CUSTOMER_BOOKING_DETAIL_SELECT,
    })) as unknown as BookingRowForDto | null;

    if (!row) {
      throw new NotFoundException({
        errorCode: 'BOOKING_NOT_FOUND',
        message: 'الحجز غير موجود',
      });
    }

    await this.ownershipService.assertCustomerOwns(user, row.customerId, {
      entityType: 'Booking',
      entityId: bookingId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      traceId: actor.traceId,
    });

    const cancellationQuote =
      row.trip && CANCELLABLE_BOOKING_STATUSES.includes(row.status)
        ? await this.pricingService.evaluateCancellationPolicy({
            totalAmount: row.totalAmount,
            scheduledDepartureAt: row.trip.scheduledDepartureAt,
            nowUtc: new Date(),
            paymentStatus: row.paymentStatus,
          })
        : null;

    return toCustomerBookingDetailDto(row, cancellationQuote);
  }

  async cancelCustomerBooking(
    user: AuthenticatedUser,
    bookingId: string,
    input: CancelBookingBodyInput,
    actor: BookingsActorContext,
  ): Promise<CancelBookingOutcome> {
    const preCheck = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, customerId: true },
    });
    if (!preCheck) {
      throw new NotFoundException({
        errorCode: 'BOOKING_NOT_FOUND',
        message: 'الحجز غير موجود',
      });
    }

    await this.ownershipService.assertCustomerOwns(user, preCheck.customerId, {
      entityType: 'Booking',
      entityId: bookingId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      traceId: actor.traceId,
    });

    return this.executeBookingCancellation({
      bookingId,
      reason: input.reason?.trim() || 'إلغاء الحجز بواسطة العميل',
      waivePenalty: false,
      actorUserId: user.id,
      actorRole: user.primaryRole,
      actor,
      isAdminView: false,
    });
  }

  async cancelAdminBooking(
    user: AuthenticatedUser,
    bookingId: string,
    input: AdminCancelBookingBodyInput,
    actor: BookingsActorContext,
  ): Promise<CancelBookingOutcome> {
    return this.executeBookingCancellation({
      bookingId,
      reason: input.reason.trim(),
      waivePenalty: input.waivePenalty,
      actorUserId: user.id,
      actorRole: user.primaryRole,
      actor,
      isAdminView: true,
    });
  }

  async listDriverTripBookings(
    user: AuthenticatedUser,
    tripId: string,
    query: ListDriverTripBookingsQuery,
    actor: BookingsActorContext,
  ): Promise<PaginatedDriverManifestResponse> {
    if (!user.driverId) {
      throw new NotFoundException({
        errorCode: 'DRIVER_PROFILE_NOT_FOUND',
        message: 'ملف السائق غير موجود لهذا الحساب',
      });
    }

    const driver = (await this.prisma.driver.findUnique({
      where: { id: user.driverId },
      select: {
        id: true,
        status: true,
        archivedAt: true,
        user: { select: { status: true } },
      },
    })) as unknown as {
      id: string;
      status: string;
      archivedAt: Date | null;
      user: { status: string } | null;
    } | null;

    if (
      !driver ||
      driver.status === 'SUSPENDED' ||
      driver.status === 'ARCHIVED' ||
      driver.archivedAt !== null ||
      driver.user?.status !== 'ACTIVE'
    ) {
      await this.auditService.record({
        actorUserId: actor.userId ?? user.id,
        actorRole: actor.actorRole ?? user.primaryRole,
        action: 'AUTH_FORBIDDEN',
        entityType: 'Driver',
        entityId: user.driverId,
        afterState: {
          reason: 'DRIVER_ACCOUNT_NOT_ACTIVE',
          driverStatus: driver?.status ?? null,
          driverArchivedAt: driver?.archivedAt ? driver.archivedAt.toISOString() : null,
          userStatus: driver?.user?.status ?? null,
          tripId,
        },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      });

      throw new ForbiddenException({
        errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
        message: 'حساب السائق موقوف أو مؤرشف ولا يمكنه عرض بيانات الركاب',
      });
    }

    const trip = await this.prisma.trip.findUnique({
      where: { id: tripId },
      select: { id: true, driverId: true },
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

    const where: Prisma.BookingWhereInput = {
      tripId,
      status: query.status
        ? (query.status as BookingStatus)
        : { in: DEFAULT_DRIVER_MANIFEST_STATUSES },
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.booking.findMany({
        where,
        select: {
          id: true,
          bookingCode: true,
          bookingType: true,
          status: true,
          paymentMethod: true,
          paymentStatus: true,
          seatCount: true,
          totalAmount: true,
          currency: true,
          notes: true,
          pickupAddress: true,
          dropoffAddress: true,
          confirmedAt: true,
          createdAt: true,
          pickupStop: { select: SAFE_BOOKING_STOP_SELECT },
          dropoffStop: { select: SAFE_BOOKING_STOP_SELECT },
          seatAllocations: {
            select: SAFE_BOOKING_SEAT_SELECT,
            orderBy: { seatNumber: 'asc' },
          },
          customer: {
            select: {
              fullName: true,
              phone: true,
            },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.booking.count({ where }),
    ]);

    const items: DriverManifestBookingDto[] = rows.map((row) => ({
      bookingId: row.id,
      bookingCode: row.bookingCode,
      bookingType: row.bookingType,
      status: row.status,
      paymentMethod: row.paymentMethod,
      paymentStatus: row.paymentStatus,
      seatCount: row.seatCount,
      seatNumbers: extractBookingSeatNumbers(row.seatAllocations, row.status),
      totalAmount: serializeDecimalMoney(row.totalAmount),
      currency: row.currency,
      notes: row.notes ?? null,
      pickupAddress: row.pickupAddress ?? null,
      dropoffAddress: row.dropoffAddress ?? null,
      pickupStop: row.pickupStop ?? null,
      dropoffStop: row.dropoffStop ?? null,
      confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      passenger: {
        fullName: row.customer?.fullName ?? '',
        phone: row.customer?.phone ?? '',
      },
    }));

    return {
      tripId,
      items,
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async listAdminBookings(query: ListAdminBookingsQuery): Promise<PaginatedAdminBookingsResponse> {
    const dateRange = resolveTripDateFilterRange(query.from, query.to);
    const where: Prisma.BookingWhereInput = {
      ...(query.status ? { status: query.status as BookingStatus } : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus as PaymentStatus } : {}),
      ...(query.bookingType ? { bookingType: query.bookingType as BookingType } : {}),
      ...(query.tripId ? { tripId: query.tripId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(dateRange ? { createdAt: dateRange } : {}),
      ...(query.search
        ? {
            OR: [{ bookingCode: { contains: query.search, mode: 'insensitive' } }],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.booking.findMany({
        where,
        select: ADMIN_BOOKING_DETAIL_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.booking.count({ where }),
    ]);

    return {
      items: (rows as unknown as BookingRowForDto[]).map((row) => toAdminBookingDetailDto(row)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getAdminBookingById(bookingId: string): Promise<AdminBookingDetailDto> {
    const row = (await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: ADMIN_BOOKING_DETAIL_SELECT,
    })) as unknown as BookingRowForDto | null;

    if (!row) {
      throw new NotFoundException({
        errorCode: 'BOOKING_NOT_FOUND',
        message: 'الحجز غير موجود',
      });
    }

    const cancellationQuote =
      row.trip && CANCELLABLE_BOOKING_STATUSES.includes(row.status)
        ? await this.pricingService.evaluateCancellationPolicy({
            totalAmount: row.totalAmount,
            scheduledDepartureAt: row.trip.scheduledDepartureAt,
            nowUtc: new Date(),
            paymentStatus: row.paymentStatus,
          })
        : null;

    return toAdminBookingDetailDto(row, cancellationQuote);
  }

  private async executeBookingCancellation(params: {
    bookingId: string;
    reason: string;
    waivePenalty: boolean;
    actorUserId: string;
    actorRole: UserRole;
    actor: BookingsActorContext;
    isAdminView: boolean;
  }): Promise<CancelBookingOutcome> {
    const nowUtc = new Date();
    const maxLockAttempts = 3;

    for (let attempt = 0; attempt < maxLockAttempts; attempt += 1) {
      const preRead = await this.prisma.booking.findUnique({
        where: { id: params.bookingId },
        select: { id: true, tripId: true },
      });

      if (!preRead) {
        throw new NotFoundException({
          errorCode: 'BOOKING_NOT_FOUND',
          message: 'الحجز غير موجود',
        });
      }

      const txResult = await this.prisma.$transaction(async (tx) => {
        // Enforce strict global lock order across apps/api: `trips` BEFORE `bookings`.
        await lockRowForUpdate(tx, 'trips', preRead.tripId);
        await lockRowForUpdate(tx, 'bookings', params.bookingId);

        const booking = await tx.booking.findUnique({
          where: { id: params.bookingId },
          select: {
            id: true,
            bookingCode: true,
            customerId: true,
            tripId: true,
            bookingType: true,
            status: true,
            paymentStatus: true,
            seatCount: true,
            totalAmount: true,
          },
        });

        if (!booking) {
          throw new NotFoundException({
            errorCode: 'BOOKING_NOT_FOUND',
            message: 'الحجز غير موجود',
          });
        }

        if (booking.tripId !== preRead.tripId) {
          return { retry: true as const };
        }

        try {
          assertBookingTransition(booking.status, SharedBookingStatus.CANCELLED);
        } catch (err) {
          if (err instanceof InvalidStateTransitionError) {
            throw new ConflictException({
              errorCode: 'INVALID_STATE_TRANSITION',
              message: `لا يمكن إلغاء الحجز في حالته الحالية (${booking.status})`,
            });
          }
          throw err;
        }

        const trip = await tx.trip.findUnique({
          where: { id: booking.tripId },
          select: {
            id: true,
            driverId: true,
            scheduledDepartureAt: true,
            bookedSeatsCount: true,
          },
        });

        if (!trip) {
          throw new NotFoundException({
            errorCode: 'TRIP_NOT_FOUND',
            message: 'الرحلة المرتبطة بالحجز غير موجودة',
          });
        }

        const cancellation = await this.pricingService.evaluateCancellationPolicy({
          totalAmount: booking.totalAmount,
          scheduledDepartureAt: trip.scheduledDepartureAt,
          nowUtc,
          paymentStatus: booking.paymentStatus,
          waivePenalty: params.waivePenalty,
          tx,
        });

        await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: SharedBookingStatus.CANCELLED,
            cancelledAt: nowUtc,
            cancelledByUserId: params.actorUserId,
            cancellationReason: params.reason.slice(0, 500),
          },
        });

        await tx.bookingSeat.updateMany({
          where: { bookingId: booking.id, isActive: true },
          data: { isActive: false, releasedAt: nowUtc },
        });

        await tx.bookingVehicle.updateMany({
          where: { bookingId: booking.id, isActive: true },
          data: { isActive: false, releasedAt: nowUtc },
        });

        const nextBookedSeats = Math.max(0, trip.bookedSeatsCount - booking.seatCount);
        await tx.trip.update({
          where: { id: trip.id },
          data: { bookedSeatsCount: nextBookedSeats },
        });

        await tx.bookingStatusHistory.create({
          data: {
            bookingId: booking.id,
            fromStatus: booking.status,
            toStatus: SharedBookingStatus.CANCELLED,
            changedByUserId: params.actorUserId,
            actorRole: params.actorRole,
            reason: params.reason.slice(0, 500),
            createdAt: nowUtc,
          },
        });

        await this.auditService.record(
          {
            actorUserId: params.actor.userId ?? params.actorUserId,
            actorRole: params.actor.actorRole ?? params.actorRole,
            action: 'BOOKING_CANCELLED',
            entityType: 'Booking',
            entityId: booking.id,
            beforeState: {
              status: booking.status,
              paymentStatus: booking.paymentStatus,
              bookedSeatsCount: trip.bookedSeatsCount,
            },
            afterState: {
              status: SharedBookingStatus.CANCELLED,
              cancelledAt: nowUtc.toISOString(),
              reason: params.reason.slice(0, 500),
              waivePenalty: params.waivePenalty,
              cancellation,
              bookedSeatsCount: nextBookedSeats,
            },
            ipAddress: params.actor.ipAddress ?? null,
            userAgent: params.actor.userAgent ?? null,
            traceId: params.actor.traceId ?? null,
          },
          tx,
        );

        const select = params.isAdminView
          ? ADMIN_BOOKING_DETAIL_SELECT
          : CUSTOMER_BOOKING_DETAIL_SELECT;

        const updatedRow = (await tx.booking.findUnique({
          where: { id: booking.id },
          select,
        })) as unknown as BookingRowForDto | null;

        if (!updatedRow) {
          throw new Error('Failed to load cancelled booking');
        }

        const bookingDto = params.isAdminView
          ? toAdminBookingDetailDto(updatedRow, cancellation)
          : toCustomerBookingDetailDto(updatedRow, cancellation);

        const event: BookingUpdatedPayload = {
          bookingId: booking.id,
          bookingCode: booking.bookingCode,
          customerId: booking.customerId,
          tripId: booking.tripId,
          driverId: trip.driverId,
          previousStatus: booking.status,
          status: SharedBookingStatus.CANCELLED,
          paymentStatus: booking.paymentStatus,
          releasedSeats: booking.seatCount,
          updatedAt: nowUtc.toISOString(),
        };

        return {
          retry: false as const,
          outcome: { booking: bookingDto, cancellation },
          event,
        };
      });

      if (!txResult.retry) {
        this.realtimePublisher?.publishBookingUpdated(txResult.event);
        await this.notificationsService?.notifyBookingCancelled({
          bookingId: txResult.event.bookingId,
          bookingCode: txResult.event.bookingCode,
          customerId: txResult.event.customerId,
          reason: params.reason,
        });
        return txResult.outcome;
      }
    }

    throw new ConflictException({
      errorCode: 'BOOKING_CONCURRENT_MODIFICATION',
      message: 'تعذر إتمام إلغاء الحجز بسبب تعديل متزامن، يرجى المحاولة مجدداً',
    });
  }
}
