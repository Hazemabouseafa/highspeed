import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type BookingType, type PaymentStatus, type TripKind } from '@prisma/client';
import {
  BookingType as SharedBookingType,
  TripKind as SharedTripKind,
  type UserRole,
} from '@smart-fleet/shared/enums';
import { formatPiastersToDecimal, parseDecimalToPiasters } from '@smart-fleet/shared/utils';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { serializeDecimalMoney } from '../routes/routes.schemas';
import { SettingsService } from '../settings/settings.service';
import {
  toPricingRuleDto,
  type BookingQuoteResponseDto,
  type CancellationQuoteDto,
  type CreatePricingRuleInput,
  type ListPricingRulesQuery,
  type PaginatedPricingRulesResponse,
  type PricingRuleDto,
  type PricingRuleRowForDto,
  type QuoteBookingBodyInput,
  type UpdatePricingRuleInput,
} from './bookings.schemas';

export const CANCELLATION_POLICY_SETTING_KEY = 'booking.cancellation_policy';
export const HOLD_TTL_MINUTES_SETTING_KEY = 'booking.hold_ttl_minutes';

export const BOOKABLE_TRIP_STATUSES = new Set<string>([
  'SCHEDULED',
  'ACCEPTING_REQUESTS',
  'DRIVER_ASSIGNED',
  'READY',
]);

export function assertFixedTripBookable(
  trip: {
    tripKind: string;
    status: string;
    scheduledDepartureAt: Date;
    route: { isActive: boolean; archivedAt: Date | null } | null;
  },
  nowUtc: Date,
): void {
  if (trip.tripKind !== SharedTripKind.FIXED_ROUTE) {
    throw new ConflictException({
      errorCode: 'DIRECT_BOOKING_FIXED_ONLY',
      message: 'الحجز المباشر متاح لرحلات الخطوط الثابتة فقط؛ للرحلات المرنة استخدم طلب رحلة مرنة',
    });
  }

  if (!BOOKABLE_TRIP_STATUSES.has(trip.status)) {
    throw new ConflictException({
      errorCode: 'TRIP_NOT_BOOKABLE',
      message: 'الرحلة ليست في حالة تسمح باستقبال حجوزات جديدة',
    });
  }

  if (trip.scheduledDepartureAt.getTime() <= nowUtc.getTime()) {
    throw new ConflictException({
      errorCode: 'TRIP_ALREADY_DEPARTED',
      message: 'انتهى موعد المغادرة المحدد لهذه الرحلة',
    });
  }

  if (!trip.route || !trip.route.isActive || trip.route.archivedAt !== null) {
    throw new ConflictException({
      errorCode: 'ROUTE_INACTIVE',
      message: 'المسار المرتبط بهذه الرحلة غير نشط أو مؤرشف',
    });
  }
}

const DEFAULT_HOLD_TTL_MINUTES = 10;

export interface PricingActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

export interface CancellationPolicyConfig {
  freeCancellationHours: number;
  midTierMinHours: number;
  midTierPenaltyPercent: number;
  latePenaltyPercent: number;
}

export const DEFAULT_CANCELLATION_POLICY: Readonly<CancellationPolicyConfig> = {
  freeCancellationHours: 24,
  midTierMinHours: 2,
  midTierPenaltyPercent: 25,
  latePenaltyPercent: 50,
};

const DEFAULT_FLEXIBLE_PRICING = {
  baseFare: '30.00',
  perKmRate: '8.50',
  minimumFare: '50.00',
  fullVehicleMultiplier: '1.0000',
  peakMultiplier: '1.00',
} as const;

const EARTH_RADIUS_METERS = 6_371_000;
const FALLBACK_ROAD_DETOUR_FACTOR = 1.35;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function estimateFallbackDistanceMeters(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number {
  const dLat = toRadians(to.latitude - from.latitude);
  const dLng = toRadians(to.longitude - from.longitude);
  const lat1 = toRadians(from.latitude);
  const lat2 = toRadians(to.latitude);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c * FALLBACK_ROAD_DETOUR_FACTOR);
}

