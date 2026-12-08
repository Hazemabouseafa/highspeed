import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type RawCapableTx = Prisma.TransactionClient & {
  $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>;
  $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
};

export interface InsertRouteSqlParams {
  code: string;
  nameAr: string;
  nameEn: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  encodedPolyline: string | null;
  estimatedDistanceMeters: number | null;
  estimatedDurationMinutes: number | null;
  seatPrice: string;
  fullVehiclePrice: string;
  defaultSeatCapacity: number;
  scheduleDays: number[];
  departureTimes: string[];
  defaultVehicleId: string | null;
  defaultDriverId: string | null;
  isActive: boolean;
}

export interface InsertRouteStopSqlParams {
  routeId: string;
  stopOrder: number;
  nameAr: string;
  nameEn: string | null;
  latitude: number;
  longitude: number;
  estimatedOffsetMinutes: number;
  pickupAllowed: boolean;
  dropoffAllowed: boolean;
}

@Injectable()
export class RoutesSqlRepository {
  /**
   * Inserts a `routes` row using parameterized PostGIS tagged-template SQL and returns its UUID.
   */
  async insertRoute(tx: Prisma.TransactionClient, params: InsertRouteSqlParams): Promise<string> {
    const rawTx = tx as RawCapableTx;
    const daysCsv = params.scheduleDays.join(',');
    const timesCsv = params.departureTimes.join(',');

    const rows = await rawTx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "routes" (
        "code",
        "name_ar",
        "name_en",
        "origin_name_ar",
        "origin_lat",
        "origin_lng",
        "origin_point",
        "destination_name_ar",
        "destination_lat",
        "destination_lng",
        "destination_point",
        "encoded_polyline",
        "estimated_distance_meters",
        "estimated_duration_minutes",
        "seat_price",
        "full_vehicle_price",
        "default_seat_capacity",
        "schedule_days",
        "departure_times",
        "default_vehicle_id",
        "default_driver_id",
        "is_active",
        "updated_at"
      ) VALUES (
        ${params.code},
        ${params.nameAr},
        ${params.nameEn},
        ${params.originNameAr},
        ${params.originLat}::double precision,
        ${params.originLng}::double precision,
        ST_SetSRID(ST_MakePoint(${params.originLng}::double precision, ${params.originLat}::double precision), 4326)::geography,
        ${params.destinationNameAr},
        ${params.destinationLat}::double precision,
        ${params.destinationLng}::double precision,
        ST_SetSRID(ST_MakePoint(${params.destinationLng}::double precision, ${params.destinationLat}::double precision), 4326)::geography,
        ${params.encodedPolyline},
        ${params.estimatedDistanceMeters}::integer,
        ${params.estimatedDurationMinutes}::integer,
        CAST(${params.seatPrice} AS DECIMAL(12, 2)),
        CAST(${params.fullVehiclePrice} AS DECIMAL(12, 2)),
        ${params.defaultSeatCapacity}::integer,
        COALESCE(string_to_array(NULLIF(${daysCsv}, ''), ',')::integer[], ARRAY[]::integer[]),
        COALESCE(string_to_array(NULLIF(${timesCsv}, ''), ',')::text[], ARRAY[]::text[]),
        ${params.defaultVehicleId}::uuid,
        ${params.defaultDriverId}::uuid,
        ${params.isActive},
        NOW()
      )
      RETURNING "id"
    `;

    const insertedId = rows[0]?.id;
    if (!insertedId) {
      throw new Error('Failed to retrieve inserted route id');
    }
    return insertedId;
  }

  /**
   * Updates `origin_lat`, `origin_lng`, and PostGIS `origin_point` atomically.
   */
  async updateRouteOriginPoint(
    tx: Prisma.TransactionClient,
    routeId: string,
    lat: number,
    lng: number,
  ): Promise<void> {
    const rawTx = tx as RawCapableTx;
    await rawTx.$executeRaw`
      UPDATE "routes"
      SET "origin_lat" = ${lat}::double precision,
          "origin_lng" = ${lng}::double precision,
          "origin_point" = ST_SetSRID(ST_MakePoint(${lng}::double precision, ${lat}::double precision), 4326)::geography,
          "updated_at" = NOW()
      WHERE "id" = ${routeId}::uuid
    `;
  }

  /**
   * Updates `destination_lat`, `destination_lng`, and PostGIS `destination_point` atomically.
   */
  async updateRouteDestinationPoint(
    tx: Prisma.TransactionClient,
    routeId: string,
    lat: number,
    lng: number,
  ): Promise<void> {
    const rawTx = tx as RawCapableTx;
    await rawTx.$executeRaw`
      UPDATE "routes"
      SET "destination_lat" = ${lat}::double precision,
          "destination_lng" = ${lng}::double precision,
          "destination_point" = ST_SetSRID(ST_MakePoint(${lng}::double precision, ${lat}::double precision), 4326)::geography,
          "updated_at" = NOW()
      WHERE "id" = ${routeId}::uuid
    `;
  }

  /**
   * Inserts a `route_stops` row with its required PostGIS `point` and returns its UUID.
   */
  async insertRouteStop(
    tx: Prisma.TransactionClient,
    params: InsertRouteStopSqlParams,
  ): Promise<string> {
    const rawTx = tx as RawCapableTx;
    const rows = await rawTx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "route_stops" (
        "route_id",
        "stop_order",
        "name_ar",
        "name_en",
        "latitude",
        "longitude",
        "point",
        "estimated_offset_minutes",
        "pickup_allowed",
        "dropoff_allowed",
        "updated_at"
      ) VALUES (
        ${params.routeId}::uuid,
        ${params.stopOrder}::integer,
        ${params.nameAr},
        ${params.nameEn},
        ${params.latitude}::double precision,
        ${params.longitude}::double precision,
        ST_SetSRID(ST_MakePoint(${params.longitude}::double precision, ${params.latitude}::double precision), 4326)::geography,
        ${params.estimatedOffsetMinutes}::integer,
        ${params.pickupAllowed},
        ${params.dropoffAllowed},
        NOW()
      )
      RETURNING "id"
    `;

    const insertedId = rows[0]?.id;
    if (!insertedId) {
      throw new Error('Failed to retrieve inserted route stop id');
    }
    return insertedId;
  }

  /**
   * Recomputes `routes.route_geometry` as a LineString over ordered stops (NULL when < 2 stops).
   */
  async recomputeRouteGeometry(tx: Prisma.TransactionClient, routeId: string): Promise<void> {
    const rawTx = tx as RawCapableTx;
    await rawTx.$executeRaw`
      UPDATE "routes"
      SET "route_geometry" = (
        SELECT CASE
          WHEN COUNT(*) >= 2 THEN ST_MakeLine("point"::geometry ORDER BY "stop_order")::geography
          ELSE NULL
        END
        FROM "route_stops"
        WHERE "route_id" = ${routeId}::uuid
      ),
      "updated_at" = NOW()
      WHERE "id" = ${routeId}::uuid
    `;
  }
}
