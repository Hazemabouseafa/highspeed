import { classifyLocationFreshness } from '@smart-fleet/shared/contracts/gps';
import { LocationFreshness, isManualGpsSource, type GpsSource } from '@smart-fleet/shared/enums';
import { withTransaction, type SqlPool } from '../common/db';
import {
  publishRealtimeEvent,
  updateCachedVehicleFreshness,
  type WorkerRedisClient,
} from '../common/events';
import type { WorkerLogger } from '../common/logger';
import { loadGpsFreshnessThresholds } from './gps-thresholds';

export interface GpsStalenessSweepOptions {
  db: SqlPool;
  redis?: WorkerRedisClient | null;
  nowUtc?: Date;
  pollIntervalSeconds?: number;
  logger?: WorkerLogger;
}

export interface GpsStalenessTransition {
  vehicleId: string;
  deviceId: string | null;
  previousFreshness: LocationFreshness;
  nextFreshness: LocationFreshness;
}

export interface GpsStalenessSweepResult {
  evaluated: number;
  transitionedToLive: number;
  transitionedToStale: number;
  transitionedToOffline: number;
  transitionedToUnknown: number;
  transitions: GpsStalenessTransition[];
}

interface VehicleSweepRow {
  vehicle_id: string;
  last_gps_recorded_at: Date | string | null;
  location_freshness: LocationFreshness;
  position_source?: GpsSource | string | null;
  device_id: string | null;
  device_last_freshness: LocationFreshness | null;
  [column: string]: unknown;
}

