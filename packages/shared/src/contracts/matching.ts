import {
  BookingType,
  DriverStatus,
  LocationFreshness,
  type TripKind,
  type TripStatus,
  VehicleStatus,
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
}

export interface MatchingCandidateInput {
  vehicleId: string;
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
  vehicleId: string;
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
  lastGpsRecordedAt: Date | null;
}

export function evaluateCandidateHardExclusions(
  candidate: MatchingCandidateInput,
  request: MatchingRequestCriteria,
  weights: MatchingWeights = DEFAULT_MATCHING_WEIGHTS,
): VehicleExclusionReason[] {
  const reasons: VehicleExclusionReason[] = [];

  if (candidate.vehicleStatus !== VehicleStatus.ACTIVE) {
    reasons.push(VehicleExclusionReason.VEHICLE_UNAVAILABLE);
  }
  if (!candidate.driverId || candidate.driverStatus !== DriverStatus.ACTIVE) {
    reasons.push(VehicleExclusionReason.DRIVER_UNAVAILABLE);
  }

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
