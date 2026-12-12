import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { classifyLocationFreshness } from '@smart-fleet/shared/contracts/gps';
import {
  DEFAULT_MATCHING_WEIGHTS,
  VehicleExclusionReason,
  evaluateCandidateHardExclusions,
  type EtaSource,
  type GeoPoint,
  type MatchingCandidateInput,
  type MatchingWeights,
} from '@smart-fleet/shared/contracts/matching';
import {
  BookingType,
  DriverStatus,
  LocationFreshness,
  TripKind,
  TripStatus,
  VehicleStatus,
  deriveTelemetryMode,
  type GpsSource,
  type UserRole,
} from '@smart-fleet/shared/enums';
import { formatPiastersToDecimal, parseDecimalToPiasters } from '@smart-fleet/shared/utils';
import type { AppEnv, GpsProviderMode } from '../../config/env';
import { AuditService } from '../audit/audit.service';
import { GpsIngestionService } from '../gps/gps-ingestion.service';
import { PrismaService } from '../prisma/prisma.service';
import { PERMISSIONS } from '../rbac/rbac.constants';
import type { AuthenticatedUser } from '../rbac/rbac.decorators';
import { serializeDecimalMoney } from '../routes/routes.schemas';
import { getCairoDayBounds } from '../trips/trips.schemas';
import {
  GoogleMapsService,
  computeBearingDegrees,
  estimateFallbackRoadLeg,
} from './google-maps.service';
import {
  MANUAL_DISPATCH_ETA_NOTE,
  MATCHING_WEIGHTS_SETTING_KEY,
  normalizeStoredMatchingWeights,
  type MatchingAdminCandidateDto,
  type MatchingPublicCandidateDto,
  type MatchingRouteSummaryDto,
  type MatchingScoreBreakdownDto,
  type MatchingSearchInput,
  type MatchingSearchResponse,
  type UpdateMatchingWeightsInput,
} from './matching.schemas';
import {
  MatchingSqlRepository,
  type FixedRouteCandidateSqlRow,
  type FlexibleCandidateSqlRow,
} from './matching.sql';

export interface MatchingActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

interface PricingRuleRecord {
  id: string;
  tripKind: TripKind;
  routeId: string | null;
  vehicleType: string | null;
  baseFare: Prisma.Decimal | string | number;
  perKmRate: Prisma.Decimal | string | number;
  minimumFare: Prisma.Decimal | string | number;
  fullVehicleMultiplier: Prisma.Decimal | string | number;
  peakMultiplier: Prisma.Decimal | string | number;
}

interface DefaultPricingFallback {
  baseFare: string;
  perKmRate: string;
  minimumFare: string;
  fullVehicleMultiplier: string;
  peakMultiplier: string;
}

const DEFAULT_FLEXIBLE_PRICING: Readonly<DefaultPricingFallback> = {
  baseFare: '30.00',
  perKmRate: '8.50',
  minimumFare: '50.00',
  fullVehicleMultiplier: '1.0000',
  peakMultiplier: '1.00',
};

const CANDIDATE_FETCH_CAP = 100;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function computeCosineAlignment01(
  fromA: GeoPoint,
  toA: GeoPoint,
  fromB: GeoPoint,
  toB: GeoPoint,
): number {
  const b1 = computeBearingDegrees(fromA, toA);
  const b2 = computeBearingDegrees(fromB, toB);
  const cos = Math.cos(toRadians(b1 - b2));
  return clamp01((cos + 1) / 2);
}

function computeFlexibleCorridorAlignment(
  speedKmh: number | null,
  headingDeg: number | null,
  pickup: GeoPoint,
  destination?: GeoPoint,
): number {
  if (!destination || headingDeg === null || speedKmh === null || speedKmh < 5) {
    return 0.9;
  }
  const desiredBearing = computeBearingDegrees(pickup, destination);
  const cos = Math.cos(toRadians(desiredBearing - headingDeg));
  return round4(0.5 + 0.5 * ((cos + 1) / 2));
}

function computeFlexibleQuotePiasters(params: {
  rule: PricingRuleRecord | DefaultPricingFallback;
  tripDistanceMeters: number;
  bookingType: BookingType;
  passengerCount: number;
}): string {
  const baseFarePiasters = parseDecimalToPiasters(serializeDecimalMoney(params.rule.baseFare));
  const perKmRatePiasters = parseDecimalToPiasters(serializeDecimalMoney(params.rule.perKmRate));
  const minimumFarePiasters = parseDecimalToPiasters(
    serializeDecimalMoney(params.rule.minimumFare),
  );

  const distanceKmDec = new Prisma.Decimal(Math.max(0, params.tripDistanceMeters)).div(1_000);
  const distancePiasters = distanceKmDec
    .mul(perKmRatePiasters)
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
    .toNumber();

  const rawFarePiasters = baseFarePiasters + distancePiasters;
  const flooredPiasters = Math.max(minimumFarePiasters, rawFarePiasters);

  const peakDec = new Prisma.Decimal(String(params.rule.peakMultiplier));
  const afterPeakPiasters = new Prisma.Decimal(flooredPiasters)
    .mul(peakDec)
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
    .toNumber();

  if (params.bookingType === BookingType.FULL_VEHICLE) {
    const fullMultDec = new Prisma.Decimal(String(params.rule.fullVehicleMultiplier));
    const fullPiasters = new Prisma.Decimal(afterPeakPiasters)
      .mul(fullMultDec)
      .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
      .toNumber();
    return formatPiastersToDecimal(fullPiasters);
  }

  return formatPiastersToDecimal(afterPeakPiasters * params.passengerCount);
}

