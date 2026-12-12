import { Injectable } from '@nestjs/common';
import type {
  DriverStatus,
  GpsSource,
  LocationFreshness,
  Prisma,
  TripKind,
  TripStatus,
  UserAccountStatus,
  VehicleStatus,
} from '@prisma/client';

type RawCapableClient = (Prisma.TransactionClient | Prisma.DefaultPrismaClient) & {
  $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>;
};

export interface FindFlexibleCandidatesSqlParams {
  pickupLat: number;
  pickupLng: number;
  maxPickupDistanceMeters: number;
  includeExcluded: boolean;
  includeManualCandidates?: boolean;
  nowUtc: Date;
  limit: number;
}

export interface FlexibleCandidateSqlRow {
  vehicleId: string;
  plateNumber: string;
  fleetCode: string;
  make: string;
  model: string;
  vehicleType: string;
  seatCapacity: number;
  vehicleStatus: VehicleStatus;
  lastLatitude: number | null;
  lastLongitude: number | null;
  lastSpeedKmh: number | null;
  lastHeadingDeg: number | null;
  lastGpsRecordedAt: Date | null;
  lastGpsReceivedAt: Date | null;
  locationFreshness: LocationFreshness;
  positionSource: GpsSource | null;
  manualZoneNameAr: string | null;
  isManualDispatchEnabled: boolean;
  driverId: string | null;
  driverStatus: DriverStatus | null;
  driverIsAvailableForFlexible: boolean | null;
  driverArchivedAt: Date | null;
  driverUserStatus: UserAccountStatus | null;
  driverUserArchivedAt: Date | null;
  driverFullName: string | null;
  driverPhone: string | null;
  hasFullVehicleLock: boolean;
  activeBookedSeats: number;
  pickupDistanceMeters: number | null;
}

export interface FindFixedRouteCandidatesSqlParams {
  pickupLat: number;
  pickupLng: number;
  destinationLat: number | null;
  destinationLng: number | null;
  routeId: string | null;
  dayStartUtc: Date | null;
  dayEndUtc: Date | null;
  maxPickupDistanceMeters: number;
  includeExcluded: boolean;
  nowUtc: Date;
  limit: number;
}

export interface FixedRouteCandidateSqlRow {
  tripId: string;
  tripKind: TripKind;
  tripStatus: TripStatus;
  routeId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  scheduledDepartureAt: Date;
  scheduledArrivalAt: Date | null;
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  seatPrice: Prisma.Decimal | string | number;
  fullVehiclePrice: Prisma.Decimal | string | number;
  allowSeatBooking: boolean;
  allowFullVehicleBooking: boolean;
  routeCode: string;
  routeNameAr: string;
  routeNameEn: string | null;
  plateNumber: string | null;
  fleetCode: string | null;
  make: string | null;
  model: string | null;
  vehicleType: string | null;
  vehicleSeatCapacity: number | null;
  vehicleStatus: VehicleStatus | null;
  lastLatitude: number | null;
  lastLongitude: number | null;
  lastSpeedKmh: number | null;
  lastHeadingDeg: number | null;
  lastGpsRecordedAt: Date | null;
  lastGpsReceivedAt: Date | null;
  locationFreshness: LocationFreshness | null;
  positionSource: GpsSource | null;
  manualZoneNameAr: string | null;
  isManualDispatchEnabled: boolean | null;
  driverStatus: DriverStatus | null;
  driverArchivedAt: Date | null;
  driverUserStatus: UserAccountStatus | null;
  driverUserArchivedAt: Date | null;
  driverFullName: string | null;
  driverPhone: string | null;
  hasFullVehicleLock: boolean;
  corridorPickupDistanceMeters: number;
  corridorDestinationDistanceMeters: number | null;
  pickupRouteFraction: number;
  destinationRouteFraction: number | null;
  vehiclePickupDistanceMeters: number | null;
}