function toDateOrNull(val: Date | string | null | undefined): Date | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val;
  const parsed = new Date(val);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function runGpsStalenessSweepJob(
  options: GpsStalenessSweepOptions,
): Promise<GpsStalenessSweepResult> {
  const { db, redis, nowUtc = new Date(), pollIntervalSeconds, logger } = options;
  const thresholds = await loadGpsFreshnessThresholds(db, pollIntervalSeconds);

  const rowsRes = await db.query<VehicleSweepRow>(
    `SELECT
       v."id" AS "vehicle_id",
       v."last_gps_recorded_at",
       v."location_freshness"::text AS "location_freshness",
       v."position_source"::text AS "position_source",
       d."id" AS "device_id",
       d."last_freshness"::text AS "device_last_freshness"
     FROM "vehicles" v
     LEFT JOIN "gps_devices" d ON d."vehicle_id" = v."id"
     WHERE v."status" <> 'ARCHIVED'::"vehicle_status"
       AND v."archived_at" IS NULL
       AND COALESCE(v."position_source"::text, '') NOT IN ('MANUAL_ADMIN', 'MANUAL_DRIVER')
     ORDER BY v."id" ASC`,
  );

  const transitions: GpsStalenessTransition[] = [];
  let transitionedToLive = 0;
  let transitionedToStale = 0;
  let transitionedToOffline = 0;
  let transitionedToUnknown = 0;

  for (const row of rowsRes.rows) {
    if (isManualGpsSource(row.position_source)) {
      continue;
    }

    const lastRecordedAt = toDateOrNull(row.last_gps_recorded_at);
    const computed = classifyLocationFreshness(
      lastRecordedAt,
      nowUtc,
      thresholds,
      false,
      (row.position_source ?? null) as GpsSource | null,
    );
    const targetFreshness: LocationFreshness =
      row.location_freshness === LocationFreshness.OFFLINE &&
      computed !== LocationFreshness.UNKNOWN
        ? LocationFreshness.OFFLINE
        : computed;

    const vehicleChanged = targetFreshness !== row.location_freshness;
    const deviceChanged = Boolean(
      row.device_id && row.device_last_freshness !== targetFreshness,
    );

    if (!vehicleChanged && !deviceChanged) {
      continue;
    }

    const applied = await withTransaction(db, async (tx) => {
      await tx.query('SELECT "id" FROM "vehicles" WHERE "id" = $1::uuid FOR UPDATE', [
        row.vehicle_id,
      ]);
      if (row.device_id) {
        await tx.query('SELECT "id" FROM "gps_devices" WHERE "id" = $1::uuid FOR UPDATE', [
          row.device_id,
        ]);
      }

      if (vehicleChanged) {
        const updVeh = await tx.query(
          `UPDATE "vehicles"
           SET "location_freshness" = CAST($2 AS "location_freshness"), "updated_at" = NOW()
           WHERE "id" = $1::uuid
             AND "location_freshness" = CAST($3 AS "location_freshness")
             AND ("last_gps_recorded_at" IS NOT DISTINCT FROM $4::timestamptz)
             AND "status" <> 'ARCHIVED'::"vehicle_status"
             AND "archived_at" IS NULL
             AND COALESCE("position_source"::text, '') NOT IN ('MANUAL_ADMIN', 'MANUAL_DRIVER')`,
          [row.vehicle_id, targetFreshness, row.location_freshness, lastRecordedAt],
        );
        if ((updVeh.rowCount ?? 0) === 0) {
          return false;
        }
      } else {
        const checkVeh = await tx.query<{
          last_gps_recorded_at: Date | string | null;
          location_freshness: string;
          position_source: string | null;
          status: string;
          archived_at: Date | null;
        }>(
          `SELECT "last_gps_recorded_at", "location_freshness"::text AS "location_freshness", "position_source"::text AS "position_source", "status"::text AS "status", "archived_at"
           FROM "vehicles"
           WHERE "id" = $1::uuid`,
          [row.vehicle_id],
        );
        const current = checkVeh.rows[0];
        const curRecordedMs = toDateOrNull(current?.last_gps_recorded_at)?.getTime() ?? null;
        const snapRecordedMs = lastRecordedAt?.getTime() ?? null;
        if (
          !current ||
          current.status === 'ARCHIVED' ||
          current.archived_at !== null ||
          isManualGpsSource(current.position_source) ||
          current.location_freshness !== row.location_freshness ||
          curRecordedMs !== snapRecordedMs
        ) {
          return false;
        }
      }

      if (deviceChanged && row.device_id) {
        await tx.query(
          `UPDATE "gps_devices"
           SET "last_freshness" = CAST($2 AS "location_freshness"), "updated_at" = NOW()
           WHERE "id" = $1::uuid
             AND "vehicle_id" = $3::uuid
             AND "last_freshness" = CAST($4 AS "location_freshness")`,
          [row.device_id, targetFreshness, row.vehicle_id, row.device_last_freshness],
        );
      }

      return true;
    });

    if (!applied) {
      continue;
    }

    if (vehicleChanged) {
      await updateCachedVehicleFreshness(
        redis,
        row.vehicle_id,
        targetFreshness,
        lastRecordedAt,
        logger,
      );

      if (targetFreshness === LocationFreshness.LIVE) transitionedToLive += 1;
      else if (targetFreshness === LocationFreshness.STALE) transitionedToStale += 1;
      else if (targetFreshness === LocationFreshness.OFFLINE) transitionedToOffline += 1;
      else transitionedToUnknown += 1;

      transitions.push({
        vehicleId: row.vehicle_id,
        deviceId: row.device_id,
        previousFreshness: row.location_freshness,
        nextFreshness: targetFreshness,
      });

      await publishRealtimeEvent(
        redis,
        {
          type: 'gps.freshness.changed',
          vehicleId: row.vehicle_id,
          deviceId: row.device_id,
          previousFreshness: row.location_freshness,
          nextFreshness: targetFreshness,
          lastGpsRecordedAt: lastRecordedAt ? lastRecordedAt.toISOString() : null,
          evaluatedAt: nowUtc.toISOString(),
        },
        logger,
      );
    }
  }

  return {
    evaluated: rowsRes.rows.length,
    transitionedToLive,
    transitionedToStale,
    transitionedToOffline,
    transitionedToUnknown,
    transitions,
  };
}