function computeFixedTripQuotePiasters(
  seatPrice: Prisma.Decimal | string | number,
  fullVehiclePrice: Prisma.Decimal | string | number,
  bookingType: BookingType,
  passengerCount: number,
): string {
  if (bookingType === BookingType.FULL_VEHICLE) {
    return serializeDecimalMoney(fullVehiclePrice);
  }
  const unitPiasters = parseDecimalToPiasters(serializeDecimalMoney(seatPrice));
  return formatPiastersToDecimal(unitPiasters * passengerCount);
}

function resolveEffectiveDriverStatus(params: {
  driverId: string | null;
  driverStatus: string | null;
  driverArchivedAt: Date | null;
  driverUserStatus: string | null;
  driverUserArchivedAt: Date | null;
  isAvailableForFlexible?: boolean | null;
  tripKind: TripKind;
}): DriverStatus | null {
  if (!params.driverId) {
    return null;
  }
  const userActive =
    params.driverUserStatus === 'ACTIVE' && params.driverUserArchivedAt == null;
  const driverActiveRow = params.driverArchivedAt == null;
  const flexibleAllowed =
    params.tripKind === TripKind.FIXED_ROUTE || params.isAvailableForFlexible !== false;

  if (!userActive || !driverActiveRow || !flexibleAllowed) {
    return DriverStatus.SUSPENDED;
  }

  return (params.driverStatus as DriverStatus | null) ?? null;
}

function isAdminWithGpsRead(caller?: AuthenticatedUser): boolean {
  return Boolean(
    caller &&
      caller.primaryRole === 'ADMIN' &&
      Array.isArray(caller.permissions) &&
      caller.permissions.includes(PERMISSIONS.GPS_READ),
  );
}