@Injectable()
export class MatchingSqlRepository {
  /**
   * Queries non-archived fleet vehicles for flexible trip matching using parameterized PostGIS
   * `ST_Distance` / `ST_DWithin` against `vehicles.last_point`.
   */
  async findFlexibleVehicleCandidates(
    prisma: Prisma.DefaultPrismaClient,
    params: FindFlexibleCandidatesSqlParams,
  ): Promise<FlexibleCandidateSqlRow[]> {
    const raw = prisma as RawCapableClient;
    const includeManualCandidates = Boolean(params.includeManualCandidates);

    return raw.$queryRaw<FlexibleCandidateSqlRow[]>`
      SELECT
        v."id" AS "vehicleId",
        v."plate_number" AS "plateNumber",
        v."fleet_code" AS "fleetCode",
        v."make" AS "make",
        v."model" AS "model",
        v."vehicle_type" AS "vehicleType",
        v."seat_capacity" AS "seatCapacity",
        v."status"::text AS "vehicleStatus",
        v."last_latitude" AS "lastLatitude",
        v."last_longitude" AS "lastLongitude",
        v."last_speed_kmh" AS "lastSpeedKmh",
        v."last_heading_deg" AS "lastHeadingDeg",
        v."last_gps_recorded_at" AS "lastGpsRecordedAt",
        v."last_gps_received_at" AS "lastGpsReceivedAt",
        v."location_freshness"::text AS "locationFreshness",
        v."position_source"::text AS "positionSource",
        v."manual_zone_name_ar" AS "manualZoneNameAr",
        v."is_manual_dispatch_enabled" AS "isManualDispatchEnabled",
        va."driver_id" AS "driverId",
        d."status"::text AS "driverStatus",
        d."is_available_for_flexible" AS "driverIsAvailableForFlexible",
        d."archived_at" AS "driverArchivedAt",
        u."status"::text AS "driverUserStatus",
        u."archived_at" AS "driverUserArchivedAt",
        u."full_name" AS "driverFullName",
        u."phone" AS "driverPhone",
        CASE
          WHEN v."last_point" IS NOT NULL
          THEN ST_Distance(
            v."last_point",
            ST_SetSRID(ST_MakePoint(${params.pickupLng}::double precision, ${params.pickupLat}::double precision), 4326)::geography
          )
          ELSE NULL
        END AS "pickupDistanceMeters",
        EXISTS (
          SELECT 1
          FROM "booking_vehicles" bv
          WHERE bv."vehicle_id" = v."id"
            AND bv."is_active" = true
            AND bv."reserved_from" < (${params.nowUtc}::timestamptz + interval '2 hours')
            AND bv."reserved_to" > ${params.nowUtc}::timestamptz
        ) AS "hasFullVehicleLock",
        COALESCE(
          (
            SELECT SUM(GREATEST(0, active_t."booked_seats_count"))
            FROM "trips" active_t
            WHERE active_t."vehicle_id" = v."id"
              AND active_t."status" IN (
                'DRIVER_ASSIGNED'::"trip_status",
                'READY'::"trip_status",
                'IN_PROGRESS'::"trip_status"
              )
          ),
          0
        )::integer AS "activeBookedSeats"
      FROM "vehicles" v
      LEFT JOIN "vehicle_assignments" va
        ON va."vehicle_id" = v."id"
        AND va."is_current" = true
      LEFT JOIN "drivers" d
        ON d."id" = va."driver_id"
      LEFT JOIN "users" u
        ON u."id" = d."user_id"
      WHERE v."archived_at" IS NULL
        AND (
          ${params.includeExcluded}::boolean = true
          OR (
            v."status" = 'ACTIVE'::"vehicle_status"
            AND (
              (
                ${includeManualCandidates}::boolean = false
                AND v."last_point" IS NOT NULL
                AND ST_DWithin(
                  v."last_point",
                  ST_SetSRID(ST_MakePoint(${params.pickupLng}::double precision, ${params.pickupLat}::double precision), 4326)::geography,
                  ${params.maxPickupDistanceMeters}::double precision
                )
              )
              OR (
                ${includeManualCandidates}::boolean = true
                AND v."is_manual_dispatch_enabled" = true
              )
            )
          )
        )
      ORDER BY "pickupDistanceMeters" ASC NULLS LAST, v."id" ASC
      LIMIT ${params.limit}::integer
    `;
  }

