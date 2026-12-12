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
import { ConfigService } from '@nestjs/config';
import type { AppEnv, GpsProviderMode } from '../../config/env';
import {
  Prisma,
  type BookingStatus,
  type BookingType,
  type PaymentMethod,
  type TripRequestStatus,
} from '@prisma/client';
import {
  BookingStatus as SharedBookingStatus,
  BookingType as SharedBookingType,
  PaymentMethod as SharedPaymentMethod,
  PaymentStatus as SharedPaymentStatus,
  TripKind as SharedTripKind,
  TripRequestStatus as SharedTripRequestStatus,
  TripStatus as SharedTripStatus,
  type UserRole,
} from '@smart-fleet/shared/enums';
import {
  InvalidStateTransitionError,
  assertBookingTransition,
  assertTripRequestTransition,
} from '@smart-fleet/shared/state-machines';
import { formatPiastersToDecimal, parseDecimalToPiasters } from '@smart-fleet/shared/utils';
import { isBookingConcurrencyConstraintError } from '../../common/utils/prisma-errors';
import { lockRowForUpdate } from '../../common/utils/prisma-locks';
import { AuditService } from '../audit/audit.service';
import { PricingService } from '../bookings/pricing.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  GoogleMapsService,
  estimateFallbackRoadLeg,
  haversineDistanceMeters,
} from '../matching/google-maps.service';
import { PrismaService } from '../prisma/prisma.service';
import { OwnershipService } from '../rbac/ownership.service';
import type { AuthenticatedUser } from '../rbac/rbac.decorators';
import { RealtimePublisherService } from '../realtime/realtime-publisher.service';
import type {
  BookingUpdatedPayload,
  TripRequestUpdatedPayload,
  TripStatusUpdatedPayload,
} from '../realtime/realtime.types';
import { serializeDecimalMoney } from '../routes/routes.schemas';
import { SettingsService } from '../settings/settings.service';
import {
  resolveTripDateFilterRange,
  toAdminTripDto,
  toDriverTripDto,
  type AdminTripDto,
  type DriverTripDto,
  type TripRowForDto,
} from '../trips/trips.schemas';
import { TripsSqlRepository } from '../trips/trips.sql';
import {
  ADMIN_TRIP_SELECT_FOR_REQUESTS,
  DRIVER_TRIP_SELECT_FOR_REQUESTS,
  ACTIVE_TRIP_CONFLICT_STATUSES,
  DEFAULT_TRIP_REQUEST_TTL_MINUTES,
  TRIP_REQUEST_TTL_SETTING_KEY,
  buildClaimPricingBreakdown,
} from './trip-requests.helpers';
import {
  SAFE_ADMIN_TRIP_REQUEST_SELECT,
  SAFE_CUSTOMER_TRIP_REQUEST_SELECT,
  SAFE_DRIVER_OPEN_TRIP_REQUEST_SELECT,
  SAFE_TRIP_REQUEST_BOOKING_SUMMARY_SELECT,
  toAdminTripRequestDto,
  toCustomerTripRequestDto,
  toDriverTripRequestDto,
  toTripRequestBookingSummaryDto,
  type AdminAssignTripRequestBodyInput,
  type AdminRejectTripRequestBodyInput,
  type AdminTripRequestDto,
  type CancelTripRequestBodyInput,
  type CreateTripRequestBodyInput,
  type CustomerTripRequestDto,
  type DriverOpenTripRequestItemDto,
  type DriverOpenTripRequestsResponse,
  type DriverRejectTripRequestBodyInput,
  type DriverTripRequestDto,
  type ListAdminTripRequestsQuery,
  type ListCustomerTripRequestsQuery,
  type ListDriverOpenTripRequestsQuery,
  type PaginatedAdminTripRequestsResponse,
  type PaginatedCustomerTripRequestsResponse,
  type TripRequestBookingSummaryDto,
  type TripRequestBookingSummaryRow,
  type TripRequestRowForDto,
} from './trip-requests.schemas';
import { TripRequestsSqlRepository } from './trip-requests.sql';

export interface TripRequestsActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

export interface DriverAcceptTripRequestOutcome {
  tripRequest: DriverTripRequestDto;
  trip: DriverTripDto;
  booking: TripRequestBookingSummaryDto;
}

export interface AdminAssignTripRequestOutcome {
  tripRequest: AdminTripRequestDto;
  trip: AdminTripDto;
  booking: TripRequestBookingSummaryDto;
}

interface LoadedDriverForRequest {
  id: string;
  status: string;
  archivedAt: Date | null;
  isAvailableForFlexible: boolean;
  user: { status: string } | null;
  vehicleAssignments?: Array<{
    vehicleId: string;
    vehicle?: {
      id: string;
      status: string;
      seatCapacity: number;
      archivedAt: Date | null;
      lastLatitude: number | null;
      lastLongitude: number | null;
    } | null;
  }>;
}

interface LoadedVehicleForRequest {
  id: string;
  status: string;
  seatCapacity: number;
  archivedAt: Date | null;
}

interface ClaimRealtimeEvents {
  tripRequestEvent: TripRequestUpdatedPayload;
  tripEvent: TripStatusUpdatedPayload;
  bookingEvent: BookingUpdatedPayload;
}

function generateBookingCode(): string {
  const token = randomBytes(5).toString('hex').toUpperCase();
  return `SF-${token}`;
}

function isDriverAccountBlocked(driver: LoadedDriverForRequest | null): boolean {
  return (
    !driver ||
    driver.status === 'SUSPENDED' ||
    driver.status === 'ARCHIVED' ||
    driver.archivedAt !== null ||
    driver.user?.status !== 'ACTIVE'
  );
}

