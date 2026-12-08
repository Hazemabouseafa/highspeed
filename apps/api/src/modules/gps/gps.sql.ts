import { Injectable } from '@nestjs/common';
import type { GpsSource, LocationFreshness, Prisma } from '@prisma/client';

type RawCapableTx = Prisma.TransactionClient & {
  $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>;
  $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
};

export interface InsertGpsPositionSqlParams {
  vehicleId: string;
  deviceId: string;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  source: GpsSource;
  freshnessAtIngest: LocationFreshness;
  isSpikeFlagged: boolean;
  rawPayloadHash: string | null;
  recordedAt: Date;
  receivedAt: Date;
}

export interface UpdateVehicleLatestPositionSqlParams {
  vehicleId: string;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  recordedAt: Date;
  receivedAt: Date;
  locationFreshness: LocationFreshness;
}

@Injectable()
export class GpsSqlRepository {
  /**
   * Inserts a `gps_positions` row with parameterized PostGIS `geography(Point, 4326)` geometry.
   */
  async insertGpsPosition(
    tx: Prisma.TransactionClient,
    params: InsertGpsPositionSqlParams,
  ): Promise<string> {
    const rawTx = tx as RawCapableTx;

    const rows = await rawTx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "gps_positions" (
        "vehicle_id",
        "device_id",
        "latitude",
        "longitude",
        "point",
        "speed_kmh",
        "heading_deg",
        "source",
        "freshness_at_ingest",
        "is_spike_flagged",
        "raw_payload_hash",
        "recorded_at",
        "received_at"
      ) VALUES (
        ${params.vehicleId}::uuid,
        ${params.deviceId}::uuid,
        ${params.latitude}::double precision,
        ${params.longitude}::double precision,
        ST_SetSRID(ST_MakePoint(${params.longitude}::double precision, ${params.latitude}::double precision), 4326)::geography,
        ${params.speedKmh}::double precision,
        ${params.headingDeg}::double precision,
        CAST(${params.source} AS "gps_source"),
        CAST(${params.freshnessAtIngest} AS "location_freshness"),
        ${params.isSpikeFlagged},
        ${params.rawPayloadHash},
        ${params.recordedAt}::timestamptz,
        ${params.receivedAt}::timestamptz
      )
      RETURNING "id"
    `;

    const insertedId = rows[0]?.id;
    if (!insertedId) {
      throw new Error('Failed to retrieve inserted gps_positions id');
    }
    return insertedId;
  }

  /**
   * Updates `vehicles` latest GPS snapshot and PostGIS `last_point` monotonically (never regressing `last_gps_recorded_at`).
   */
  async updateVehicleLatestPosition(
    tx: Prisma.TransactionClient,
    params: UpdateVehicleLatestPositionSqlParams,
  ): Promise<number> {
    const rawTx = tx as RawCapableTx;

    return rawTx.$executeRaw`
      UPDATE "vehicles"
      SET
        "last_latitude" = ${params.latitude}::double precision,
        "last_longitude" = ${params.longitude}::double precision,
        "last_point" = ST_SetSRID(ST_MakePoint(${params.longitude}::double precision, ${params.latitude}::double precision), 4326)::geography,
        "last_speed_kmh" = ${params.speedKmh}::double precision,
        "last_heading_deg" = ${params.headingDeg}::double precision,
        "last_gps_recorded_at" = ${params.recordedAt}::timestamptz,
        "last_gps_received_at" = ${params.receivedAt}::timestamptz,
        "location_freshness" = CAST(${params.locationFreshness} AS "location_freshness"),
        "updated_at" = NOW()
      WHERE "id" = ${params.vehicleId}::uuid
        AND ("last_gps_recorded_at" IS NULL OR "last_gps_recorded_at" < ${params.recordedAt}::timestamptz)
    `;
  }
}