@Injectable()
export class MatchingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(GpsIngestionService) private readonly gpsIngestion: GpsIngestionService,
    @Inject(MatchingSqlRepository) private readonly matchingSql: MatchingSqlRepository,
    @Inject(GoogleMapsService) private readonly googleMaps: GoogleMapsService,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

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

  async getMatchingWeights(): Promise<MatchingWeights> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: MATCHING_WEIGHTS_SETTING_KEY },
    });
    if (!row) {
      return { ...DEFAULT_MATCHING_WEIGHTS };
    }
    return normalizeStoredMatchingWeights(row.value);
  }

  async updateMatchingWeights(
    input: UpdateMatchingWeightsInput,
    actor: MatchingActorContext,
  ): Promise<MatchingWeights> {
    const nextWeights: MatchingWeights = { ...input };

    return this.prisma.$transaction(async (tx) => {
      const existingRow = await tx.systemSetting.findUnique({
        where: { key: MATCHING_WEIGHTS_SETTING_KEY },
      });
      const beforeState = existingRow
        ? normalizeStoredMatchingWeights(existingRow.value)
        : { ...DEFAULT_MATCHING_WEIGHTS };

      await tx.systemSetting.upsert({
        where: { key: MATCHING_WEIGHTS_SETTING_KEY },
        create: {
          key: MATCHING_WEIGHTS_SETTING_KEY,
          category: 'matching',
          description:
            'Vehicle matching engine ranking weights, staleness penalty, and detour bounds',
          value: nextWeights as unknown as Prisma.InputJsonValue,
          updatedByUserId: actor.userId ?? null,
        },
        update: {
          value: nextWeights as unknown as Prisma.InputJsonValue,
          updatedByUserId: actor.userId ?? null,
        },
      });

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? null,
          actorRole: actor.actorRole ?? null,
          action: 'MATCHING_WEIGHTS_UPDATED',
          entityType: 'SystemSetting',
          entityId: MATCHING_WEIGHTS_SETTING_KEY,
          beforeState,
          afterState: nextWeights,
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return nextWeights;
    });
  }

  async search(
    input: MatchingSearchInput,
    caller?: AuthenticatedUser,
  ): Promise<MatchingSearchResponse> {
    const nowUtc = new Date();
    const allowManualFallback = this.resolveGpsProviderMode() === 'manual';
    const [weights, thresholds] = await Promise.all([
      this.getMatchingWeights(),
      this.gpsIngestion.getFreshnessThresholds(),
    ]);

    const wantFlexible =
      (input.tripKind === 'ALL' || input.tripKind === TripKind.FLEXIBLE_TRIP) &&
      !input.routeId &&
      !input.departureDate;
    const wantFixed = input.tripKind === 'ALL' || input.tripKind === TripKind.FIXED_ROUTE;

    const dayBounds = input.departureDate ? getCairoDayBounds(input.departureDate) : null;

    const [flexibleRows, fixedRows, flexibleRules] = await Promise.all([
      wantFlexible
        ? this.matchingSql.findFlexibleVehicleCandidates(this.prisma, {
            pickupLat: input.pickup.latitude,
            pickupLng: input.pickup.longitude,
            maxPickupDistanceMeters: weights.maxPickupDistanceMeters,
            includeExcluded: input.includeExcluded,
            includeManualCandidates: allowManualFallback,
            nowUtc,
            limit: CANDIDATE_FETCH_CAP,
          })
        : Promise.resolve([] as FlexibleCandidateSqlRow[]),
      wantFixed
        ? this.matchingSql.findFixedRouteTripCandidates(this.prisma, {
            pickupLat: input.pickup.latitude,
            pickupLng: input.pickup.longitude,
            destinationLat: input.destination?.latitude ?? null,
            destinationLng: input.destination?.longitude ?? null,
            routeId: input.routeId ?? null,
            dayStartUtc: dayBounds?.startUtc ?? null,
            dayEndUtc: dayBounds?.endUtc ?? null,
            maxPickupDistanceMeters: weights.maxPickupDistanceMeters,
            includeExcluded: input.includeExcluded,
            nowUtc,
            limit: CANDIDATE_FETCH_CAP,
          })
        : Promise.resolve([] as FixedRouteCandidateSqlRow[]),
      wantFlexible ? this.loadActiveFlexiblePricingRules(nowUtc) : Promise.resolve([]),
    ]);

    // Deduplicate unique vehicle GPS coordinates for a single batched Google Routes matrix lookup
    const uniqueOrigins: GeoPoint[] = [];
    const originKeyToIndex = new Map<string, number>();

    const isValidGeoCoords = (lat: number | null, lng: number | null): boolean =>
      lat !== null &&
      lng !== null &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      !(lat === 0 && lng === 0);

    const registerPosition = (lat: number | null, lng: number | null): number | null => {
      if (!isValidGeoCoords(lat, lng)) {
        return null;
      }
      const key = `${lat}:${lng}`;
      const existingIdx = originKeyToIndex.get(key);
      if (existingIdx !== undefined) {
        return existingIdx;
      }
      const nextIdx = uniqueOrigins.length;
      uniqueOrigins.push({ latitude: lat!, longitude: lng! });
      originKeyToIndex.set(key, nextIdx);
      return nextIdx;
    };

    const lookupOriginIndex = (lat: number | null, lng: number | null): number | null => {
      if (!isValidGeoCoords(lat, lng)) {
        return null;
      }
      return originKeyToIndex.get(`${lat}:${lng}`) ?? null;
    };

    for (const row of flexibleRows) {
      const skipOutOfRadiusManualFallback =
        allowManualFallback &&
        row.isManualDispatchEnabled !== false &&
        row.pickupDistanceMeters !== null &&
        row.pickupDistanceMeters > weights.maxPickupDistanceMeters;
      if (!skipOutOfRadiusManualFallback) {
        registerPosition(row.lastLatitude, row.lastLongitude);
      }
    }
    for (const row of fixedRows) {
      registerPosition(row.lastLatitude, row.lastLongitude);
    }

    const matrixResult = await this.googleMaps.computeRouteMatrix(uniqueOrigins, [
      input.pickup,
    ]);
    const matrixByOriginIndex = new Map(
      matrixResult.entries.map((entry) => [entry.originIndex, entry]),
    );

    const flexibleTripDistanceMeters = input.destination
      ? estimateFallbackRoadLeg(input.pickup, input.destination).distanceMeters
      : 0;

    interface InternalEvaluatedCandidate {
      publicDto: MatchingPublicCandidateDto;
      adminDto: MatchingAdminCandidateDto;
      sortVehicleId: string;
      isManualFallback: boolean;
    }

    const evaluated: InternalEvaluatedCandidate[] = [];

    // 1. Evaluate Flexible Vehicle Candidates
    for (const row of flexibleRows) {
      const positionSource = (row.positionSource ?? null) as GpsSource | null;
      const isManualDispatchEnabled = row.isManualDispatchEnabled ?? true;
      const hasCoordinates = isValidGeoCoords(row.lastLatitude, row.lastLongitude);
      const originIndex = lookupOriginIndex(row.lastLatitude, row.lastLongitude);
      const leg = originIndex !== null ? matrixByOriginIndex.get(originIndex) : undefined;

      const computedFreshness = classifyLocationFreshness(
        row.lastGpsRecordedAt,
        nowUtc,
        thresholds,
        row.locationFreshness === LocationFreshness.OFFLINE,
        positionSource,
      );
      const telemetryMode = deriveTelemetryMode(computedFreshness, positionSource, hasCoordinates);

      const effectiveDriverStatus = resolveEffectiveDriverStatus({
        driverId: row.driverId,
        driverStatus: row.driverStatus,
        driverArchivedAt: row.driverArchivedAt,
        driverUserStatus: row.driverUserStatus,
        driverUserArchivedAt: row.driverUserArchivedAt,
        isAvailableForFlexible: row.driverIsAvailableForFlexible,
        tripKind: TripKind.FLEXIBLE_TRIP,
      });

      const availableSeats = Math.max(0, row.seatCapacity - (row.activeBookedSeats ?? 0));
      const rawPickupDistanceMeters = leg
        ? leg.distanceMeters
        : row.pickupDistanceMeters !== null
          ? Math.round(row.pickupDistanceMeters)
          : null;
      const isOutOfRadius =
        rawPickupDistanceMeters !== null &&
        rawPickupDistanceMeters > weights.maxPickupDistanceMeters;
      const isManualFallbackCandidate =
        allowManualFallback && isManualDispatchEnabled && (!hasCoordinates || isOutOfRadius);

      const pickupDistanceMeters = isManualFallbackCandidate ? null : rawPickupDistanceMeters;
      const etaMinutes = isManualFallbackCandidate ? null : (leg ? leg.etaMinutes : null);
      const etaSource: EtaSource = isManualFallbackCandidate
        ? 'ESTIMATED_FALLBACK'
        : leg
          ? leg.etaSource
          : matrixResult.etaSource;
      const detourMeters = isManualFallbackCandidate
        ? null
        : pickupDistanceMeters !== null
          ? 0
          : null;
      const manualDispatchNote = isManualFallbackCandidate ? MANUAL_DISPATCH_ETA_NOTE : null;
      const corridorAlignmentScore = computeFlexibleCorridorAlignment(
        row.lastSpeedKmh,
        row.lastHeadingDeg,
        input.pickup,
        input.destination,
      );

      const matchingRule = this.selectFlexiblePricingRule(flexibleRules, row.vehicleType);
      const quotedPriceEgp = computeFlexibleQuotePiasters({
        rule: matchingRule,
        tripDistanceMeters: flexibleTripDistanceMeters,
        bookingType: input.bookingType as BookingType,
        passengerCount: input.passengerCount,
      });

      const candidateInput: MatchingCandidateInput = {
        vehicleId: row.vehicleId,
        vehicleStatus: row.vehicleStatus as VehicleStatus,
        seatCapacity: row.seatCapacity,
        tripId: null,
        tripKind: TripKind.FLEXIBLE_TRIP,
        tripStatus: null,
        driverId: row.driverId,
        driverStatus: effectiveDriverStatus,
        availableSeats,
        hasFullVehicleLock: Boolean(row.hasFullVehicleLock),
        locationFreshness: computedFreshness,
        positionSource,
        manualZoneNameAr: row.manualZoneNameAr ?? null,
        isManualDispatchEnabled,
        hasCoordinates,
        telemetryMode,
        lastPosition:
          hasCoordinates && row.lastGpsRecordedAt !== null
            ? {
                latitude: row.lastLatitude!,
                longitude: row.lastLongitude!,
                heading: row.lastHeadingDeg,
                recordedAt: row.lastGpsRecordedAt,
              }
            : null,
        pickupDistanceMeters,
        detourMeters,
        etaMinutes,
        etaSource,
        corridorAlignmentScore,
        quotedPriceEgp,
      };

      const exclusionReasons = evaluateCandidateHardExclusions(
        candidateInput,
        {
          bookingType: input.bookingType as BookingType,
          passengerCount: input.passengerCount,
          allowManualFallback,
          telemetryMode: allowManualFallback ? 'manual' : 'gps',
        },
        weights,
      );

      if (
        pickupDistanceMeters !== null &&
        pickupDistanceMeters > weights.maxPickupDistanceMeters &&
        !exclusionReasons.includes(VehicleExclusionReason.EXCESSIVE_DETOUR)
      ) {
        exclusionReasons.push(VehicleExclusionReason.EXCESSIVE_DETOUR);
      }

      const eligible = exclusionReasons.length === 0;
      const { score, breakdown } = this.computeWeightedScore({
        eligible,
        etaMinutes,
        detourMeters,
        corridorAlignmentScore,
        locationFreshness: computedFreshness,
        seatCapacity: row.seatCapacity,
        availableSeats,
        bookingType: input.bookingType as BookingType,
        passengerCount: input.passengerCount,
        weights,
        allowManualFallback,
        isManualFallback: isManualFallbackCandidate,
      });

      const recordedAtIso = row.lastGpsRecordedAt ? row.lastGpsRecordedAt.toISOString() : null;
      const publicDto: MatchingPublicCandidateDto = {
        vehicleId: row.vehicleId,
        tripId: null,
        tripKind: TripKind.FLEXIBLE_TRIP,
        tripStatus: null,
        scheduledDepartureAt: null,
        route: null,
        vehicle: {
          make: row.make,
          model: row.model,
          vehicleType: row.vehicleType,
          seatCapacity: row.seatCapacity,
        },
        eligible,
        exclusionReasons,
        score,
        pickupDistanceMeters,
        detourMeters,
        etaMinutes,
        etaSource,
        corridorAlignmentScore,
        availableSeats,
        quotedPriceEgp,
        locationFreshness: computedFreshness,
        lastGpsRecordedAt: recordedAtIso,
        positionSource,
        manualZoneNameAr: row.manualZoneNameAr ?? null,
        isManualDispatchEnabled,
        telemetryMode,
        manualDispatchNote,
      };

      const adminDto: MatchingAdminCandidateDto = {
        ...publicDto,
        plateNumber: row.plateNumber,
        fleetCode: row.fleetCode,
        vehicleStatus: row.vehicleStatus as VehicleStatus,
        driverId: row.driverId,
        driver: row.driverId
          ? {
              id: row.driverId,
              fullName: row.driverFullName ?? '',
              phone: row.driverPhone ?? '',
              status: row.driverStatus as DriverStatus | null,
              userStatus: row.driverUserStatus ?? null,
            }
          : null,
        lastPosition:
          hasCoordinates
            ? {
                latitude: row.lastLatitude!,
                longitude: row.lastLongitude!,
                speedKmh: row.lastSpeedKmh,
                headingDeg: row.lastHeadingDeg,
                recordedAt: recordedAtIso,
              }
            : null,
        scoreBreakdown: breakdown,
      };

      evaluated.push({
        publicDto,
        adminDto,
        sortVehicleId: row.vehicleId,
        isManualFallback: isManualFallbackCandidate,
      });
    }

    // 2. Evaluate Fixed-Route Trip Candidates
    for (const row of fixedRows) {
      const positionSource = row.vehicleId ? ((row.positionSource ?? null) as GpsSource | null) : null;
      const isManualDispatchEnabled = row.vehicleId ? (row.isManualDispatchEnabled ?? true) : true;
      const hasCoordinates =
        row.vehicleId !== null && isValidGeoCoords(row.lastLatitude, row.lastLongitude);
      const originIndex = lookupOriginIndex(row.lastLatitude, row.lastLongitude);
      const leg = originIndex !== null ? matrixByOriginIndex.get(originIndex) : undefined;

      const computedFreshness = row.vehicleId
        ? classifyLocationFreshness(
            row.lastGpsRecordedAt,
            nowUtc,
            thresholds,
            row.locationFreshness === LocationFreshness.OFFLINE,
            positionSource,
          )
        : LocationFreshness.UNKNOWN;
      const telemetryMode = deriveTelemetryMode(computedFreshness, positionSource, hasCoordinates);

      const effectiveDriverStatus = resolveEffectiveDriverStatus({
        driverId: row.driverId,
        driverStatus: row.driverStatus,
        driverArchivedAt: row.driverArchivedAt,
        driverUserStatus: row.driverUserStatus,
        driverUserArchivedAt: row.driverUserArchivedAt,
        tripKind: TripKind.FIXED_ROUTE,
      });

      const availableSeats = Math.max(0, row.totalSeatCapacity - row.bookedSeatsCount);
      const corridorPickupMeters = Math.round(row.corridorPickupDistanceMeters);
      const corridorDestMeters =
        row.corridorDestinationDistanceMeters !== null
          ? Math.round(row.corridorDestinationDistanceMeters)
          : 0;
      const detourMeters = corridorPickupMeters + (input.destination ? corridorDestMeters : 0);

      const rawVehiclePickupMeters = leg
        ? leg.distanceMeters
        : row.vehiclePickupDistanceMeters !== null
          ? Math.round(row.vehiclePickupDistanceMeters)
          : null;
      const ignoreFarManualVehiclePin =
        allowManualFallback &&
        rawVehiclePickupMeters !== null &&
        rawVehiclePickupMeters > weights.maxPickupDistanceMeters;

      const pickupDistanceMeters =
        rawVehiclePickupMeters !== null && !ignoreFarManualVehiclePin
          ? rawVehiclePickupMeters
          : corridorPickupMeters;
      const etaMinutes =
        leg && !ignoreFarManualVehiclePin
          ? leg.etaMinutes
          : estimateFallbackRoadLeg(
              { latitude: row.originLat, longitude: row.originLng },
              input.pickup,
            ).etaMinutes;
      const etaSource: EtaSource =
        leg && !ignoreFarManualVehiclePin ? leg.etaSource : matrixResult.etaSource;

      const backwardsAlongRoute =
        input.destination !== undefined &&
        row.destinationRouteFraction !== null &&
        row.destinationRouteFraction <= row.pickupRouteFraction;

      let corridorAlignmentScore: number;
      if (backwardsAlongRoute) {
        corridorAlignmentScore = 0;
      } else if (input.destination) {
        const proximityScore =
          weights.maxDetourMeters > 0
            ? clamp01(1 - detourMeters / weights.maxDetourMeters)
            : detourMeters === 0
              ? 1
              : 0;
        const dirScore = computeCosineAlignment01(
          { latitude: row.originLat, longitude: row.originLng },
          { latitude: row.destinationLat, longitude: row.destinationLng },
          input.pickup,
          input.destination,
        );
        corridorAlignmentScore = round4(0.5 * proximityScore + 0.5 * dirScore);
      } else {
        corridorAlignmentScore =
          weights.maxDetourMeters > 0
            ? round4(clamp01(1 - corridorPickupMeters / weights.maxDetourMeters))
            : corridorPickupMeters === 0
              ? 1
              : 0;
      }

      const quotedPriceEgp = computeFixedTripQuotePiasters(
        row.seatPrice,
        row.fullVehiclePrice,
        input.bookingType as BookingType,
        input.passengerCount,
      );

      const isScheduledStatus =
        row.tripStatus === TripStatus.SCHEDULED ||
        row.tripStatus === TripStatus.ACCEPTING_REQUESTS;
      const isScheduledUnassigned = isScheduledStatus && (!row.vehicleId || !row.driverId);

      const effectiveVehicleStatus = row.vehicleId
        ? ((row.vehicleStatus as VehicleStatus | null) ?? VehicleStatus.MAINTENANCE)
        : isScheduledUnassigned
          ? VehicleStatus.ACTIVE
          : VehicleStatus.MAINTENANCE;
      const effectiveSeatCapacity = row.vehicleSeatCapacity ?? row.totalSeatCapacity;

      const candidateInput: MatchingCandidateInput = {
        vehicleId: row.vehicleId ?? '',
        vehicleStatus: effectiveVehicleStatus,
        seatCapacity: effectiveSeatCapacity,
        tripId: row.tripId,
        tripKind: TripKind.FIXED_ROUTE,
        tripStatus: row.tripStatus,
        driverId: row.driverId,
        driverStatus: effectiveDriverStatus,
        availableSeats,
        hasFullVehicleLock: Boolean(row.hasFullVehicleLock),
        locationFreshness: computedFreshness,
        positionSource,
        manualZoneNameAr: row.vehicleId ? (row.manualZoneNameAr ?? null) : null,
        isManualDispatchEnabled,
        hasCoordinates,
        telemetryMode,
        isScheduledUnassigned,
        lastPosition:
          hasCoordinates && row.lastGpsRecordedAt !== null
            ? {
                latitude: row.lastLatitude!,
                longitude: row.lastLongitude!,
                heading: row.lastHeadingDeg,
                recordedAt: row.lastGpsRecordedAt,
              }
            : null,
        pickupDistanceMeters,
        detourMeters,
        etaMinutes,
        etaSource,
        corridorAlignmentScore,
        quotedPriceEgp,
      };

      const rawExclusionReasons = evaluateCandidateHardExclusions(
        candidateInput,
        {
          bookingType: input.bookingType as BookingType,
          passengerCount: input.passengerCount,
          allowManualFallback,
          telemetryMode: allowManualFallback ? 'manual' : 'gps',
        },
        weights,
      );
      const exclusionReasons = isScheduledStatus
        ? rawExclusionReasons.filter((reason) => reason !== VehicleExclusionReason.GPS_UNKNOWN)
        : rawExclusionReasons;

      const bookingTypeAllowed =
        (input.bookingType === BookingType.SEAT && row.allowSeatBooking) ||
        (input.bookingType === BookingType.FULL_VEHICLE && row.allowFullVehicleBooking);
      if (
        !bookingTypeAllowed &&
        !exclusionReasons.includes(VehicleExclusionReason.VEHICLE_UNAVAILABLE)
      ) {
        exclusionReasons.push(VehicleExclusionReason.VEHICLE_UNAVAILABLE);
      }

      const routeMismatch =
        backwardsAlongRoute ||
        corridorPickupMeters > weights.maxPickupDistanceMeters ||
        (input.destination !== undefined && corridorDestMeters > weights.maxPickupDistanceMeters);

      if (
        routeMismatch &&
        !exclusionReasons.includes(VehicleExclusionReason.ROUTE_MISMATCH)
      ) {
        exclusionReasons.push(VehicleExclusionReason.ROUTE_MISMATCH);
      }

      if (
        pickupDistanceMeters !== null &&
        pickupDistanceMeters > weights.maxPickupDistanceMeters &&
        !exclusionReasons.includes(VehicleExclusionReason.EXCESSIVE_DETOUR)
      ) {
        exclusionReasons.push(VehicleExclusionReason.EXCESSIVE_DETOUR);
      }

      const eligible = exclusionReasons.length === 0;
      const { score, breakdown } = this.computeWeightedScore({
        eligible,
        etaMinutes,
        detourMeters,
        corridorAlignmentScore,
        locationFreshness: computedFreshness,
        seatCapacity: effectiveSeatCapacity,
        availableSeats,
        bookingType: input.bookingType as BookingType,
        passengerCount: input.passengerCount,
        weights,
        allowManualFallback,
        isManualFallback: false,
      });

      const routeDto: MatchingRouteSummaryDto = {
        id: row.routeId ?? '',
        code: row.routeCode,
        nameAr: row.routeNameAr,
        nameEn: row.routeNameEn ?? null,
        originNameAr: row.originNameAr,
        destinationNameAr: row.destinationNameAr,
      };

      const recordedAtIso = row.lastGpsRecordedAt ? row.lastGpsRecordedAt.toISOString() : null;
      const publicDto: MatchingPublicCandidateDto = {
        vehicleId: row.vehicleId ?? null,
        tripId: row.tripId,
        tripKind: TripKind.FIXED_ROUTE,
        tripStatus: row.tripStatus,
        scheduledDepartureAt: row.scheduledDepartureAt.toISOString(),
        route: routeDto,
        vehicle:
          row.make && row.model && row.vehicleType && row.vehicleSeatCapacity
            ? {
                make: row.make,
                model: row.model,
                vehicleType: row.vehicleType,
                seatCapacity: row.vehicleSeatCapacity,
              }
            : null,
        eligible,
        exclusionReasons,
        score,
        pickupDistanceMeters,
        detourMeters,
        etaMinutes,
        etaSource,
        corridorAlignmentScore,
        availableSeats,
        quotedPriceEgp,
        locationFreshness: computedFreshness,
        lastGpsRecordedAt: recordedAtIso,
        positionSource,
        manualZoneNameAr: row.vehicleId ? (row.manualZoneNameAr ?? null) : null,
        isManualDispatchEnabled,
        telemetryMode,
        manualDispatchNote: null,
      };

      const adminDto: MatchingAdminCandidateDto = {
        ...publicDto,
        plateNumber: row.plateNumber ?? null,
        fleetCode: row.fleetCode ?? null,
        vehicleStatus: (row.vehicleStatus as VehicleStatus | null) ?? null,
        driverId: row.driverId ?? null,
        driver: row.driverId
          ? {
              id: row.driverId,
              fullName: row.driverFullName ?? '',
              phone: row.driverPhone ?? '',
              status: (row.driverStatus as DriverStatus | null) ?? null,
              userStatus: row.driverUserStatus ?? null,
            }
          : null,
        lastPosition:
          hasCoordinates
            ? {
                latitude: row.lastLatitude!,
                longitude: row.lastLongitude!,
                speedKmh: row.lastSpeedKmh,
                headingDeg: row.lastHeadingDeg,
                recordedAt: recordedAtIso,
              }
            : null,
        scoreBreakdown: breakdown,
      };

      evaluated.push({
        publicDto,
        adminDto,
        sortVehicleId: row.vehicleId ?? row.tripId,
        isManualFallback: false,
      });
    }

    // Deterministic sort: eligible first, pinned/real-ETA before manual fallback, score desc, etaMinutes asc, vehicleId asc
    evaluated.sort((a, b) => {
      const eligDiff = Number(b.publicDto.eligible) - Number(a.publicDto.eligible);
      if (eligDiff !== 0) return eligDiff;
      const fallbackDiff = Number(a.isManualFallback) - Number(b.isManualFallback);
      if (fallbackDiff !== 0) return fallbackDiff;
      const scoreDiff = b.publicDto.score - a.publicDto.score;
      if (Math.abs(scoreDiff) > 1e-9) return scoreDiff;
      const etaA = a.publicDto.etaMinutes ?? Number.MAX_SAFE_INTEGER;
      const etaB = b.publicDto.etaMinutes ?? Number.MAX_SAFE_INTEGER;
      if (etaA !== etaB) return etaA - etaB;
      const vehCmp = a.sortVehicleId.localeCompare(b.sortVehicleId);
      if (vehCmp !== 0) return vehCmp;
      return (a.publicDto.tripId ?? '').localeCompare(b.publicDto.tripId ?? '');
    });

    const eligibleCount = evaluated.filter((item) => item.publicDto.eligible).length;
    const excludedCount = evaluated.length - eligibleCount;

    const filtered = input.includeExcluded
      ? evaluated
      : evaluated.filter((item) => item.publicDto.eligible);
    const limited = filtered.slice(0, input.limit);

    const adminView = isAdminWithGpsRead(caller);
    const results = limited.map((item) => (adminView ? item.adminDto : item.publicDto));

    return {
      etaSource: matrixResult.etaSource,
      degradedMode: matrixResult.degradedMode,
      degradedReason: matrixResult.degradedReason,
      generatedAtUtc: nowUtc.toISOString(),
      totalCandidates: evaluated.length,
      eligibleCount,
      excludedCount,
      results,
    };
  }

  private computeWeightedScore(params: {
    eligible: boolean;
    etaMinutes: number | null;
    detourMeters: number | null;
    corridorAlignmentScore: number | null;
    locationFreshness: LocationFreshness;
    seatCapacity: number;
    availableSeats: number;
    bookingType: BookingType;
    passengerCount: number;
    weights: MatchingWeights;
    allowManualFallback?: boolean;
    isManualFallback?: boolean;
  }): { score: number; breakdown: MatchingScoreBreakdownDto } {
    const maxEtaMinutes = Math.max(
      30,
      Math.ceil((params.weights.maxPickupDistanceMeters / 1_000 / 35) * 60),
    );
    const neutralFallback = params.isManualFallback ? 0.2 : 0;

    const etaScore =
      params.etaMinutes === null
        ? neutralFallback
        : round4(clamp01(1 - Math.min(params.etaMinutes, maxEtaMinutes) / maxEtaMinutes));

    const detourScore =
      params.detourMeters === null
        ? neutralFallback
        : params.weights.maxDetourMeters <= 0
          ? params.detourMeters <= 0
            ? 1
            : 0
          : round4(
              clamp01(
                1 - Math.min(params.detourMeters, params.weights.maxDetourMeters) / params.weights.maxDetourMeters,
              ),
            );

    const corridorScore = round4(clamp01(params.corridorAlignmentScore ?? neutralFallback));

    const freshnessScore =
      params.locationFreshness === LocationFreshness.LIVE
        ? params.isManualFallback
          ? 0.5
          : 1
        : params.locationFreshness === LocationFreshness.STALE
          ? 0.4
          : params.eligible &&
              (params.allowManualFallback || params.isManualFallback || params.etaMinutes !== null)
            ? 0.2
            : 0;

    let capacityFitScore = 0;
    if (params.bookingType === BookingType.FULL_VEHICLE) {
      capacityFitScore =
        params.availableSeats >= params.seatCapacity
          ? round4(clamp01(params.passengerCount / Math.max(1, params.seatCapacity)))
          : 0;
    } else {
      capacityFitScore =
        params.availableSeats >= params.passengerCount
          ? round4(clamp01(params.passengerCount / Math.max(1, params.availableSeats)))
          : 0;
    }

    const stalePenaltyApplied =
      params.locationFreshness === LocationFreshness.STALE &&
      params.weights.allowStaleVehicles
        ? params.weights.stalePenalty
        : 0;

    const rawWeighted =
      params.weights.etaWeight * etaScore +
      params.weights.detourWeight * detourScore +
      params.weights.corridorAlignmentWeight * corridorScore +
      params.weights.freshnessWeight * freshnessScore +
      params.weights.capacityFitWeight * capacityFitScore;

    const penaltyFactor = Math.max(0, 1 - stalePenaltyApplied);
    const score = params.eligible ? round4(clamp01(rawWeighted * penaltyFactor)) : 0;

    return {
      score,
      breakdown: {
        etaScore,
        detourScore,
        corridorScore,
        freshnessScore,
        capacityFitScore,
        stalePenaltyApplied,
      },
    };
  }

  private async loadActiveFlexiblePricingRules(nowUtc: Date): Promise<PricingRuleRecord[]> {
    if (typeof this.prisma.pricingRule?.findMany !== 'function') {
      return [];
    }
    const rows = await this.prisma.pricingRule.findMany({
      where: {
        tripKind: TripKind.FLEXIBLE_TRIP,
        isActive: true,
        effectiveFrom: { lte: nowUtc },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: nowUtc } }],
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    return rows as unknown as PricingRuleRecord[];
  }

  private selectFlexiblePricingRule(
    rules: readonly PricingRuleRecord[],
    vehicleType: string,
  ): PricingRuleRecord | DefaultPricingFallback {
    const exactMatch = rules.find(
      (r) =>
        r.vehicleType !== null &&
        r.vehicleType.toLowerCase() === vehicleType.trim().toLowerCase(),
    );
    if (exactMatch) {
      return exactMatch;
    }
    const genericMatch = rules.find((r) => r.vehicleType === null);
    return genericMatch ?? DEFAULT_FLEXIBLE_PRICING;
  }
}