@Injectable()
export class TripRequestsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OwnershipService) private readonly ownershipService: OwnershipService,
    @Inject(SettingsService) private readonly settingsService: SettingsService,
    @Inject(PricingService) private readonly pricingService: PricingService,
    @Inject(TripsSqlRepository) private readonly tripsSql: TripsSqlRepository,
    @Inject(TripRequestsSqlRepository) private readonly tripRequestsSql: TripRequestsSqlRepository,
    @Inject(GoogleMapsService) private readonly googleMaps: GoogleMapsService,
    @Optional()
    @Inject(RealtimePublisherService)
    private readonly realtimePublisher?: RealtimePublisherService,
    @Optional()
    @Inject(NotificationsService)
    private readonly notificationsService?: NotificationsService,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  async createTripRequest(
    user: AuthenticatedUser,
    input: CreateTripRequestBodyInput,
    actor: TripRequestsActorContext,
  ): Promise<CustomerTripRequestDto> {
    const nowUtc = new Date();
    const requestedPickupAt = input.scheduledAt ? new Date(input.scheduledAt) : nowUtc;
    if (
      Number.isNaN(requestedPickupAt.getTime()) ||
      requestedPickupAt.getTime() < nowUtc.getTime() - 60_000
    ) {
      throw new BadRequestException({
        errorCode: 'PAST_PICKUP_TIME',
        message: 'وقت الاستلام المطلوب يجب ألا يكون في الماضي',
      });
    }

    const matrix = await this.googleMaps.computeRouteMatrix([input.pickup], [input.destination]);
    const entry = matrix.entries[0];
    const fallback = entry ? null : estimateFallbackRoadLeg(input.pickup, input.destination);
    const distanceMeters = entry?.distanceMeters ?? fallback!.distanceMeters;
    const etaMinutes = entry?.etaMinutes ?? fallback!.etaMinutes;
    const etaSource = entry?.etaSource ?? matrix.etaSource;

    const quote = await this.pricingService.quoteFlexibleTrip({
      distanceMeters,
      bookingType: input.bookingType,
      seatCount: input.bookingType === SharedBookingType.FULL_VEHICLE ? 1 : input.seatCount,
      nowUtc,
    });

    const ttlMinutes = await this.resolveTripRequestTtlMinutes();
    const expiresAt = new Date(nowUtc.getTime() + ttlMinutes * 60_000);
    const persistedSeatCount =
      input.bookingType === SharedBookingType.FULL_VEHICLE ? 1 : input.seatCount;

    const { dto, event } = await this.prisma.$transaction(async (tx) => {
      const createdId = await this.tripRequestsSql.insertTripRequest(tx, {
        customerId: user.id,
        bookingType: input.bookingType as BookingType,
        seatCount: persistedSeatCount,
        pickupAddress: input.pickupAddress,
        pickupLat: input.pickup.latitude,
        pickupLng: input.pickup.longitude,
        destinationAddress: input.destinationAddress,
        destinationLat: input.destination.latitude,
        destinationLng: input.destination.longitude,
        requestedPickupAt,
        preferredPaymentMethod: input.preferredPaymentMethod,
        quotedPrice: quote.totalAmount,
        notes: input.notes ?? null,
        expiresAt,
      });

      const row = (await tx.tripRequest.findUnique({
        where: { id: createdId },
        select: SAFE_CUSTOMER_TRIP_REQUEST_SELECT,
      })) as unknown as TripRequestRowForDto | null;

      if (!row) {
        throw new Error('Failed to load created trip request');
      }

      const resultDto = toCustomerTripRequestDto(row, quote.currency, {
        distanceMeters,
        distanceKm: quote.distanceKm ?? '0.00',
        etaMinutes,
        etaSource,
        pricingSource: quote.pricingSource === 'PRICING_RULE' ? 'PRICING_RULE' : 'DEFAULT_FALLBACK',
        pricingRuleId: quote.pricingRuleId,
      });

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? user.id,
          actorRole: actor.actorRole ?? user.primaryRole,
          action: 'TRIP_REQUEST_CREATED',
          entityType: 'TripRequest',
          entityId: resultDto.id,
          afterState: {
            bookingType: resultDto.bookingType,
            seatCount: resultDto.seatCount,
            status: resultDto.status,
            preferredPaymentMethod: resultDto.preferredPaymentMethod,
            quotedPrice: resultDto.quotedPrice,
            currency: resultDto.currency,
            expiresAt: resultDto.expiresAt,
            etaSource,
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      const postEvent: TripRequestUpdatedPayload = {
        tripRequestId: resultDto.id,
        customerId: resultDto.customerId,
        status: SharedTripRequestStatus.OPEN,
        tripId: null,
        updatedAt: resultDto.updatedAt,
      };

      return { dto: resultDto, event: postEvent };
    });

    this.realtimePublisher?.publishTripRequestUpdated({
      ...event,
      targetDriverIds: await this.findEligibleFlexibleDriverIds(
        input.bookingType as BookingType,
        persistedSeatCount,
      ),
    });
    await this.notificationsService?.notifyTripRequestCreated({
      tripRequestId: dto.id,
      customerId: dto.customerId,
      quotedPrice: dto.quotedPrice,
      currency: dto.currency,
    });
    return dto;
  }

  async listCustomerTripRequests(
    user: AuthenticatedUser,
    query: ListCustomerTripRequestsQuery,
  ): Promise<PaginatedCustomerTripRequestsResponse> {
    const companySettings = await this.settingsService.getCompanySettings();
    const where: Prisma.TripRequestWhereInput = {
      customerId: user.id,
      ...(query.status ? { status: query.status as TripRequestStatus } : {}),
      ...(query.bookingType ? { bookingType: query.bookingType as BookingType } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.tripRequest.findMany({
        where,
        select: SAFE_CUSTOMER_TRIP_REQUEST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.tripRequest.count({ where }),
    ]);

    return {
      items: (rows as unknown as TripRequestRowForDto[]).map((row) =>
        toCustomerTripRequestDto(row, companySettings.currency),
      ),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getCustomerTripRequestById(
    user: AuthenticatedUser,
    requestId: string,
    actor: TripRequestsActorContext,
  ): Promise<CustomerTripRequestDto> {
    const row = (await this.prisma.tripRequest.findUnique({
      where: { id: requestId },
      select: SAFE_CUSTOMER_TRIP_REQUEST_SELECT,
    })) as unknown as TripRequestRowForDto | null;

    if (!row) {
      throw new NotFoundException({
        errorCode: 'TRIP_REQUEST_NOT_FOUND',
        message: 'طلب الرحلة غير موجود',
      });
    }

    await this.ownershipService.assertCustomerOwns(user, row.customerId, {
      entityType: 'TripRequest',
      entityId: requestId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      traceId: actor.traceId,
    });

    const companySettings = await this.settingsService.getCompanySettings();
    return toCustomerTripRequestDto(row, companySettings.currency);
  }

  async cancelCustomerTripRequest(
    user: AuthenticatedUser,
    requestId: string,
    input: CancelTripRequestBodyInput,
    actor: TripRequestsActorContext,
  ): Promise<CustomerTripRequestDto> {
    const preCheck = await this.prisma.tripRequest.findUnique({
      where: { id: requestId },
      select: { id: true, customerId: true },
    });
    if (!preCheck) {
      throw new NotFoundException({
        errorCode: 'TRIP_REQUEST_NOT_FOUND',
        message: 'طلب الرحلة غير موجود',
      });
    }

    await this.ownershipService.assertCustomerOwns(user, preCheck.customerId, {
      entityType: 'TripRequest',
      entityId: requestId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      traceId: actor.traceId,
    });

    const companySettings = await this.settingsService.getCompanySettings();
    const nowUtc = new Date();
    const reason = input.reason?.trim() || 'إلغاء الطلب بواسطة العميل';

    const { dto, event } = await this.prisma.$transaction(async (tx) => {
      await lockRowForUpdate(tx, 'trip_requests', requestId);

      const existing = (await tx.tripRequest.findUnique({
        where: { id: requestId },
        select: SAFE_CUSTOMER_TRIP_REQUEST_SELECT,
      })) as unknown as TripRequestRowForDto | null;

      if (!existing) {
        throw new NotFoundException({
          errorCode: 'TRIP_REQUEST_NOT_FOUND',
          message: 'طلب الرحلة غير موجود',
        });
      }

      try {
        assertTripRequestTransition(existing.status, SharedTripRequestStatus.CANCELLED);
      } catch (err) {
        if (err instanceof InvalidStateTransitionError) {
          throw new ConflictException({
            errorCode: 'INVALID_STATE_TRANSITION',
            message: `لا يمكن إلغاء طلب الرحلة في حالته الحالية (${existing.status})`,
          });
        }
        throw err;
      }

      if (existing.expiresAt.getTime() <= nowUtc.getTime()) {
        throw new ConflictException({
          errorCode: 'TRIP_REQUEST_EXPIRED',
          message: 'انتهت صلاحية طلب الرحلة بالفعل',
        });
      }

      const updatedResult = await tx.tripRequest.updateMany({
        where: {
          id: requestId,
          status: SharedTripRequestStatus.OPEN,
          version: existing.version,
          expiresAt: { gt: nowUtc },
        },
        data: {
          status: SharedTripRequestStatus.CANCELLED,
          version: { increment: 1 },
        },
      });

      if (updatedResult.count !== 1) {
        throw new ConflictException({
          errorCode: 'TRIP_REQUEST_ALREADY_CLAIMED',
          message: 'تعذر إلغاء طلب الرحلة بسبب تغير حالته للتو',
        });
      }

      const updatedRow = (await tx.tripRequest.findUnique({
        where: { id: requestId },
        select: SAFE_CUSTOMER_TRIP_REQUEST_SELECT,
      })) as unknown as TripRequestRowForDto | null;

      if (!updatedRow) {
        throw new Error('Failed to reload cancelled trip request');
      }

      const resultDto = toCustomerTripRequestDto(updatedRow, companySettings.currency);

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? user.id,
          actorRole: actor.actorRole ?? user.primaryRole,
          action: 'TRIP_REQUEST_CANCELLED',
          entityType: 'TripRequest',
          entityId: requestId,
          beforeState: { status: existing.status, version: existing.version },
          afterState: {
            status: SharedTripRequestStatus.CANCELLED,
            version: resultDto.version,
            reason: reason.slice(0, 500),
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return {
        dto: resultDto,
        event: {
          tripRequestId: resultDto.id,
          customerId: resultDto.customerId,
          previousStatus: existing.status,
          status: SharedTripRequestStatus.CANCELLED,
          tripId: null,
          updatedAt: resultDto.updatedAt,
        } satisfies TripRequestUpdatedPayload,
      };
    });

    this.realtimePublisher?.publishTripRequestUpdated(event);
    await this.notificationsService?.notifyTripRequestCancelled({
      tripRequestId: dto.id,
      customerId: dto.customerId,
    });
    return dto;
  }

  async listDriverOpenTripRequests(
    user: AuthenticatedUser,
    query: ListDriverOpenTripRequestsQuery,
    actor: TripRequestsActorContext,
  ): Promise<DriverOpenTripRequestsResponse> {
    const driverId = this.requireDriverId(user);
    const driver = await this.loadDriverWithActiveVehicle(this.prisma, driverId);

    if (isDriverAccountBlocked(driver)) {
      await this.recordDriverBlockedAudit(user, driverId, 'GET /driver/trip-requests/open', driver, actor);
      throw new ForbiddenException({
        errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
        message: 'حساب السائق موقوف أو مؤرشف ولا يمكنه عرض طلبات الرحلات',
      });
    }

    const emptyBase = {
      items: [] as DriverOpenTripRequestItemDto[],
      total: 0,
      page: query.page,
      limit: query.limit,
      totalPages: 1,
    };

    if (driver!.status !== 'ACTIVE') {
      return {
        eligible: false,
        ineligibilityReason: 'DRIVER_OFF_DUTY',
        ...emptyBase,
      };
    }

    if (!driver!.isAvailableForFlexible) {
      return {
        eligible: false,
        ineligibilityReason: 'DRIVER_NOT_AVAILABLE_FOR_FLEXIBLE',
        ...emptyBase,
      };
    }

    const activeVehicle = driver!.vehicleAssignments?.[0]?.vehicle ?? null;
    if (!activeVehicle || activeVehicle.status !== 'ACTIVE' || activeVehicle.archivedAt !== null) {
      return {
        eligible: false,
        ineligibilityReason: 'VEHICLE_NOT_ACTIVE_OR_UNASSIGNED',
        ...emptyBase,
      };
    }

    const nowUtc = new Date();
    const companySettings = await this.settingsService.getCompanySettings();
    const where: Prisma.TripRequestWhereInput = {
      status: SharedTripRequestStatus.OPEN,
      expiresAt: { gt: nowUtc },
      OR: [
        { bookingType: SharedBookingType.FULL_VEHICLE },
        {
          bookingType: SharedBookingType.SEAT,
          seatCount: { lte: activeVehicle.seatCapacity },
        },
      ],
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.tripRequest.findMany({
        where,
        select: SAFE_DRIVER_OPEN_TRIP_REQUEST_SELECT,
        orderBy: [{ requestedPickupAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.tripRequest.count({ where }),
    ]);

    const hasVehicleCoords =
      activeVehicle.lastLatitude !== null && activeVehicle.lastLongitude !== null;

    const items: DriverOpenTripRequestItemDto[] = (
      rows as unknown as TripRequestRowForDto[]
    ).map((row) => {
      const distanceMeters = hasVehicleCoords
        ? haversineDistanceMeters(
            {
              latitude: activeVehicle.lastLatitude!,
              longitude: activeVehicle.lastLongitude!,
            },
            {
              latitude: row.pickupLat,
              longitude: row.pickupLng,
            },
          )
        : null;

      return {
        id: row.id,
        bookingType: row.bookingType,
        seatCount: row.seatCount,
        status: row.status,
        pickupAddress: row.pickupAddress,
        pickupLat: row.pickupLat,
        pickupLng: row.pickupLng,
        destinationAddress: row.destinationAddress,
        destinationLat: row.destinationLat,
        destinationLng: row.destinationLng,
        requestedPickupAt: row.requestedPickupAt.toISOString(),
        preferredPaymentMethod: row.preferredPaymentMethod,
        quotedPrice: serializeDecimalMoney(row.quotedPrice),
        currency: companySettings.currency,
        notes: row.notes ?? null,
        expiresAt: row.expiresAt.toISOString(),
        version: row.version,
        createdAt: row.createdAt.toISOString(),
        customerName: row.customer?.fullName ?? null,
        distanceToPickupKm:
          distanceMeters !== null ? (distanceMeters / 1_000).toFixed(2) : null,
      };
    });

    return {
      eligible: true,
      ineligibilityReason: null,
      items,
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async acceptDriverTripRequest(
    user: AuthenticatedUser,
    requestId: string,
    actor: TripRequestsActorContext,
  ): Promise<DriverAcceptTripRequestOutcome> {
    const driverId = this.requireDriverId(user);
    const preDriver = await this.loadDriverWithActiveVehicle(this.prisma, driverId);

    if (isDriverAccountBlocked(preDriver)) {
      await this.recordDriverBlockedAudit(user, driverId, requestId, preDriver, actor);
      throw new ForbiddenException({
        errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
        message: 'حساب السائق موقوف أو مؤرشف ولا يمكنه قبول طلبات الرحلات',
      });
    }

    const companySettings = await this.settingsService.getCompanySettings();
    let preVehicleId = preDriver!.vehicleAssignments?.[0]?.vehicleId ?? null;
    const maxLockAttempts = 3;

    for (let attempt = 0; attempt < maxLockAttempts; attempt += 1) {
      const nowUtc = new Date();
      const txResult = await this.prisma.$transaction(async (tx) => {
        // Strict global lock order: vehicles -> drivers -> trip_requests
        if (preVehicleId) {
          await lockRowForUpdate(tx, 'vehicles', preVehicleId);
        }
        await lockRowForUpdate(tx, 'drivers', driverId);
        await lockRowForUpdate(tx, 'trip_requests', requestId);

        const driver = await this.loadDriverWithActiveVehicle(tx, driverId);
        if (isDriverAccountBlocked(driver)) {
          return { kind: 'forbidden' as const, driver };
        }

        const activeAssignment = driver!.vehicleAssignments?.[0] ?? null;
        const actualVehicleId = activeAssignment?.vehicleId ?? null;
        if (actualVehicleId !== preVehicleId) {
          return { kind: 'retry' as const, nextVehicleId: actualVehicleId };
        }

        if (driver!.status !== 'ACTIVE') {
          throw new ConflictException({
            errorCode: 'DRIVER_NOT_ACTIVE',
            message: 'يجب أن يكون السائق نشطاً لقبول طلبات الرحلات',
          });
        }

        if (!driver!.isAvailableForFlexible) {
          throw new ConflictException({
            errorCode: 'DRIVER_NOT_AVAILABLE_FOR_FLEXIBLE',
            message: 'السائق غير متاح لاستقبال الرحلات المرنة حالياً',
          });
        }

        const vehicle = activeAssignment?.vehicle ?? null;
        if (!vehicle) {
          throw new ConflictException({
            errorCode: 'DRIVER_NO_ACTIVE_VEHICLE',
            message: 'لا توجد مركبة نشطة معينة لك حالياً',
          });
        }

        if (vehicle.status !== 'ACTIVE' || vehicle.archivedAt !== null) {
          throw new ConflictException({
            errorCode: 'VEHICLE_NOT_ACTIVE',
            message: 'المركبة المعينة لك ليست في حالة نشطة',
          });
        }

        const claimOutcome = await this.executeClaimInTx(tx, {
          requestId,
          driver: driver!,
          vehicle,
          isAdmin: false,
          actorUserId: user.id,
          actorRole: user.primaryRole,
          currency: companySettings.currency,
          nowUtc,
          actor,
        });

        return {
          kind: 'claimed' as const,
          outcome: {
            tripRequest: toDriverTripRequestDto(claimOutcome.tripRequestRow, companySettings.currency),
            trip: toDriverTripDto(claimOutcome.driverTripRow!),
            booking: claimOutcome.bookingDto,
          } satisfies DriverAcceptTripRequestOutcome,
          events: claimOutcome.events,
        };
      });

      if (txResult.kind === 'forbidden') {
        await this.recordDriverBlockedAudit(user, driverId, requestId, txResult.driver, actor);
        throw new ForbiddenException({
          errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
          message: 'حساب السائق موقوف أو مؤرشف ولا يمكنه قبول طلبات الرحلات',
        });
      }

      if (txResult.kind === 'retry') {
        preVehicleId = txResult.nextVehicleId;
        continue;
      }

      await this.emitPostCommitClaimEvents(txResult.events);
      return txResult.outcome;
    }

    throw new ConflictException({
      errorCode: 'DRIVER_VEHICLE_CONCURRENT_CHANGE',
      message: 'تعذر تأكيد تعيين المركبة بسبب تعديل متزامن، يرجى المحاولة مجدداً',
    });
  }

  async rejectDriverTripRequest(
    user: AuthenticatedUser,
    requestId: string,
    input: DriverRejectTripRequestBodyInput,
    actor: TripRequestsActorContext,
  ): Promise<{ id: string; status: TripRequestStatus; declined: true }> {
    const driverId = this.requireDriverId(user);
    const driver = await this.loadDriverWithActiveVehicle(this.prisma, driverId);

    if (isDriverAccountBlocked(driver)) {
      await this.recordDriverBlockedAudit(user, driverId, requestId, driver, actor);
      throw new ForbiddenException({
        errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
        message: 'حساب السائق موقوف أو مؤرشف ولا يمكنه رفض طلبات الرحلات',
      });
    }

    const existing = await this.prisma.tripRequest.findUnique({
      where: { id: requestId },
      select: { id: true, status: true, expiresAt: true },
    });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'TRIP_REQUEST_NOT_FOUND',
        message: 'طلب الرحلة غير موجود',
      });
    }

    const nowUtc = new Date();
    if (existing.status !== SharedTripRequestStatus.OPEN) {
      throw new ConflictException({
        errorCode: 'TRIP_REQUEST_NOT_OPEN',
        message: `طلب الرحلة لم يعد متاحاً (${existing.status})`,
      });
    }

    if (existing.expiresAt.getTime() <= nowUtc.getTime()) {
      throw new ConflictException({
        errorCode: 'TRIP_REQUEST_EXPIRED',
        message: 'انتهت صلاحية طلب الرحلة',
      });
    }

    await this.auditService.record({
      actorUserId: actor.userId ?? user.id,
      actorRole: actor.actorRole ?? user.primaryRole,
      action: 'TRIP_REQUEST_DRIVER_DECLINED',
      entityType: 'TripRequest',
      entityId: existing.id,
      afterState: {
        driverId,
        reason: input.reason?.trim() ?? null,
        requestStatusRemains: SharedTripRequestStatus.OPEN,
      },
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      traceId: actor.traceId ?? null,
    });

    return {
      id: existing.id,
      status: existing.status,
      declined: true,
    };
  }

  async listAdminTripRequests(
    query: ListAdminTripRequestsQuery,
  ): Promise<PaginatedAdminTripRequestsResponse> {
    const companySettings = await this.settingsService.getCompanySettings();
    const dateRange = resolveTripDateFilterRange(query.from, query.to);
    const where: Prisma.TripRequestWhereInput = {
      ...(query.status ? { status: query.status as TripRequestStatus } : {}),
      ...(query.bookingType ? { bookingType: query.bookingType as BookingType } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.acceptedByDriverId ? { acceptedByDriverId: query.acceptedByDriverId } : {}),
      ...(dateRange ? { createdAt: dateRange } : {}),
      ...(query.search
        ? {
            OR: [
              { pickupAddress: { contains: query.search, mode: 'insensitive' } },
              { destinationAddress: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.tripRequest.findMany({
        where,
        select: SAFE_ADMIN_TRIP_REQUEST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.tripRequest.count({ where }),
    ]);

    return {
      items: (rows as unknown as TripRequestRowForDto[]).map((row) =>
        toAdminTripRequestDto(row, companySettings.currency),
      ),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getAdminTripRequestById(requestId: string): Promise<AdminTripRequestDto> {
    const row = (await this.prisma.tripRequest.findUnique({
      where: { id: requestId },
      select: SAFE_ADMIN_TRIP_REQUEST_SELECT,
    })) as unknown as TripRequestRowForDto | null;

    if (!row) {
      throw new NotFoundException({
        errorCode: 'TRIP_REQUEST_NOT_FOUND',
        message: 'طلب الرحلة غير موجود',
      });
    }

    const companySettings = await this.settingsService.getCompanySettings();
    return toAdminTripRequestDto(row, companySettings.currency);
  }

  async adminAssignTripRequest(
    user: AuthenticatedUser,
    requestId: string,
    input: AdminAssignTripRequestBodyInput,
    actor: TripRequestsActorContext,
  ): Promise<AdminAssignTripRequestOutcome> {
    const companySettings = await this.settingsService.getCompanySettings();
    const nowUtc = new Date();

    const { outcome, events } = await this.prisma.$transaction(async (tx) => {
      // Strict global lock order: vehicles -> drivers -> trip_requests
      await lockRowForUpdate(tx, 'vehicles', input.vehicleId);
      await lockRowForUpdate(tx, 'drivers', input.driverId);
      await lockRowForUpdate(tx, 'trip_requests', requestId);

      const vehicle = (await tx.vehicle.findUnique({
        where: { id: input.vehicleId },
        select: { id: true, status: true, seatCapacity: true, archivedAt: true },
      })) as LoadedVehicleForRequest | null;

      if (!vehicle) {
        throw new NotFoundException({
          errorCode: 'VEHICLE_NOT_FOUND',
          message: 'المركبة غير موجودة',
        });
      }

      if (vehicle.status !== 'ACTIVE' || vehicle.archivedAt !== null) {
        throw new ConflictException({
          errorCode: 'VEHICLE_INELIGIBLE',
          message: 'المركبة المختارة غير نشطة أو مؤرشفة',
        });
      }

      const driver = (await tx.driver.findUnique({
        where: { id: input.driverId },
        select: {
          id: true,
          status: true,
          archivedAt: true,
          isAvailableForFlexible: true,
          user: { select: { status: true } },
        },
      })) as LoadedDriverForRequest | null;

      if (!driver) {
        throw new NotFoundException({
          errorCode: 'DRIVER_NOT_FOUND',
          message: 'السائق غير موجود',
        });
      }

      if (
        driver.status !== 'ACTIVE' ||
        driver.archivedAt !== null ||
        driver.user?.status !== 'ACTIVE' ||
        !driver.isAvailableForFlexible
      ) {
        throw new ConflictException({
          errorCode: 'DRIVER_INELIGIBLE',
          message: 'السائق المختار غير نشط أو غير متاح للرحلات المرنة',
        });
      }

      const claimOutcome = await this.executeClaimInTx(tx, {
        requestId,
        driver,
        vehicle,
        isAdmin: true,
        actorUserId: user.id,
        actorRole: user.primaryRole,
        currency: companySettings.currency,
        nowUtc,
        actor,
      });

      return {
        outcome: {
          tripRequest: toAdminTripRequestDto(claimOutcome.tripRequestRow, companySettings.currency),
          trip: toAdminTripDto(claimOutcome.adminTripRow!),
          booking: claimOutcome.bookingDto,
        } satisfies AdminAssignTripRequestOutcome,
        events: claimOutcome.events,
      };
    });

    await this.emitPostCommitClaimEvents(events);
    return outcome;
  }

  async adminRejectTripRequest(
    user: AuthenticatedUser,
    requestId: string,
    input: AdminRejectTripRequestBodyInput,
    actor: TripRequestsActorContext,
  ): Promise<AdminTripRequestDto> {
    const companySettings = await this.settingsService.getCompanySettings();
    const nowUtc = new Date();
    const trimmedReason = input.reason.trim().slice(0, 500);

    const { dto, event } = await this.prisma.$transaction(async (tx) => {
      await lockRowForUpdate(tx, 'trip_requests', requestId);

      const existing = (await tx.tripRequest.findUnique({
        where: { id: requestId },
        select: SAFE_ADMIN_TRIP_REQUEST_SELECT,
      })) as unknown as TripRequestRowForDto | null;

      if (!existing) {
        throw new NotFoundException({
          errorCode: 'TRIP_REQUEST_NOT_FOUND',
          message: 'طلب الرحلة غير موجود',
        });
      }

      try {
        assertTripRequestTransition(existing.status, SharedTripRequestStatus.REJECTED);
      } catch (err) {
        if (err instanceof InvalidStateTransitionError) {
          throw new ConflictException({
            errorCode: 'INVALID_STATE_TRANSITION',
            message: `لا يمكن رفض طلب الرحلة في حالته الحالية (${existing.status})`,
          });
        }
        throw err;
      }

      if (existing.expiresAt.getTime() <= nowUtc.getTime()) {
        throw new ConflictException({
          errorCode: 'TRIP_REQUEST_EXPIRED',
          message: 'انتهت صلاحية طلب الرحلة بالفعل',
        });
      }

      const updatedResult = await tx.tripRequest.updateMany({
        where: {
          id: requestId,
          status: SharedTripRequestStatus.OPEN,
          version: existing.version,
          expiresAt: { gt: nowUtc },
        },
        data: {
          status: SharedTripRequestStatus.REJECTED,
          reviewedByUserId: user.id,
          rejectionReason: trimmedReason,
          version: { increment: 1 },
        },
      });

      if (updatedResult.count !== 1) {
        throw new ConflictException({
          errorCode: 'TRIP_REQUEST_ALREADY_CLAIMED',
          message: 'تعذر رفض طلب الرحلة بسبب تغير حالته للتو',
        });
      }

      const updatedRow = (await tx.tripRequest.findUnique({
        where: { id: requestId },
        select: SAFE_ADMIN_TRIP_REQUEST_SELECT,
      })) as unknown as TripRequestRowForDto | null;

      if (!updatedRow) {
        throw new Error('Failed to reload rejected trip request');
      }

      const resultDto = toAdminTripRequestDto(updatedRow, companySettings.currency);

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? user.id,
          actorRole: actor.actorRole ?? user.primaryRole,
          action: 'TRIP_REQUEST_REJECTED',
          entityType: 'TripRequest',
          entityId: requestId,
          beforeState: { status: existing.status, version: existing.version },
          afterState: {
            status: SharedTripRequestStatus.REJECTED,
            version: resultDto.version,
            rejectionReason: trimmedReason,
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return {
        dto: resultDto,
        event: {
          tripRequestId: resultDto.id,
          customerId: resultDto.customerId,
          previousStatus: existing.status,
          status: SharedTripRequestStatus.REJECTED,
          tripId: null,
          updatedAt: resultDto.updatedAt,
        } satisfies TripRequestUpdatedPayload,
      };
    });

    this.realtimePublisher?.publishTripRequestUpdated(event);
    await this.notificationsService?.notifyTripRequestRejected({
      tripRequestId: dto.id,
      customerId: dto.customerId,
      reason: trimmedReason,
    });
    return dto;
  }

  private async executeClaimInTx(
    tx: Prisma.TransactionClient,
    params: {
      requestId: string;
      driver: LoadedDriverForRequest;
      vehicle: LoadedVehicleForRequest;
      isAdmin: boolean;
      actorUserId: string;
      actorRole: UserRole;
      currency: string;
      nowUtc: Date;
      actor: TripRequestsActorContext;
    },
  ): Promise<{
    tripRequestRow: TripRequestRowForDto;
    driverTripRow: TripRowForDto | null;
    adminTripRow: TripRowForDto | null;
    bookingDto: TripRequestBookingSummaryDto;
    events: ClaimRealtimeEvents;
  }> {
    const { requestId, driver, vehicle, isAdmin, actorUserId, actorRole, currency, nowUtc, actor } =
      params;

    const tripRequest = await tx.tripRequest.findUnique({
      where: { id: requestId },
    });
    if (!tripRequest) {
      throw new NotFoundException({
        errorCode: 'TRIP_REQUEST_NOT_FOUND',
        message: 'طلب الرحلة غير موجود',
      });
    }

    const requiredSeats =
      tripRequest.bookingType === SharedBookingType.FULL_VEHICLE ? 1 : tripRequest.seatCount;
    if (vehicle.seatCapacity < requiredSeats) {
      throw new ConflictException({
        errorCode: 'INSUFFICIENT_VEHICLE_CAPACITY',
        message: 'سعة المركبة أقل من عدد المقاعد المطلوبة في الطلب',
      });
    }

    if (tripRequest.status !== SharedTripRequestStatus.OPEN) {
      if (tripRequest.status === SharedTripRequestStatus.EXPIRED) {
        throw new ConflictException({
          errorCode: 'TRIP_REQUEST_EXPIRED',
          message: 'انتهت صلاحية طلب الرحلة',
        });
      }
      if (tripRequest.status === SharedTripRequestStatus.ACCEPTED) {
        throw new ConflictException({
          errorCode: 'TRIP_REQUEST_ALREADY_CLAIMED',
          message: 'تم قبول طلب الرحلة بالفعل بواسطة سائق آخر',
        });
      }
      try {
        assertTripRequestTransition(tripRequest.status, SharedTripRequestStatus.ACCEPTED);
      } catch (err) {
        if (err instanceof InvalidStateTransitionError) {
          throw new ConflictException({
            errorCode: 'INVALID_STATE_TRANSITION',
            message: `لا يمكن قبول طلب الرحلة في حالته الحالية (${tripRequest.status})`,
          });
        }
        throw err;
      }
    }

    if (tripRequest.expiresAt.getTime() <= nowUtc.getTime()) {
      throw new ConflictException({
        errorCode: 'TRIP_REQUEST_EXPIRED',
        message: 'انتهت صلاحية طلب الرحلة',
      });
    }

    // Verify vehicle and driver have zero overlapping reservations or active trips in [pickup - 30m, pickup + 2h]
    const windowStart = new Date(tripRequest.requestedPickupAt.getTime() - 30 * 60_000);
    const windowEnd = new Date(tripRequest.requestedPickupAt.getTime() + 2 * 3_600_000);

    const overlappingBv = await tx.bookingVehicle.findFirst({
      where: {
        vehicleId: vehicle.id,
        isActive: true,
        reservedFrom: { lt: windowEnd },
        reservedTo: { gt: windowStart },
      },
      select: { id: true },
    });
    if (overlappingBv) {
      throw new ConflictException({
        errorCode: 'VEHICLE_SCHEDULE_CONFLICT',
        message: 'المركبة محجوزة في الفترة الزمنية المطلوبة',
      });
    }

    const activeTrips = await tx.trip.findMany({
      where: {
        status: { in: ACTIVE_TRIP_CONFLICT_STATUSES },
        OR: [{ vehicleId: vehicle.id }, { driverId: driver.id }],
        scheduledDepartureAt: { lt: windowEnd },
      },
      select: {
        id: true,
        scheduledDepartureAt: true,
        scheduledArrivalAt: true,
      },
    });

    const hasTripConflict = activeTrips.some((t) => {
      const tEnd =
        t.scheduledArrivalAt &&
        t.scheduledArrivalAt.getTime() > t.scheduledDepartureAt.getTime()
          ? t.scheduledArrivalAt
          : new Date(t.scheduledDepartureAt.getTime() + 2 * 3_600_000);
      return (
        t.scheduledDepartureAt.getTime() < windowEnd.getTime() &&
        tEnd.getTime() > windowStart.getTime()
      );
    });
    if (hasTripConflict) {
      throw new ConflictException({
        errorCode: 'VEHICLE_OR_DRIVER_BUSY',
        message: 'السائق أو المركبة مرتبط برحلة أخرى في نفس الفترة الزمنية',
      });
    }

    const fallbackLeg = estimateFallbackRoadLeg(
      { latitude: tripRequest.pickupLat, longitude: tripRequest.pickupLng },
      { latitude: tripRequest.destinationLat, longitude: tripRequest.destinationLng },
    );
    const scheduledArrivalAt = new Date(
      tripRequest.requestedPickupAt.getTime() + Math.max(30, fallbackLeg.etaMinutes) * 60_000,
    );

    const quotedPiasters = parseDecimalToPiasters(serializeDecimalMoney(tripRequest.quotedPrice));
    const pricingBreakdown = buildClaimPricingBreakdown({
      bookingType: tripRequest.bookingType,
      requestSeatCount: tripRequest.seatCount,
      vehicleSeatCapacity: vehicle.seatCapacity,
      quotedPiasters,
    });

    const createdTripId = await this.tripsSql.insertTrip(tx, {
      tripKind: SharedTripKind.FLEXIBLE_TRIP,
      status: SharedTripStatus.DRIVER_ASSIGNED,
      routeId: null,
      vehicleId: vehicle.id,
      driverId: driver.id,
      originNameAr: tripRequest.pickupAddress.slice(0, 160),
      originLat: tripRequest.pickupLat,
      originLng: tripRequest.pickupLng,
      destinationNameAr: tripRequest.destinationAddress.slice(0, 160),
      destinationLat: tripRequest.destinationLat,
      destinationLng: tripRequest.destinationLng,
      scheduledDepartureAt: tripRequest.requestedPickupAt,
      scheduledArrivalAt,
      totalSeatCapacity: vehicle.seatCapacity,
      bookedSeatsCount: pricingBreakdown.bookedSeatsCount,
      seatPrice: pricingBreakdown.seatPrice,
      fullVehiclePrice: pricingBreakdown.fullVehiclePrice,
      allowSeatBooking: tripRequest.bookingType === SharedBookingType.SEAT,
      allowFullVehicleBooking: tripRequest.bookingType === SharedBookingType.FULL_VEHICLE,
    });

    try {
      const claimResult = await tx.tripRequest.updateMany({
        where: {
          id: tripRequest.id,
          status: SharedTripRequestStatus.OPEN,
          version: tripRequest.version,
          expiresAt: { gt: nowUtc },
        },
        data: {
          status: SharedTripRequestStatus.ACCEPTED,
          acceptedByDriverId: driver.id,
          reviewedByUserId: isAdmin ? actorUserId : null,
          acceptedAt: nowUtc,
          tripId: createdTripId,
          version: { increment: 1 },
        },
      });

      if (claimResult.count !== 1) {
        const isExpiredNow = tripRequest.expiresAt.getTime() <= nowUtc.getTime();
        throw new ConflictException({
          errorCode: isExpiredNow ? 'TRIP_REQUEST_EXPIRED' : 'TRIP_REQUEST_ALREADY_CLAIMED',
          message: isExpiredNow
            ? 'انتهت صلاحية طلب الرحلة'
            : 'تم قبول طلب الرحلة بالفعل بواسطة سائق آخر',
        });
      }
    } catch (err) {
      if (isBookingConcurrencyConstraintError(err)) {
        throw new ConflictException({
          errorCode: 'TRIP_REQUEST_ALREADY_CLAIMED',
          message: 'تم قبول طلب الرحلة بالفعل في عملية متزامنة',
        });
      }
      throw err;
    }

    const isCash = tripRequest.preferredPaymentMethod === SharedPaymentMethod.CASH;
    let initialBookingStatus: BookingStatus;
    let confirmedAt: Date | null = null;
    let holdExpiresAt: Date | null = null;

    if (isCash) {
      assertBookingTransition(SharedBookingStatus.AWAITING_APPROVAL, SharedBookingStatus.CONFIRMED);
      initialBookingStatus = SharedBookingStatus.CONFIRMED;
      confirmedAt = nowUtc;
    } else {
      assertBookingTransition(SharedBookingStatus.AWAITING_APPROVAL, SharedBookingStatus.PENDING);
      const holdTtlMinutes = await this.pricingService.resolveHoldTtlMinutes(tx);
      initialBookingStatus = SharedBookingStatus.PENDING;
      holdExpiresAt = new Date(nowUtc.getTime() + holdTtlMinutes * 60_000);
    }

    let createdBookingRow: TripRequestBookingSummaryRow;
    try {
      createdBookingRow = (await tx.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          customerId: tripRequest.customerId,
          tripId: createdTripId,
          tripRequestId: tripRequest.id,
          bookingType: tripRequest.bookingType,
          status: initialBookingStatus,
          paymentMethod: tripRequest.preferredPaymentMethod,
          paymentStatus: SharedPaymentStatus.UNPAID,
          seatCount: pricingBreakdown.bookedSeatsCount,
          unitPrice: new Prisma.Decimal(pricingBreakdown.bookingUnitPrice),
          totalAmount: new Prisma.Decimal(pricingBreakdown.bookingTotalAmount),
          currency,
          pickupAddress: tripRequest.pickupAddress,
          dropoffAddress: tripRequest.destinationAddress,
          notes: tripRequest.notes,
          holdExpiresAt,
          confirmedAt,
        },
        select: SAFE_TRIP_REQUEST_BOOKING_SUMMARY_SELECT,
      })) as unknown as TripRequestBookingSummaryRow;

      if (tripRequest.bookingType === SharedBookingType.FULL_VEHICLE) {
        await tx.bookingVehicle.create({
          data: {
            bookingId: createdBookingRow.id,
            tripId: createdTripId,
            vehicleId: vehicle.id,
            reservedFrom: tripRequest.requestedPickupAt,
            reservedTo: scheduledArrivalAt,
            isActive: true,
          },
        });
      } else {
        const seatNumbers = Array.from(
          { length: pricingBreakdown.bookedSeatsCount },
          (_, idx) => idx + 1,
        );
        await tx.bookingSeat.createMany({
          data: seatNumbers.map((seatNumber) => ({
            bookingId: createdBookingRow.id,
            tripId: createdTripId,
            seatNumber,
            isActive: true,
          })),
        });
      }
    } catch (err) {
      if (isBookingConcurrencyConstraintError(err)) {
        throw new ConflictException({
          errorCode: 'VEHICLE_OR_SEAT_CONFLICT',
          message: 'تعارض متزامن في حجز المركبة أو المقاعد، يرجى المحاولة مجدداً',
        });
      }
      throw err;
    }

    const historyEntries: Prisma.BookingStatusHistoryCreateManyInput[] = [
      {
        bookingId: createdBookingRow.id,
        fromStatus: null,
        toStatus: SharedBookingStatus.AWAITING_APPROVAL,
        changedByUserId: tripRequest.customerId,
        actorRole: 'CUSTOMER',
        reason: 'إنشاء طلب رحلة مرنة بانتظار قبول السائق',
        createdAt: tripRequest.createdAt,
      },
      {
        bookingId: createdBookingRow.id,
        fromStatus: SharedBookingStatus.AWAITING_APPROVAL,
        toStatus: initialBookingStatus,
        changedByUserId: actorUserId,
        actorRole,
        reason: isCash
          ? 'تأكيد تلقائي بعد قبول الطلب المرن (الدفع نقداً)'
          : 'حجز مؤقت بعد قبول الطلب المرن بانتظار إتمام الدفع الإلكتروني',
        createdAt: nowUtc,
      },
    ];
    await tx.bookingStatusHistory.createMany({ data: historyEntries });

    await this.auditService.record(
      {
        actorUserId: actor.userId ?? actorUserId,
        actorRole: actor.actorRole ?? actorRole,
        action: isAdmin ? 'TRIP_REQUEST_ADMIN_ASSIGNED' : 'TRIP_REQUEST_ACCEPTED',
        entityType: 'TripRequest',
        entityId: tripRequest.id,
        beforeState: { status: tripRequest.status, version: tripRequest.version },
        afterState: {
          status: SharedTripRequestStatus.ACCEPTED,
          acceptedByDriverId: driver.id,
          vehicleId: vehicle.id,
          tripId: createdTripId,
          bookingId: createdBookingRow.id,
          bookingStatus: initialBookingStatus,
          reviewedByUserId: isAdmin ? actorUserId : null,
        },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      },
      tx,
    );

    await this.auditService.record(
      {
        actorUserId: actor.userId ?? actorUserId,
        actorRole: actor.actorRole ?? actorRole,
        action: 'BOOKING_CREATED',
        entityType: 'Booking',
        entityId: createdBookingRow.id,
        afterState: {
          bookingCode: createdBookingRow.bookingCode,
          tripId: createdTripId,
          tripRequestId: tripRequest.id,
          bookingType: tripRequest.bookingType,
          seatCount: pricingBreakdown.bookedSeatsCount,
          status: initialBookingStatus,
          paymentMethod: tripRequest.preferredPaymentMethod,
          paymentStatus: SharedPaymentStatus.UNPAID,
          unitPrice: pricingBreakdown.bookingUnitPrice,
          totalAmount: pricingBreakdown.bookingTotalAmount,
        },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      },
      tx,
    );

    const [tripRequestRow, driverTripRow, adminTripRow] = await Promise.all([
      tx.tripRequest.findUnique({
        where: { id: tripRequest.id },
        select: isAdmin ? SAFE_ADMIN_TRIP_REQUEST_SELECT : SAFE_CUSTOMER_TRIP_REQUEST_SELECT,
      }) as Promise<TripRequestRowForDto | null>,
      isAdmin
        ? Promise.resolve(null)
        : (tx.trip.findUnique({
            where: { id: createdTripId },
            select: DRIVER_TRIP_SELECT_FOR_REQUESTS,
          }) as Promise<TripRowForDto | null>),
      isAdmin
        ? (tx.trip.findUnique({
            where: { id: createdTripId },
            select: ADMIN_TRIP_SELECT_FOR_REQUESTS,
          }) as Promise<TripRowForDto | null>)
        : Promise.resolve(null),
    ]);

    if (!tripRequestRow) {
      throw new Error('Failed to reload claimed trip request');
    }

    const bookingDto = toTripRequestBookingSummaryDto(createdBookingRow)!;
    const nowIso = nowUtc.toISOString();

    return {
      tripRequestRow,
      driverTripRow,
      adminTripRow,
      bookingDto,
      events: {
        tripRequestEvent: {
          tripRequestId: tripRequest.id,
          customerId: tripRequest.customerId,
          previousStatus: SharedTripRequestStatus.OPEN,
          status: SharedTripRequestStatus.ACCEPTED,
          acceptedByDriverId: driver.id,
          tripId: createdTripId,
          updatedAt: nowIso,
        },
        tripEvent: {
          tripId: createdTripId,
          driverId: driver.id,
          status: SharedTripStatus.DRIVER_ASSIGNED,
          updatedAt: nowIso,
        },
        bookingEvent: {
          bookingId: createdBookingRow.id,
          bookingCode: createdBookingRow.bookingCode,
          customerId: tripRequest.customerId,
          tripId: createdTripId,
          driverId: driver.id,
          status: initialBookingStatus,
          paymentStatus: SharedPaymentStatus.UNPAID,
          updatedAt: nowIso,
        },
      },
    };
  }

  private async emitPostCommitClaimEvents(events: ClaimRealtimeEvents): Promise<void> {
    this.realtimePublisher?.publishTripRequestUpdated(events.tripRequestEvent);
    this.realtimePublisher?.publishTripStatusUpdated(events.tripEvent);
    this.realtimePublisher?.publishBookingUpdated(events.bookingEvent);
    await this.notificationsService?.notifyTripRequestClaimed({
      tripRequestId: events.tripRequestEvent.tripRequestId,
      customerId: events.tripRequestEvent.customerId,
      tripId: events.tripEvent.tripId,
      bookingId: events.bookingEvent.bookingId,
      bookingCode: events.bookingEvent.bookingCode,
    });
  }

  private requireDriverId(user: AuthenticatedUser): string {
    if (!user.driverId) {
      throw new NotFoundException({
        errorCode: 'DRIVER_PROFILE_NOT_FOUND',
        message: 'ملف السائق غير موجود لهذا الحساب',
      });
    }
    return user.driverId;
  }

  private async loadDriverWithActiveVehicle(
    client: PrismaService | Prisma.TransactionClient,
    driverId: string,
  ): Promise<LoadedDriverForRequest | null> {
    return (await client.driver.findUnique({
      where: { id: driverId },
      select: {
        id: true,
        status: true,
        archivedAt: true,
        isAvailableForFlexible: true,
        user: { select: { status: true } },
        vehicleAssignments: {
          where: { isCurrent: true },
          take: 1,
          select: {
            vehicleId: true,
            vehicle: {
              select: {
                id: true,
                status: true,
                seatCapacity: true,
                archivedAt: true,
                lastLatitude: true,
                lastLongitude: true,
              },
            },
          },
        },
      },
    })) as unknown as LoadedDriverForRequest | null;
  }

  private async recordDriverBlockedAudit(
    user: AuthenticatedUser,
    driverId: string,
    targetId: string,
    driver: LoadedDriverForRequest | null,
    actor: TripRequestsActorContext,
  ): Promise<void> {
    await this.auditService.record({
      actorUserId: actor.userId ?? user.id,
      actorRole: actor.actorRole ?? user.primaryRole,
      action: 'AUTH_FORBIDDEN',
      entityType: 'Driver',
      entityId: driverId,
      afterState: {
        reason: 'DRIVER_ACCOUNT_NOT_ACTIVE',
        driverStatus: driver?.status ?? null,
        driverArchivedAt: driver?.archivedAt ? driver.archivedAt.toISOString() : null,
        userStatus: driver?.user?.status ?? null,
        targetId,
      },
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      traceId: actor.traceId ?? null,
    });
  }

  private resolveGpsProviderMode(): GpsProviderMode {
    const fromConfig = this.configService?.get('gpsProvider', { infer: true });
    if (fromConfig === 'manual' || fromConfig === 'mock' || fromConfig === 'itrack') {
      return fromConfig;
    }
    const raw = process.env.GPS_PROVIDER?.trim().toLowerCase();
    if (raw === 'manual' || raw === 'mock' || raw === 'itrack') {
      return raw;
    }
    const nodeEnv =
      this.configService?.get('nodeEnv', { infer: true }) ??
      process.env.NODE_ENV ??
      'development';
    return nodeEnv === 'production' ? 'manual' : 'mock';
  }

  async findEligibleFlexibleDriverIds(
    bookingType: BookingType,
    seatCount: number,
  ): Promise<string[]> {
    const minCapacity = bookingType === SharedBookingType.FULL_VEHICLE ? 1 : Math.max(1, seatCount);
    const includeManualCandidates = this.resolveGpsProviderMode() === 'manual';
    return this.tripRequestsSql.findEligibleFlexibleDriverIds(this.prisma, {
      minCapacity,
      includeManualCandidates,
      limit: 200,
    });
  }

  private async resolveTripRequestTtlMinutes(): Promise<number> {
    const raw = await this.settingsService.getSetting<unknown>(
      TRIP_REQUEST_TTL_SETTING_KEY,
      DEFAULT_TRIP_REQUEST_TTL_MINUTES,
    );
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return Math.min(1_440, Math.max(1, Math.round(raw)));
    }
    if (
      typeof raw === 'object' &&
      raw !== null &&
      'minutes' in raw &&
      typeof (raw as { minutes: unknown }).minutes === 'number' &&
      Number.isFinite((raw as { minutes: number }).minutes) &&
      (raw as { minutes: number }).minutes > 0
    ) {
      return Math.min(1_440, Math.max(1, Math.round((raw as { minutes: number }).minutes)));
    }
    return DEFAULT_TRIP_REQUEST_TTL_MINUTES;
  }
}

export { formatPiastersToDecimal, parseDecimalToPiasters, type PaymentMethod };