  /**
   * Queries active fixed-route trips with PostGIS corridor alignment (`ST_Distance`, `ST_DWithin`,
   * and `ST_LineLocatePoint`) over `routes.route_geometry` (or trip origin-destination fallback line).
   */
  async findFixedRouteTripCandidates(
    prisma: Prisma.DefaultPrismaClient,
    params: FindFixedRouteCandidatesSqlParams,
  ): Promise<FixedRouteCandidateSqlRow[]> {
    const raw = prisma as RawCapableClient;

    return raw.$queryRaw<FixedRouteCandidateSqlRow[]>`
      WITH corridor_trips AS (
        SELECT
          t."id" AS "tripId",
          t."trip_kind"::text AS "tripKind",
          t."status"::text AS "tripStatus",
          t."route_id" AS "routeId",
          t."vehicle_id" AS "vehicleId",
          t."driver_id" AS "driverId",
          t."origin_name_ar" AS "originNameAr",
          t."origin_lat" AS "originLat",
          t."origin_lng" AS "originLng",
          t."destination_name_ar" AS "destinationNameAr",
          t."destination_lat" AS "destinationLat",
          t."destination_lng" AS "destinationLng",
          t."scheduled_departure_at" AS "scheduledDepartureAt",
          t."scheduled_arrival_at" AS "scheduledArrivalAt",
          t."total_seat_capacity" AS "totalSeatCapacity",
          t."booked_seats_count" AS "bookedSeatsCount",
          t."seat_price" AS "seatPrice",
          t."full_vehicle_price" AS "fullVehiclePrice",
          t."allow_seat_booking" AS "allowSeatBooking",
          t."allow_full_vehicle_booking" AS "allowFullVehicleBooking",
          r."code" AS "routeCode",
          r."name_ar" AS "routeNameAr",
          r."name_en" AS "routeNameEn",
          v."plate_number" AS "plateNumber",
          v."fleet_code" AS "fleetCode",
          v."make" AS "make",
          v."model" AS "model",
          v."vehicle_type" AS "vehicleType",
          v."seat_capacity" AS "vehicleSeatCapacity",
          v."status"::text AS "vehicleStatus",
          v."last_latitude" AS "lastLatitude",
          v."last_longitude" AS "lastLongitude",
          v."last_speed_kmh" AS "lastSpeedKmh",
          v."last_heading_deg" AS "lastHeadingDeg",
          v."last_gps_recorded_at" AS "lastGpsRecordedAt",
          v."last_gps_received_at" AS "lastGpsReceivedAt",
          v."location_freshness"::text AS "locationFreshness",
          v."position_source"::text AS "positionSource",
          v."manual_zone_name_ar" AS "manualZoneNameAr",
          v."is_manual_dispatch_enabled" AS "isManualDispatchEnabled",
          d."status"::text AS "driverStatus",
          d."archived_at" AS "driverArchivedAt",
          u."status"::text AS "driverUserStatus",
          u."archived_at" AS "driverUserArchivedAt",
          u."full_name" AS "driverFullName",
          u."phone" AS "driverPhone",
          EXISTS (
            SELECT 1
            FROM "booking_vehicles" bv
            WHERE bv."is_active" = true
              AND (
                bv."trip_id" = t."id"
                OR (
                  t."vehicle_id" IS NOT NULL
                  AND bv."vehicle_id" = t."vehicle_id"
                  AND bv."reserved_from" < COALESCE(t."scheduled_arrival_at", t."scheduled_departure_at" + interval '2 hours')
                  AND bv."reserved_to" > t."scheduled_departure_at"
                )
              )
          ) AS "hasFullVehicleLock",
          COALESCE(
            r."route_geometry",
            ST_MakeLine(t."origin_point"::geometry, t."destination_point"::geometry)::geography
          ) AS "corridorGeog"
        FROM "trips" t
        INNER JOIN "routes" r ON r."id" = t."route_id"
        LEFT JOIN "vehicles" v ON v."id" = t."vehicle_id" AND v."archived_at" IS NULL
        LEFT JOIN "drivers" d ON d."id" = t."driver_id"
        LEFT JOIN "users" u ON u."id" = d."user_id"
        WHERE t."trip_kind" = 'FIXED_ROUTE'::"trip_kind"
          AND t."status" IN (
            'SCHEDULED'::"trip_status",
            'ACCEPTING_REQUESTS'::"trip_status",
            'DRIVER_ASSIGNED'::"trip_status",
            'READY'::"trip_status"
          )
          AND t."scheduled_departure_at" > ${params.nowUtc}::timestamptz
          AND r."is_active" = true
          AND r."archived_at" IS NULL
          AND (${params.routeId}::uuid IS NULL OR t."route_id" = ${params.routeId}::uuid)
          AND (${params.dayStartUtc}::timestamptz IS NULL OR t."scheduled_departure_at" >= ${params.dayStartUtc}::timestamptz)
          AND (${params.dayEndUtc}::timestamptz IS NULL OR t."scheduled_departure_at" < ${params.dayEndUtc}::timestamptz)
      )
      SELECT
        ct."tripId",
        ct."tripKind",
        ct."tripStatus",
        ct."routeId",
        ct."vehicleId",
        ct."driverId",
        ct."originNameAr",
        ct."originLat",
        ct."originLng",
        ct."destinationNameAr",
        ct."destinationLat",
        ct."destinationLng",
        ct."scheduledDepartureAt",
        ct."scheduledArrivalAt",
        ct."totalSeatCapacity",
        ct."bookedSeatsCount",
        ct."seatPrice",
        ct."fullVehiclePrice",
        ct."allowSeatBooking",
        ct."allowFullVehicleBooking",
        ct."routeCode",
        ct."routeNameAr",
        ct."routeNameEn",
        ct."plateNumber",
        ct."fleetCode",
        ct."make",
        ct."model",
        ct."vehicleType",
        ct."vehicleSeatCapacity",
        ct."vehicleStatus",
        ct."lastLatitude",
        ct."lastLongitude",
        ct."lastSpeedKmh",
        ct."lastHeadingDeg",
        ct."lastGpsRecordedAt",
        ct."lastGpsReceivedAt",
        ct."locationFreshness",
        ct."positionSource",
        ct."manualZoneNameAr",
        ct."isManualDispatchEnabled",
        ct."driverStatus",
        ct."driverArchivedAt",
        ct."driverUserStatus",
        ct."driverUserArchivedAt",
        ct."driverFullName",
        ct."driverPhone",
        ct."hasFullVehicleLock",
        ST_Distance(
          ct."corridorGeog",
          ST_SetSRID(ST_MakePoint(${params.pickupLng}::double precision, ${params.pickupLat}::double precision), 4326)::geography
        ) AS "corridorPickupDistanceMeters",
        CASE
          WHEN ${params.destinationLat}::double precision IS NOT NULL
           AND ${params.destinationLng}::double precision IS NOT NULL
          THEN ST_Distance(
            ct."corridorGeog",
            ST_SetSRID(ST_MakePoint(${params.destinationLng}::double precision, ${params.destinationLat}::double precision), 4326)::geography
          )
          ELSE NULL
        END AS "corridorDestinationDistanceMeters",
        CASE
          WHEN ST_Length(ct."corridorGeog"::geometry) > 0
          THEN ST_LineLocatePoint(
            ct."corridorGeog"::geometry,
            ST_SetSRID(ST_MakePoint(${params.pickupLng}::double precision, ${params.pickupLat}::double precision), 4326)
          )
          ELSE 0
        END AS "pickupRouteFraction",
        CASE
          WHEN ${params.destinationLat}::double precision IS NOT NULL
           AND ${params.destinationLng}::double precision IS NOT NULL
          THEN CASE
            WHEN ST_Length(ct."corridorGeog"::geometry) > 0
            THEN ST_LineLocatePoint(
              ct."corridorGeog"::geometry,
              ST_SetSRID(ST_MakePoint(${params.destinationLng}::double precision, ${params.destinationLat}::double precision), 4326)
            )
            ELSE 0
          END
          ELSE NULL
        END AS "destinationRouteFraction",
        CASE
          WHEN ct."lastLatitude" IS NOT NULL AND ct."lastLongitude" IS NOT NULL
          THEN ST_Distance(
            ST_SetSRID(ST_MakePoint(ct."lastLongitude"::double precision, ct."lastLatitude"::double precision), 4326)::geography,
            ST_SetSRID(ST_MakePoint(${params.pickupLng}::double precision, ${params.pickupLat}::double precision), 4326)::geography
          )
          ELSE NULL
        END AS "vehiclePickupDistanceMeters"
      FROM corridor_trips ct
      WHERE (
        ${params.includeExcluded}::boolean = true
        OR (
          ST_DWithin(
            ct."corridorGeog",
            ST_SetSRID(ST_MakePoint(${params.pickupLng}::double precision, ${params.pickupLat}::double precision), 4326)::geography,
            ${params.maxPickupDistanceMeters}::double precision
          )
          AND (
            ${params.destinationLat}::double precision IS NULL
            OR ${params.destinationLng}::double precision IS NULL
            OR ST_DWithin(
              ct."corridorGeog",
              ST_SetSRID(ST_MakePoint(${params.destinationLng}::double precision, ${params.destinationLat}::double precision), 4326)::geography,
              ${params.maxPickupDistanceMeters}::double precision
            )
          )
        )
      )
      ORDER BY "corridorPickupDistanceMeters" ASC NULLS LAST, ct."scheduledDepartureAt" ASC, ct."tripId" ASC
      LIMIT ${params.limit}::integer
    `;
  }
}
