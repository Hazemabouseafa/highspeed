import { Injectable } from '@nestjs/common';
import type { Prisma, TripKind, TripStatus } from '@prisma/client';

type RawCapableClient = (Prisma.TransactionClient | Prisma.DefaultPrismaClient) & {
  $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>;
};

export interface InsertTripSqlParams {
  tripKind: TripKind;
  status: TripStatus;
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
  seatPrice: string;
  fullVehiclePrice: string;
  allowSeatBooking: boolean;
  allowFullVehicleBooking: boolean;
}

export interface SearchPublicTripsSqlParams {
  routeId: string | null;
  dayStartUtc: Date | null;
  dayEndUtc: Date | null;
  seats: number;
  now: Date;
  skip: number;
  limit: number;
}

@Injectable()
export class TripsSqlRepository {
  /**
   * Inserts a `trips` row using parameterized PostGIS tagged-template SQL and returns its UUID.
   */
  async insertTrip(tx: Prisma.TransactionClient, params: InsertTripSqlParams): Promise<string> {
    const rawTx = tx as RawCapableClient;

    const rows = await rawTx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "trips" (
        "trip_kind",
        "status",
        "route_id",
        "vehicle_id",
        "driver_id",
        "origin_name_ar",
        "origin_lat",
        "origin_lng",
        "origin_point",
        "destination_name_ar",
        "destination_lat",
        "destination_lng",
        "destination_point",
        "scheduled_departure_at",
        "scheduled_arrival_at",
        "total_seat_capacity",
        "booked_seats_count",
        "seat_price",
        "full_vehicle_price",
        "allow_seat_booking",
        "allow_full_vehicle_booking",
        "updated_at"
      ) VALUES (
        CAST(${params.tripKind} AS "trip_kind"),
        CAST(${params.status} AS "trip_status"),
        ${params.routeId}::uuid,
        ${params.vehicleId}::uuid,
        ${params.driverId}::uuid,
        ${params.originNameAr},
        ${params.originLat}::double precision,
        ${params.originLng}::double precision,
        ST_SetSRID(ST_MakePoint(${params.originLng}::double precision, ${params.originLat}::double precision), 4326)::geography,
        ${params.destinationNameAr},
        ${params.destinationLat}::double precision,
        ${params.destinationLng}::double precision,
        ST_SetSRID(ST_MakePoint(${params.destinationLng}::double precision, ${params.destinationLat}::double precision), 4326)::geography,
        ${params.scheduledDepartureAt}::timestamptz,
        ${params.scheduledArrivalAt}::timestamptz,
        ${params.totalSeatCapacity}::integer,
        ${params.bookedSeatsCount}::integer,
        CAST(${params.seatPrice} AS DECIMAL(12, 2)),
        CAST(${params.fullVehiclePrice} AS DECIMAL(12, 2)),
        ${params.allowSeatBooking},
        ${params.allowFullVehicleBooking},
        NOW()
      )
      RETURNING "id"
    `;

    const insertedId = rows[0]?.id;
    if (!insertedId) {
      throw new Error('Failed to retrieve inserted trip id');
    }
    return insertedId;
  }

  /**
   * Queries bookable `FIXED_ROUTE` trip IDs and total count matching capacity, status, and Cairo day filters.
   */
  async searchBookablePublicTripIds(
    prisma: Prisma.DefaultPrismaClient,
    params: SearchPublicTripsSqlParams,
  ): Promise<{ ids: string[]; total: number }> {
    const raw = prisma as RawCapableClient;

    const [countRows, idRows] = await Promise.all([
      raw.$queryRaw<Array<{ total: number }>>`
        SELECT COUNT(*)::integer AS total
        FROM "trips" t
        INNER JOIN "routes" r ON r."id" = t."route_id"
        WHERE t."trip_kind" = 'FIXED_ROUTE'::"trip_kind"
          AND t."status" IN ('SCHEDULED'::"trip_status", 'ACCEPTING_REQUESTS'::"trip_status", 'DRIVER_ASSIGNED'::"trip_status", 'READY'::"trip_status")
          AND t."scheduled_departure_at" > ${params.now}::timestamptz
          AND (t."total_seat_capacity" - t."booked_seats_count") >= ${params.seats}::integer
          AND r."is_active" = true
          AND r."archived_at" IS NULL
          AND (${params.routeId}::uuid IS NULL OR t."route_id" = ${params.routeId}::uuid)
          AND (${params.dayStartUtc}::timestamptz IS NULL OR t."scheduled_departure_at" >= ${params.dayStartUtc}::timestamptz)
          AND (${params.dayEndUtc}::timestamptz IS NULL OR t."scheduled_departure_at" < ${params.dayEndUtc}::timestamptz)
      `,
      raw.$queryRaw<Array<{ id: string }>>`
        SELECT t."id"
        FROM "trips" t
        INNER JOIN "routes" r ON r."id" = t."route_id"
        WHERE t."trip_kind" = 'FIXED_ROUTE'::"trip_kind"
          AND t."status" IN ('SCHEDULED'::"trip_status", 'ACCEPTING_REQUESTS'::"trip_status", 'DRIVER_ASSIGNED'::"trip_status", 'READY'::"trip_status")
          AND t."scheduled_departure_at" > ${params.now}::timestamptz
          AND (t."total_seat_capacity" - t."booked_seats_count") >= ${params.seats}::integer
          AND r."is_active" = true
          AND r."archived_at" IS NULL
          AND (${params.routeId}::uuid IS NULL OR t."route_id" = ${params.routeId}::uuid)
          AND (${params.dayStartUtc}::timestamptz IS NULL OR t."scheduled_departure_at" >= ${params.dayStartUtc}::timestamptz)
          AND (${params.dayEndUtc}::timestamptz IS NULL OR t."scheduled_departure_at" < ${params.dayEndUtc}::timestamptz)
        ORDER BY t."scheduled_departure_at" ASC, t."id" ASC
        LIMIT ${params.limit}::integer
        OFFSET ${params.skip}::integer
      `,
    ]);

    return {
      ids: idRows.map((r) => r.id),
      total: Number(countRows[0]?.total ?? 0),
    };
  }
}