function normalizeCancellationPolicy(raw: unknown): CancellationPolicyConfig {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ...DEFAULT_CANCELLATION_POLICY };
  }
  const rec = raw as Record<string, unknown>;
  const readNum = (key: keyof CancellationPolicyConfig, fallback: number, max: number): number => {
    const val = rec[key];
    return typeof val === 'number' && Number.isFinite(val) && val >= 0 && val <= max
      ? val
      : fallback;
  };

  const freeCancellationHours = readNum(
    'freeCancellationHours',
    DEFAULT_CANCELLATION_POLICY.freeCancellationHours,
    720,
  );
  const midTierMinHours = Math.min(
    freeCancellationHours,
    readNum('midTierMinHours', DEFAULT_CANCELLATION_POLICY.midTierMinHours, 720),
  );

  return {
    freeCancellationHours,
    midTierMinHours,
    midTierPenaltyPercent: readNum(
      'midTierPenaltyPercent',
      DEFAULT_CANCELLATION_POLICY.midTierPenaltyPercent,
      100,
    ),
    latePenaltyPercent: readNum(
      'latePenaltyPercent',
      DEFAULT_CANCELLATION_POLICY.latePenaltyPercent,
      100,
    ),
  };
}

export interface QuoteFlexibleTripParams {
  distanceMeters: number;
  bookingType: BookingType;
  seatCount: number;
  vehicleType?: string | null;
  nowUtc?: Date;
}

