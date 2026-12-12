import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATCHING_WEIGHTS,
  VehicleExclusionReason,
  evaluateCandidateHardExclusions,
  type MatchingCandidateInput,
  type MatchingRankedResult,
  type MatchingWeights,
} from '../src/contracts/matching';
import {
  BookingType,
  DriverStatus,
  GpsSource,
  LocationFreshness,
  TripKind,
  TripStatus,
  VehicleStatus,
} from '../src/enums';

describe('Matching contract & candidate hard-exclusion evaluator', () => {
  const baseCandidate: MatchingCandidateInput = {
    vehicleId: 'veh-1',
    vehicleStatus: VehicleStatus.ACTIVE,
    seatCapacity: 14,
    tripId: 'trip-1',
    tripKind: TripKind.FIXED_ROUTE,
    driverId: 'drv-1',
    driverStatus: DriverStatus.ACTIVE,
    availableSeats: 6,
    hasFullVehicleLock: false,
    locationFreshness: LocationFreshness.LIVE,
    lastPosition: {
      latitude: 30.0444,
      longitude: 31.2357,
      heading: 90,
      recordedAt: new Date('2026-12-08T12:00:00Z'),
    },
    pickupDistanceMeters: 800,
    detourMeters: 450,
    etaMinutes: 12,
    etaSource: 'GOOGLE_ROUTES',
    corridorAlignmentScore: 0.92,
    quotedPriceEgp: '145.00',
  };

  it('passes an eligible LIVE active vehicle for SEAT and FULL_VEHICLE requests', () => {
    const seatReasons = evaluateCandidateHardExclusions(
      baseCandidate,
      { bookingType: BookingType.SEAT, passengerCount: 4 },
      DEFAULT_MATCHING_WEIGHTS,
    );
    expect(seatReasons).toEqual([]);

    const fullCandidate: MatchingCandidateInput = {
      ...baseCandidate,
      availableSeats: 14,
    };
    const fullReasons = evaluateCandidateHardExclusions(
      fullCandidate,
      { bookingType: BookingType.FULL_VEHICLE, passengerCount: 1 },
      DEFAULT_MATCHING_WEIGHTS,
    );
    expect(fullReasons).toEqual([]);
  });

  it('excludes OFFLINE and UNKNOWN GPS vehicles unconditionally', () => {
    expect(
      evaluateCandidateHardExclusions(
        { ...baseCandidate, locationFreshness: LocationFreshness.OFFLINE },
        { bookingType: BookingType.SEAT, passengerCount: 1 },
      ),
    ).toContain(VehicleExclusionReason.GPS_OFFLINE);

    expect(
      evaluateCandidateHardExclusions(
        { ...baseCandidate, locationFreshness: LocationFreshness.UNKNOWN, lastPosition: null },
        { bookingType: BookingType.SEAT, passengerCount: 1 },
      ),
    ).toContain(VehicleExclusionReason.GPS_UNKNOWN);
  });

  it('excludes STALE GPS vehicles when allowStaleVehicles is false and permits them when true', () => {
    const staleCandidate: MatchingCandidateInput = {
      ...baseCandidate,
      locationFreshness: LocationFreshness.STALE,
    };

    const strictWeights: MatchingWeights = {
      ...DEFAULT_MATCHING_WEIGHTS,
      allowStaleVehicles: false,
    };
    expect(
      evaluateCandidateHardExclusions(
        staleCandidate,
        { bookingType: BookingType.SEAT, passengerCount: 1 },
        strictWeights,
      ),
    ).toContain(VehicleExclusionReason.GPS_STALE);

    const permissiveWeights: MatchingWeights = {
      ...DEFAULT_MATCHING_WEIGHTS,
      allowStaleVehicles: true,
    };
    expect(
      evaluateCandidateHardExclusions(
        staleCandidate,
        { bookingType: BookingType.SEAT, passengerCount: 1 },
        permissiveWeights,
      ),
    ).toEqual([]);
  });

  it('enforces SEAT vs FULL_VEHICLE mutual exclusion, capacity bounds, driver/vehicle availability, and detour limits', () => {
    // Full vehicle already locked blocks SEAT requests
    expect(
      evaluateCandidateHardExclusions(
        { ...baseCandidate, hasFullVehicleLock: true },
        { bookingType: BookingType.SEAT, passengerCount: 1 },
      ),
    ).toContain(VehicleExclusionReason.VEHICLE_FULL_BOOKED);

    // Partial seats already booked blocks FULL_VEHICLE requests
    expect(
      evaluateCandidateHardExclusions(
        { ...baseCandidate, availableSeats: 10, seatCapacity: 14 },
        { bookingType: BookingType.FULL_VEHICLE, passengerCount: 1 },
      ),
    ).toContain(VehicleExclusionReason.CAPACITY_FULL);

    // Insufficient remaining seats
    expect(
      evaluateCandidateHardExclusions(
        { ...baseCandidate, availableSeats: 2 },
        { bookingType: BookingType.SEAT, passengerCount: 3 },
      ),
    ).toContain(VehicleExclusionReason.CAPACITY_FULL);

    // Excessive detour & unavailable vehicle/driver
    const reasons = evaluateCandidateHardExclusions(
      {
        ...baseCandidate,
        vehicleStatus: VehicleStatus.MAINTENANCE,
        driverStatus: DriverStatus.OFF_DUTY,
        detourMeters: DEFAULT_MATCHING_WEIGHTS.maxDetourMeters + 500,
      },
      { bookingType: BookingType.SEAT, passengerCount: 1 },
    );
    expect(reasons).toContain(VehicleExclusionReason.VEHICLE_UNAVAILABLE);
    expect(reasons).toContain(VehicleExclusionReason.DRIVER_UNAVAILABLE);
    expect(reasons).toContain(VehicleExclusionReason.EXCESSIVE_DETOUR);
  });

  it('structures MatchingRankedResult consistently for downstream consumers', () => {
    const result: MatchingRankedResult = {
      vehicleId: 'veh-1',
      tripId: 'trip-1',
      tripKind: TripKind.FIXED_ROUTE,
      eligible: true,
      exclusionReasons: [],
      score: 0.91,
      pickupDistanceMeters: 800,
      detourMeters: 450,
      etaMinutes: 12,
      etaSource: 'ESTIMATED_FALLBACK',
      corridorAlignmentScore: 0.92,
      availableSeats: 6,
      quotedPriceEgp: '145.00',
      locationFreshness: LocationFreshness.LIVE,
      lastGpsRecordedAt: new Date('2026-12-08T12:00:00Z'),
    };
    expect(result.etaSource).toBe('ESTIMATED_FALLBACK');
    expect(result.eligible).toBe(true);
  });

  it('allows active unpinned flexible vehicles in manual fallback mode and enforces isManualDispatchEnabled', () => {
    const unpinnedFlexibleCandidate: MatchingCandidateInput = {
      ...baseCandidate,
      tripId: null,
      tripKind: TripKind.FLEXIBLE_TRIP,
      locationFreshness: LocationFreshness.UNKNOWN,
      lastPosition: null,
      hasCoordinates: false,
      isManualDispatchEnabled: true,
      pickupDistanceMeters: null,
      detourMeters: null,
      etaMinutes: null,
      etaSource: 'ESTIMATED_FALLBACK',
    };

    expect(
      evaluateCandidateHardExclusions(unpinnedFlexibleCandidate, {
        bookingType: BookingType.SEAT,
        passengerCount: 2,
        allowManualFallback: true,
      }),
    ).toEqual([]);

    expect(
      evaluateCandidateHardExclusions(
        { ...unpinnedFlexibleCandidate, isManualDispatchEnabled: false },
        {
          bookingType: BookingType.SEAT,
          passengerCount: 2,
          allowManualFallback: true,
        },
      ),
    ).toEqual([VehicleExclusionReason.VEHICLE_UNAVAILABLE]);
  });

  it('keeps unassigned SCHEDULED fixed-route trips bookable with UNKNOWN GPS while preserving hardware GPS exclusions', () => {
    const unassignedFixedTrip: MatchingCandidateInput = {
      ...baseCandidate,
      vehicleId: null,
      driverId: null,
      driverStatus: null,
      tripKind: TripKind.FIXED_ROUTE,
      tripStatus: TripStatus.SCHEDULED,
      isScheduledUnassigned: true,
      locationFreshness: LocationFreshness.UNKNOWN,
      lastPosition: null,
      hasCoordinates: false,
    };

    expect(
      evaluateCandidateHardExclusions(unassignedFixedTrip, {
        bookingType: BookingType.SEAT,
        passengerCount: 2,
        allowManualFallback: false,
      }),
    ).toEqual([]);

    expect(
      evaluateCandidateHardExclusions(
        {
          ...baseCandidate,
          positionSource: GpsSource.ITRACK_POLL,
          locationFreshness: LocationFreshness.OFFLINE,
        },
        {
          bookingType: BookingType.SEAT,
          passengerCount: 1,
          allowManualFallback: false,
        },
      ),
    ).toEqual([VehicleExclusionReason.GPS_OFFLINE]);

    expect(
      evaluateCandidateHardExclusions(
        {
          ...baseCandidate,
          positionSource: GpsSource.ITRACK_POLL,
          locationFreshness: LocationFreshness.STALE,
        },
        {
          bookingType: BookingType.SEAT,
          passengerCount: 1,
          allowManualFallback: false,
        },
      ),
    ).toEqual([VehicleExclusionReason.GPS_STALE]);

    expect(
      evaluateCandidateHardExclusions(
        {
          ...baseCandidate,
          positionSource: GpsSource.ITRACK_POLL,
          locationFreshness: LocationFreshness.UNKNOWN,
          lastPosition: null,
        },
        {
          bookingType: BookingType.SEAT,
          passengerCount: 1,
          allowManualFallback: false,
        },
      ),
    ).toEqual([VehicleExclusionReason.GPS_UNKNOWN]);
  });

  it('enforces edge guards across allowManualFallback, request.telemetryMode, ACCEPTING_REQUESTS, and FLEXIBLE_TRIP', () => {
    const unpinnedFlexible: MatchingCandidateInput = {
      ...baseCandidate,
      tripId: null,
      tripKind: TripKind.FLEXIBLE_TRIP,
      locationFreshness: LocationFreshness.UNKNOWN,
      lastPosition: null,
      hasCoordinates: false,
      isManualDispatchEnabled: true,
    };

    // Unpinned flexible vehicle is rejected (GPS_UNKNOWN) when allowManualFallback is false or omitted
    expect(
      evaluateCandidateHardExclusions(unpinnedFlexible, {
        bookingType: BookingType.SEAT,
        passengerCount: 1,
      }),
    ).toContain(VehicleExclusionReason.GPS_UNKNOWN);
    expect(
      evaluateCandidateHardExclusions(unpinnedFlexible, {
        bookingType: BookingType.SEAT,
        passengerCount: 1,
        allowManualFallback: false,
      }),
    ).toContain(VehicleExclusionReason.GPS_UNKNOWN);

    // request.telemetryMode: 'manual' permits unpinned manual-dispatch vehicles
    expect(
      evaluateCandidateHardExclusions(unpinnedFlexible, {
        bookingType: BookingType.SEAT,
        passengerCount: 1,
        telemetryMode: 'manual',
      }),
    ).toEqual([]);

    // FIXED_ROUTE ACCEPTING_REQUESTS unassigned without explicit isScheduledUnassigned: true stays bookable
    const acceptingUnassignedFixed: MatchingCandidateInput = {
      ...baseCandidate,
      vehicleId: null,
      driverId: null,
      driverStatus: null,
      vehicleStatus: VehicleStatus.MAINTENANCE,
      tripKind: TripKind.FIXED_ROUTE,
      tripStatus: TripStatus.ACCEPTING_REQUESTS,
      locationFreshness: LocationFreshness.UNKNOWN,
      lastPosition: null,
      hasCoordinates: false,
    };
    expect(
      evaluateCandidateHardExclusions(acceptingUnassignedFixed, {
        bookingType: BookingType.SEAT,
        passengerCount: 2,
        allowManualFallback: false,
      }),
    ).toEqual([]);

    // FLEXIBLE_TRIP with isScheduledUnassigned: true MUST NOT bypass missing driver/vehicle checks
    const forgedFlexibleUnassigned: MatchingCandidateInput = {
      ...baseCandidate,
      tripId: null,
      vehicleId: null,
      driverId: null,
      driverStatus: null,
      vehicleStatus: VehicleStatus.MAINTENANCE,
      tripKind: TripKind.FLEXIBLE_TRIP,
      tripStatus: TripStatus.SCHEDULED,
      isScheduledUnassigned: true,
      locationFreshness: LocationFreshness.UNKNOWN,
      lastPosition: null,
      hasCoordinates: false,
    };
    const forgedReasons = evaluateCandidateHardExclusions(forgedFlexibleUnassigned, {
      bookingType: BookingType.SEAT,
      passengerCount: 1,
      allowManualFallback: true,
    });
    expect(forgedReasons).toContain(VehicleExclusionReason.VEHICLE_UNAVAILABLE);
    expect(forgedReasons).toContain(VehicleExclusionReason.DRIVER_UNAVAILABLE);
  });
});
