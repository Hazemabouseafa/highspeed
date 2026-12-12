import {
  BookingType,
  DriverStatus,
  type GpsSource,
  LocationFreshness,
  type TelemetryMode,
  TripKind,
  TripStatus,
  VehicleStatus,
  isManualGpsSource,
} from '../enums.js';

export const VEHICLE_EXCLUSION_REASONS = [
  'CAPACITY_FULL',
  'VEHICLE_FULL_BOOKED',
  'GPS_OFFLINE',
  'GPS_STALE',
  'GPS_UNKNOWN',
  'EXCESSIVE_DETOUR',
  'DRIVER_UNAVAILABLE',
  'VEHICLE_UNAVAILABLE',
  'ROUTE_MISMATCH',
] as const;

export const VehicleExclusionReason = {
  CAPACITY_FULL: 'CAPACITY_FULL',
  VEHICLE_FULL_BOOKED: 'VEHICLE_FULL_BOOKED',
  GPS_OFFLINE: 'GPS_OFFLINE',
  GPS_STALE: 'GPS_STALE',
  GPS_UNKNOWN: 'GPS_UNKNOWN',
  EXCESSIVE_DETOUR: 'EXCESSIVE_DETOUR',
  DRIVER_UNAVAILABLE: 'DRIVER_UNAVAILABLE',
  VEHICLE_UNAVAILABLE: 'VEHICLE_UNAVAILABLE',
  ROUTE_MISMATCH: 'ROUTE_MISMATCH',
} as const;
export type VehicleExclusionReason = (typeof VEHICLE_EXCLUSION_REASONS)[number];

export type EtaSource = 'GOOGLE_ROUTES' | 'ESTIMATED_FALLBACK';

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface MatchingWeights {
  etaWeight: number;
  detourWeight: number;
  corridorAlignmentWeight: number;
  freshnessWeight: number;
  capacityFitWeight: number;
  stalePenalty: number;
  allowStaleVehicles: boolean;
  maxDetourMeters: number;
  maxPickupDistanceMeters: number;
}

export const DEFAULT_MATCHING_WEIGHTS: Readonly<MatchingWeights> = {
  etaWeight: 0.35,
  detourWeight: 0.25,
  corridorAlignmentWeight: 0.2,
  freshnessWeight: 0.1,
  capacityFitWeight: 0.1,
  stalePenalty: 0.4,
  allowStaleVehicles: false,
  maxDetourMeters: 5000,
  maxPickupDistanceMeters: 15000,
};

export interface MatchingRequestCriteria {
  bookingType: BookingType;
  passengerCount: number;
  allowManualFallback?: boolean;
  telemetryMode?: 'manual' | 'gps';
}

export interface MatchingCandidateInput {
  vehicleId: string | null;
  vehicleStatus: VehicleStatus;
  seatCapacity: number;
  tripId?: string | null;
  tripKind: TripKind;
  tripStatus?: TripStatus | null;
  driverId?: string | null;
  driverStatus?: DriverStatus | null;
  availableSeats: number;
  hasFullVehicleLock: boolean;
  locationFreshness: LocationFreshness;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  isManualDispatchEnabled?: boolean;
  hasCoordinates?: boolean;
  telemetryMode?: TelemetryMode;
  isScheduledUnassigned?: boolean;
  lastPosition?: {
    latitude: number;
    longitude: number;
    heading: number | null;
    recordedAt: Date;
  } | null;
  pickupDistanceMeters: number | null;
  detourMeters: number | null;
  etaMinutes: number | null;
  etaSource: EtaSource;
  corridorAlignmentScore: number | null;
  quotedPriceEgp: string;
}

export interface MatchingRankedResult {
  vehicleId: string | null;
  tripId: string | null;
  tripKind: TripKind;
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
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  isManualDispatchEnabled?: boolean;
  telemetryMode?: TelemetryMode;
  lastGpsRecordedAt: Date | null;
}

/**
 * Evaluates hard domain exclusions for fixed-route trips and flexible vehicles,
 * honoring manual dispatch fallback and unassigned scheduled fixed-route trips.
 */
export function evaluateCandidateHardExclusions(
  candidate: MatchingCandidateInput,
  request: MatchingRequestCriteria,
  weights: MatchingWeights = DEFAULT_MATCHING_WEIGHTS,
): VehicleExclusionReason[] {
  const reasons: VehicleExclusionReason[] = [];
  const allowManualFallback = Boolean(
    request.allowManualFallback || request.telemetryMode === 'manual',
  );
  const isScheduledUnassigned =
    candidate.tripKind === TripKind.FIXED_ROUTE &&
    (candidate.isScheduledUnassigned === true ||
      ((candidate.tripStatus === TripStatus.SCHEDULED ||
        candidate.tripStatus === TripStatus.ACCEPTING_REQUESTS) &&
        (!candidate.vehicleId || !candidate.driverId)));

  const hasAssignedVehicle = Boolean(candidate.vehicleId);
  const vehicleUnavailableByStatus =
    (hasAssignedVehicle || !isScheduledUnassigned) &&
    candidate.vehicleStatus !== VehicleStatus.ACTIVE;
  const vehicleUnavailableByManualOptOut =
    allowManualFallback &&
    candidate.tripKind === TripKind.FLEXIBLE_TRIP &&
    candidate.isManualDispatchEnabled === false;

  if (vehicleUnavailableByStatus || vehicleUnavailableByManualOptOut) {
    reasons.push(VehicleExclusionReason.VEHICLE_UNAVAILABLE);
  }

  const driverUnavailable = isScheduledUnassigned
    ? Boolean(candidate.driverId && candidate.driverStatus !== DriverStatus.ACTIVE)
    : !candidate.driverId || candidate.driverStatus !== DriverStatus.ACTIVE;
  if (driverUnavailable) {
    reasons.push(VehicleExclusionReason.DRIVER_UNAVAILABLE);
  }

  const hasCoordinates = candidate.hasCoordinates ?? Boolean(candidate.lastPosition);
  const bypassGpsFreshness =
    allowManualFallback ||
    isScheduledUnassigned ||
    (isManualGpsSource(candidate.positionSource) && hasCoordinates);

  if (!bypassGpsFreshness) {
    if (candidate.locationFreshness === LocationFreshness.OFFLINE) {
      reasons.push(VehicleExclusionReason.GPS_OFFLINE);
    } else if (candidate.locationFreshness === LocationFreshness.UNKNOWN) {
      reasons.push(VehicleExclusionReason.GPS_UNKNOWN);
    } else if (
      candidate.locationFreshness === LocationFreshness.STALE &&
      !weights.allowStaleVehicles
    ) {
      reasons.push(VehicleExclusionReason.GPS_STALE);
    }
  }

  if (candidate.hasFullVehicleLock) {
    reasons.push(VehicleExclusionReason.VEHICLE_FULL_BOOKED);
  } else if (request.bookingType === BookingType.FULL_VEHICLE) {
    if (candidate.availableSeats < candidate.seatCapacity) {
      reasons.push(VehicleExclusionReason.CAPACITY_FULL);
    }
  } else if (candidate.availableSeats < request.passengerCount) {
    reasons.push(VehicleExclusionReason.CAPACITY_FULL);
  }

  if (
    candidate.detourMeters !== null &&
    candidate.detourMeters > weights.maxDetourMeters
  ) {
    reasons.push(VehicleExclusionReason.EXCESSIVE_DETOUR);
  }

  return reasons;
}