@Injectable()
export class PricingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(SettingsService) private readonly settingsService: SettingsService,
  ) {}

  async listRules(query: ListPricingRulesQuery): Promise<PaginatedPricingRulesResponse> {
    const where: Prisma.PricingRuleWhereInput = {
      ...(query.tripKind ? { tripKind: query.tripKind as TripKind } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.routeId ? { routeId: query.routeId } : {}),
      ...(query.vehicleType ? { vehicleType: query.vehicleType } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.pricingRule.findMany({
        where,
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.pricingRule.count({ where }),
    ]);

    return {
      items: (rows as unknown as PricingRuleRowForDto[]).map(toPricingRuleDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getRuleById(id: string): Promise<PricingRuleDto> {
    const row = await this.prisma.pricingRule.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException({
        errorCode: 'PRICING_RULE_NOT_FOUND',
        message: 'قاعدة التسعير غير موجودة',
      });
    }
    return toPricingRuleDto(row as unknown as PricingRuleRowForDto);
  }

  async createRule(
    input: CreatePricingRuleInput,
    actor: PricingActorContext,
  ): Promise<PricingRuleDto> {
    if (input.routeId) {
      const route = await this.prisma.route.findUnique({
        where: { id: input.routeId },
        select: { id: true },
      });
      if (!route) {
        throw new NotFoundException({
          errorCode: 'ROUTE_NOT_FOUND',
          message: 'المسار المحدد لقاعدة التسعير غير موجود',
        });
      }
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.pricingRule.create({
        data: {
          nameAr: input.nameAr,
          nameEn: input.nameEn ?? null,
          tripKind: input.tripKind as TripKind,
          routeId: input.routeId ?? null,
          vehicleType: input.vehicleType ?? null,
          baseFare: new Prisma.Decimal(input.baseFare),
          perKmRate: new Prisma.Decimal(input.perKmRate),
          minimumFare: new Prisma.Decimal(input.minimumFare),
          fullVehicleMultiplier: new Prisma.Decimal(input.fullVehicleMultiplier),
          peakMultiplier: new Prisma.Decimal(input.peakMultiplier),
          ...(input.effectiveFrom ? { effectiveFrom: new Date(input.effectiveFrom) } : {}),
          ...(input.effectiveTo !== undefined
            ? { effectiveTo: input.effectiveTo ? new Date(input.effectiveTo) : null }
            : {}),
          isActive: input.isActive,
        },
      });

      const dto = toPricingRuleDto(row as unknown as PricingRuleRowForDto);
      await this.auditService.record(
        {
          actorUserId: actor.userId ?? null,
          actorRole: actor.actorRole ?? null,
          action: 'PRICING_RULE_CREATED',
          entityType: 'PricingRule',
          entityId: row.id,
          afterState: dto,
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return dto;
    });

    return created;
  }

  async updateRule(
    id: string,
    input: UpdatePricingRuleInput,
    actor: PricingActorContext,
  ): Promise<PricingRuleDto> {
    if (input.routeId) {
      const route = await this.prisma.route.findUnique({
        where: { id: input.routeId },
        select: { id: true },
      });
      if (!route) {
        throw new NotFoundException({
          errorCode: 'ROUTE_NOT_FOUND',
          message: 'المسار المحدد لقاعدة التسعير غير موجود',
        });
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.pricingRule.findUnique({ where: { id } });
      if (!existing) {
        throw new NotFoundException({
          errorCode: 'PRICING_RULE_NOT_FOUND',
          message: 'قاعدة التسعير غير موجودة',
        });
      }

      const nextTripKind = (input.tripKind ?? existing.tripKind) as TripKind;
      const nextRouteId = input.routeId !== undefined ? input.routeId : existing.routeId;
      if (nextTripKind === 'FLEXIBLE_TRIP' && nextRouteId) {
        throw new BadRequestException({
          errorCode: 'VALIDATION_ERROR',
          message: 'لا يمكن ربط قاعدة تسعير مرنة بمسار ثابت',
        });
      }

      const nextEffectiveFrom = input.effectiveFrom
        ? new Date(input.effectiveFrom)
        : existing.effectiveFrom;
      const nextEffectiveTo =
        input.effectiveTo !== undefined
          ? input.effectiveTo
            ? new Date(input.effectiveTo)
            : null
          : existing.effectiveTo;
      if (nextEffectiveTo && nextEffectiveTo.getTime() <= nextEffectiveFrom.getTime()) {
        throw new BadRequestException({
          errorCode: 'VALIDATION_ERROR',
          message: 'تاريخ انتهاء السريان يجب أن يكون بعد تاريخ البداية',
        });
      }

      const beforeDto = toPricingRuleDto(existing as unknown as PricingRuleRowForDto);

      const updated = await tx.pricingRule.update({
        where: { id },
        data: {
          ...(input.nameAr !== undefined ? { nameAr: input.nameAr } : {}),
          ...(input.nameEn !== undefined ? { nameEn: input.nameEn } : {}),
          ...(input.tripKind !== undefined ? { tripKind: input.tripKind as TripKind } : {}),
          ...(input.routeId !== undefined ? { routeId: input.routeId } : {}),
          ...(input.vehicleType !== undefined ? { vehicleType: input.vehicleType } : {}),
          ...(input.baseFare !== undefined ? { baseFare: new Prisma.Decimal(input.baseFare) } : {}),
          ...(input.perKmRate !== undefined
            ? { perKmRate: new Prisma.Decimal(input.perKmRate) }
            : {}),
          ...(input.minimumFare !== undefined
            ? { minimumFare: new Prisma.Decimal(input.minimumFare) }
            : {}),
          ...(input.fullVehicleMultiplier !== undefined
            ? { fullVehicleMultiplier: new Prisma.Decimal(input.fullVehicleMultiplier) }
            : {}),
          ...(input.peakMultiplier !== undefined
            ? { peakMultiplier: new Prisma.Decimal(input.peakMultiplier) }
            : {}),
          ...(input.effectiveFrom !== undefined
            ? { effectiveFrom: new Date(input.effectiveFrom) }
            : {}),
          ...(input.effectiveTo !== undefined
            ? { effectiveTo: input.effectiveTo ? new Date(input.effectiveTo) : null }
            : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });

      const afterDto = toPricingRuleDto(updated as unknown as PricingRuleRowForDto);

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? null,
          actorRole: actor.actorRole ?? null,
          action: 'PRICING_RULE_UPDATED',
          entityType: 'PricingRule',
          entityId: id,
          beforeState: beforeDto,
          afterState: afterDto,
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return afterDto;
    });
  }

  /**
   * Computes exact integer-piaster pricing for an authoritative fixed-route trip booking.
   */
  quoteFixedTripAmounts(params: {
    seatPrice: Prisma.Decimal | string | number;
    fullVehiclePrice: Prisma.Decimal | string | number;
    totalSeatCapacity: number;
    bookingType: BookingType;
    seatCount?: number;
  }): {
    seatCount: number;
    unitPricePiasters: number;
    totalAmountPiasters: number;
    unitPrice: string;
    totalAmount: string;
  } {
    if (params.bookingType === SharedBookingType.FULL_VEHICLE) {
      const fullPiasters = parseDecimalToPiasters(serializeDecimalMoney(params.fullVehiclePrice));
      const formatted = formatPiastersToDecimal(fullPiasters);
      return {
        seatCount: params.totalSeatCapacity,
        unitPricePiasters: fullPiasters,
        totalAmountPiasters: fullPiasters,
        unitPrice: formatted,
        totalAmount: formatted,
      };
    }

    const requestedSeats = params.seatCount ?? 1;
    const seatPiasters = parseDecimalToPiasters(serializeDecimalMoney(params.seatPrice));
    const totalPiasters = seatPiasters * requestedSeats;
    return {
      seatCount: requestedSeats,
      unitPricePiasters: seatPiasters,
      totalAmountPiasters: totalPiasters,
      unitPrice: formatPiastersToDecimal(seatPiasters),
      totalAmount: formatPiastersToDecimal(totalPiasters),
    };
  }

  /**
   * Computes exact integer-piaster quote for flexible trips from active `PricingRule` rows
   * (matching `MatchingService` formula & rounding). Reusable by Phase 4.2 `TripRequestsModule`.
   */
  async quoteFlexibleTrip(params: QuoteFlexibleTripParams): Promise<BookingQuoteResponseDto> {
    const nowUtc = params.nowUtc ?? new Date();
    const companySettings = await this.settingsService.getCompanySettings();
    const activeRules =
      typeof this.prisma.pricingRule?.findMany === 'function'
        ? await this.prisma.pricingRule.findMany({
            where: {
              tripKind: SharedTripKind.FLEXIBLE_TRIP,
              isActive: true,
              effectiveFrom: { lte: nowUtc },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: nowUtc } }],
            },
            orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
          })
        : [];

    const normalizedVehicleType = params.vehicleType?.trim().toLowerCase();
    const exactMatch = normalizedVehicleType
      ? activeRules.find(
          (r) =>
            r.vehicleType !== null && r.vehicleType.trim().toLowerCase() === normalizedVehicleType,
        )
      : undefined;
    const genericMatch = activeRules.find((r) => r.vehicleType === null);
    const chosenRule = exactMatch ?? genericMatch ?? null;
    const rule = chosenRule ?? DEFAULT_FLEXIBLE_PRICING;

    const baseFarePiasters = parseDecimalToPiasters(serializeDecimalMoney(rule.baseFare));
    const perKmRatePiasters = parseDecimalToPiasters(serializeDecimalMoney(rule.perKmRate));
    const minimumFarePiasters = parseDecimalToPiasters(serializeDecimalMoney(rule.minimumFare));

    const safeDistanceMeters = Math.max(0, Math.round(params.distanceMeters));
    const distanceKmDec = new Prisma.Decimal(safeDistanceMeters).div(1_000);
    const distancePiasters = distanceKmDec
      .mul(perKmRatePiasters)
      .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
      .toNumber();

    const rawFarePiasters = baseFarePiasters + distancePiasters;
    const flooredPiasters = Math.max(minimumFarePiasters, rawFarePiasters);

    const peakDec = new Prisma.Decimal(String(rule.peakMultiplier));
    const afterPeakPiasters = new Prisma.Decimal(flooredPiasters)
      .mul(peakDec)
      .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
      .toNumber();

    let unitPrice: string;
    let totalAmount: string;
    let effectiveSeatCount: number;

    if (params.bookingType === SharedBookingType.FULL_VEHICLE) {
      const fullMultDec = new Prisma.Decimal(String(rule.fullVehicleMultiplier));
      const fullPiasters = new Prisma.Decimal(afterPeakPiasters)
        .mul(fullMultDec)
        .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
        .toNumber();
      unitPrice = formatPiastersToDecimal(fullPiasters);
      totalAmount = unitPrice;
      effectiveSeatCount = Math.max(1, params.seatCount);
    } else {
      effectiveSeatCount = Math.max(1, params.seatCount);
      unitPrice = formatPiastersToDecimal(afterPeakPiasters);
      totalAmount = formatPiastersToDecimal(afterPeakPiasters * effectiveSeatCount);
    }

    return {
      pricingSource: chosenRule ? 'PRICING_RULE' : 'DEFAULT_FALLBACK',
      pricingRuleId: chosenRule?.id ?? null,
      tripId: null,
      tripKind: SharedTripKind.FLEXIBLE_TRIP,
      bookingType: params.bookingType,
      seatCount: effectiveSeatCount,
      unitPrice,
      totalAmount,
      currency: companySettings.currency,
      availableSeats: null,
      distanceKm: distanceKmDec.toFixed(2),
    };
  }

  async previewBookingQuote(input: QuoteBookingBodyInput): Promise<BookingQuoteResponseDto> {
    if (input.mode === 'FLEXIBLE_TRIP') {
      const distanceMeters =
        input.distanceMeters !== undefined
          ? input.distanceMeters
          : estimateFallbackDistanceMeters(input.pickup!, input.destination!);

      return this.quoteFlexibleTrip({
        distanceMeters,
        bookingType: input.bookingType,
        seatCount: input.seatCount,
        vehicleType: input.vehicleType,
      });
    }

    const nowUtc = new Date();
    const trip = (await this.prisma.trip.findUnique({
      where: { id: input.tripId },
      select: {
        id: true,
        tripKind: true,
        status: true,
        routeId: true,
        scheduledDepartureAt: true,
        totalSeatCapacity: true,
        bookedSeatsCount: true,
        seatPrice: true,
        fullVehiclePrice: true,
        route: {
          select: {
            isActive: true,
            archivedAt: true,
          },
        },
      },
    })) as unknown as {
      id: string;
      tripKind: TripKind;
      status: string;
      routeId: string | null;
      scheduledDepartureAt: Date;
      totalSeatCapacity: number;
      bookedSeatsCount: number;
      seatPrice: Prisma.Decimal;
      fullVehiclePrice: Prisma.Decimal;
      route: {
        isActive: boolean;
        archivedAt: Date | null;
      } | null;
    } | null;
    if (!trip) {
      throw new NotFoundException({
        errorCode: 'TRIP_NOT_FOUND',
        message: 'الرحلة غير موجودة',
      });
    }

    assertFixedTripBookable(trip, nowUtc);

    if (input.pickupStopId || input.dropoffStopId) {
      const pickupStop = input.pickupStopId
        ? await this.prisma.routeStop.findUnique({ where: { id: input.pickupStopId } })
        : null;
      if (input.pickupStopId && (!pickupStop || pickupStop.routeId !== trip.routeId)) {
        throw new BadRequestException({
          errorCode: 'INVALID_ROUTE_STOP',
          message: 'محطة الركوب غير تابعة لمسار هذه الرحلة',
        });
      }
      if (pickupStop && !pickupStop.pickupAllowed) {
        throw new BadRequestException({
          errorCode: 'PICKUP_STOP_NOT_ALLOWED',
          message: 'محطة الركوب غير متاحة للصعود',
        });
      }

      const dropoffStop = input.dropoffStopId
        ? await this.prisma.routeStop.findUnique({ where: { id: input.dropoffStopId } })
        : null;
      if (input.dropoffStopId && (!dropoffStop || dropoffStop.routeId !== trip.routeId)) {
        throw new BadRequestException({
          errorCode: 'INVALID_ROUTE_STOP',
          message: 'محطة النزول غير تابعة لمسار هذه الرحلة',
        });
      }
      if (dropoffStop && !dropoffStop.dropoffAllowed) {
        throw new BadRequestException({
          errorCode: 'DROPOFF_STOP_NOT_ALLOWED',
          message: 'محطة النزول غير متاحة للنزول',
        });
      }
      if (pickupStop && dropoffStop && pickupStop.stopOrder >= dropoffStop.stopOrder) {
        throw new BadRequestException({
          errorCode: 'INVALID_STOP_ORDER',
          message: 'ترتيب محطة الركوب يجب أن يسبق محطة النزول',
        });
      }
    }

    const companySettings = await this.settingsService.getCompanySettings();
    const quoted = this.quoteFixedTripAmounts({
      seatPrice: trip.seatPrice,
      fullVehiclePrice: trip.fullVehiclePrice,
      totalSeatCapacity: trip.totalSeatCapacity,
      bookingType: input.bookingType,
      seatCount: input.bookingType === 'SEAT' ? input.seatCount : undefined,
    });

    return {
      pricingSource: 'FIXED_TRIP',
      pricingRuleId: null,
      tripId: trip.id,
      tripKind: trip.tripKind,
      bookingType: input.bookingType,
      seatCount: quoted.seatCount,
      unitPrice: quoted.unitPrice,
      totalAmount: quoted.totalAmount,
      currency: companySettings.currency,
      availableSeats: Math.max(0, trip.totalSeatCapacity - trip.bookedSeatsCount),
      distanceKm: null,
    };
  }

  async resolveHoldTtlMinutes(tx?: Prisma.TransactionClient): Promise<number> {
    const client = tx ?? this.prisma;
    if (typeof client.systemSetting?.findUnique === 'function') {
      const row = await client.systemSetting.findUnique({
        where: { key: HOLD_TTL_MINUTES_SETTING_KEY },
      });
      if (row) {
        const val = row.value as unknown;
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
          return Math.min(120, Math.max(1, val));
        }
        if (
          typeof val === 'object' &&
          val !== null &&
          'minutes' in val &&
          typeof (val as { minutes: unknown }).minutes === 'number' &&
          Number.isFinite((val as { minutes: number }).minutes) &&
          (val as { minutes: number }).minutes > 0
        ) {
          return Math.min(120, Math.max(1, (val as { minutes: number }).minutes));
        }
      }
    }

    const company = await this.settingsService.getCompanySettings();
    return Math.max(1, Math.round(company.holdTtlSeconds / 60)) || DEFAULT_HOLD_TTL_MINUTES;
  }

  async getCancellationPolicy(tx?: Prisma.TransactionClient): Promise<CancellationPolicyConfig> {
    const client = tx ?? this.prisma;
    if (typeof client.systemSetting?.findUnique !== 'function') {
      return { ...DEFAULT_CANCELLATION_POLICY };
    }
    const row = await client.systemSetting.findUnique({
      where: { key: CANCELLATION_POLICY_SETTING_KEY },
    });
    if (!row) {
      return { ...DEFAULT_CANCELLATION_POLICY };
    }
    return normalizeCancellationPolicy(row.value);
  }

  async evaluateCancellationPolicy(params: {
    totalAmount: Prisma.Decimal | string | number;
    scheduledDepartureAt: Date;
    nowUtc: Date;
    paymentStatus: PaymentStatus;
    waivePenalty?: boolean;
    tx?: Prisma.TransactionClient;
  }): Promise<CancellationQuoteDto> {
    const totalPiasters = parseDecimalToPiasters(serializeDecimalMoney(params.totalAmount));
    const hoursBeforeDeparture = Math.max(
      0,
      (params.scheduledDepartureAt.getTime() - params.nowUtc.getTime()) / 3_600_000,
    );

    let penaltyPercent = 0;
    if (!params.waivePenalty) {
      const policy = await this.getCancellationPolicy(params.tx);
      if (hoursBeforeDeparture >= policy.freeCancellationHours) {
        penaltyPercent = 0;
      } else if (hoursBeforeDeparture >= policy.midTierMinHours) {
        penaltyPercent = policy.midTierPenaltyPercent;
      } else {
        penaltyPercent = policy.latePenaltyPercent;
      }
    }

    const penaltyPiasters = new Prisma.Decimal(totalPiasters)
      .mul(penaltyPercent)
      .div(100)
      .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
      .toNumber();

    const refundEligiblePiasters =
      params.paymentStatus === 'PAID' ? Math.max(0, totalPiasters - penaltyPiasters) : 0;

    return {
      penaltyPercent,
      penaltyEgp: formatPiastersToDecimal(penaltyPiasters),
      refundEligibleEgp: formatPiastersToDecimal(refundEligiblePiasters),
      policyHoursBeforeDeparture: Math.round(hoursBeforeDeparture * 100) / 100,
    };
  }
}
