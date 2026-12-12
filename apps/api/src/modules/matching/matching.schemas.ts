import type {
  DriverStatus,
  LocationFreshness,
  TripKind,
  TripStatus,
  VehicleStatus,
} from '@prisma/client';
import {
  DEFAULT_MATCHING_WEIGHTS,
  type EtaSource,
  type MatchingWeights,
  type VehicleExclusionReason,
} from '@smart-fleet/shared/contracts/matching';
import {
  BOOKING_TYPES,
  BookingType,
  TRIP_KINDS,
  type GpsSource,
  type TelemetryMode,
} from '@smart-fleet/shared/enums';
import { geoPointSchema } from '@smart-fleet/shared/schemas/booking';
import { z } from 'zod';
import { cairoDateStringSchema } from '../trips/trips.schemas';

export const MATCHING_WEIGHTS_SETTING_KEY = 'matching.weights';
export const MANUAL_DISPATCH_ETA_NOTE = 'جاهز للإسناد اليدوي — يحدد وقت الوصول بعد تأكيد السائق';

export type MapsDegradedReason = 'MAPS_KEY_MISSING' | 'MAPS_API_UNAVAILABLE';

export const matchingSearchSchema = z.object({
  pickup: geoPointSchema,
  destination: geoPointSchema.optional(),
  bookingType: z.enum(BOOKING_TYPES).default(BookingType.SEAT),
  passengerCount: z.number().int().min(1).max(100).default(1),
  tripKind: z.enum([...TRIP_KINDS, 'ALL']).default('ALL'),
  routeId: z.string().uuid('معرف المسار غير صالح').optional(),
  departureDate: cairoDateStringSchema.optional(),
  includeExcluded: z.boolean().default(false),
  limit: z.number().int().min(1).max(50).default(20),
});

export type MatchingSearchInput = z.infer<typeof matchingSearchSchema>;

export const updateMatchingWeightsSchema = z
  .object({
    etaWeight: z.number().finite().min(0).max(1),
    detourWeight: z.number().finite().min(0).max(1),
    corridorAlignmentWeight: z.number().finite().min(0).max(1),
    freshnessWeight: z.number().finite().min(0).max(1),
    capacityFitWeight: z.number().finite().min(0).max(1),
    stalePenalty: z.number().finite().min(0).max(1),
    allowStaleVehicles: z.boolean(),
    maxDetourMeters: z.number().int().min(0).max(100_000),
    maxPickupDistanceMeters: z.number().int().min(100).max(500_000),
  })
  .strict()
  .superRefine((weights, ctx) => {
    const sum =
      weights.etaWeight +
      weights.detourWeight +
      weights.corridorAlignmentWeight +
      weights.freshnessWeight +
      weights.capacityFitWeight;
    if (Math.abs(sum - 1.0) > 0.001) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['etaWeight'],
        message: 'مجموع أوزان الترتيب الخمسة يجب أن يساوي 1.0 (+/- 0.001)',
      });
    }
  });

export type UpdateMatchingWeightsInput = z.infer<typeof updateMatchingWeightsSchema>;

export function normalizeStoredMatchingWeights(raw: unknown): MatchingWeights {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ...DEFAULT_MATCHING_WEIGHTS };
  }
  const parsed = updateMatchingWeightsSchema.safeParse(raw);
  return parsed.success ? parsed.data : { ...DEFAULT_MATCHING_WEIGHTS };
}

export interface MatchingRouteSummaryDto {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  originNameAr: string;
  destinationNameAr: string;
}

export interface MatchingVehicleSummaryDto {
  make: string;
  model: string;
  vehicleType: string;
  seatCapacity: number;
}

export interface MatchingPublicCandidateDto {
  vehicleId: string | null;
  tripId: string | null;
  tripKind: TripKind;
  tripStatus: TripStatus | null;
  scheduledDepartureAt: string | null;
  route: MatchingRouteSummaryDto | null;
  vehicle: MatchingVehicleSummaryDto | null;
  eligible: boolean;
  exclusionReasons: VehicleExclusionReason[];
  score: number;
  pickupDistanceMeters: number | null;
  detourMeters: number | null;
  etaMinutes: number | null;
  etaSource: EtaSource;
  corridorAlignmentScore: number | null;
  availableSeats: number;
  quotedPriceEgp: string;
  locationFreshness: LocationFreshness;
  lastGpsRecordedAt: string | null;
  positionSource: GpsSource | null;
  manualZoneNameAr: string | null;
  isManualDispatchEnabled: boolean;
  telemetryMode: TelemetryMode;
  manualDispatchNote: string | null;
}

export interface MatchingScoreBreakdownDto {
  etaScore: number;
  detourScore: number;
  corridorScore: number;
  freshnessScore: number;
  capacityFitScore: number;
  stalePenaltyApplied: number;
}

export interface MatchingAdminCandidateDto extends MatchingPublicCandidateDto {
  plateNumber: string | null;
  fleetCode: string | null;
  vehicleStatus: VehicleStatus | null;
  driverId: string | null;
  driver: {
    id: string;
    fullName: string;
    phone: string;
    status: DriverStatus | null;
    userStatus: string | null;
  } | null;
  lastPosition: {
    latitude: number;
    longitude: number;
    speedKmh: number | null;
    headingDeg: number | null;
    recordedAt: string | null;
  } | null;
  scoreBreakdown: MatchingScoreBreakdownDto;
}

export interface MatchingSearchResponse {
  etaSource: EtaSource;
  degradedMode: boolean;
  degradedReason: MapsDegradedReason | null;
  generatedAtUtc: string;
  totalCandidates: number;
  eligibleCount: number;
  excludedCount: number;
  results: Array<MatchingPublicCandidateDto | MatchingAdminCandidateDto>;
}
