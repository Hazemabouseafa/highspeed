import {
  normalizeAndClassifyGpsFix,
  type FreshnessThresholds,
  type GpsProviderAdapter,
  type GpsProviderCapabilities,
  type NormalizedGpsPosition,
  type PreviousGpsReference,
  type RawVendorPosition,
} from '@smart-fleet/shared/contracts/gps';
import { GpsErrorCode, type LocationFreshness } from '@smart-fleet/shared/enums';
import { withTransaction, type SqlClient, type SqlPool } from '../common/db';
import {
  publishRealtimeEvent,
  writeVehicleSnapshotCache,
  type WorkerRedisClient,
} from '../common/events';
import type { WorkerLogger } from '../common/logger';
import { redactSensitiveText } from '../common/redact';
import { WorkerGpsProviderError } from '../providers/worker-gps-provider';
import type { CircuitBreaker, CircuitState } from '../resilience/circuit-breaker';
import type { TokenBucketRateLimiter } from '../resilience/rate-limiter';
import { loadGpsFreshnessThresholds } from './gps-thresholds';

export interface GpsPollJobOptions {
  db: SqlPool;
  redis?: WorkerRedisClient | null;
  provider: GpsProviderAdapter;
  rateLimiter: TokenBucketRateLimiter;
  circuitBreaker: CircuitBreaker;
  externalDeviceIds?: string[];
  nowUtc?: Date;
  extraSecrets?: readonly (string | null | undefined)[];
  logger?: WorkerLogger;
}

export interface GpsOutageRecord {
  id: string;
  providerKey: string;
  errorCode: string;
  circuitState: string;
  consecutiveFailures: number;
  message: string;
  startedAt: string;
  resolvedAt: string | null;
}

export interface GpsPollJobResult {
  ok: boolean;
  providerKey: string;
  fetchedCount: number;
  ingested: number;
  rejected: number;
  spikesFlagged: number;
  skippedOldTimestamp: number;
  unlinked: number;
  resolvedOutagesCount: number;
  circuitState: CircuitState;
  errorCode?: string;
  message?: string;
  retryAfterMs?: number;
  outage: GpsOutageRecord | null;
}

interface DeviceLookupRow {
  id: string;
  external_device_id: string;
  vehicle_id: string | null;
  is_active: boolean;
  [column: string]: unknown;
}

interface VehicleSnapshotRow {
  id: string;
  status: string;
  archived_at: Date | null;
  last_latitude: number | null;
  last_longitude: number | null;
  last_gps_recorded_at: Date | null;
  location_freshness: string;
  [column: string]: unknown;
}

interface OutageRow {
  id: string;
  provider_key: string;
  error_code: string;
  circuit_state: string;
  consecutive_failures: number;
  message: string;
  started_at: Date | string;
  resolved_at: Date | string | null;
  [column: string]: unknown;
}

function toIso(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function toDateOrNull(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function extractProviderErrorCode(error: unknown): string {
  if (error instanceof WorkerGpsProviderError) {
    return error.errorCode;
  }
  if (
    error &&
    typeof error === 'object' &&
    'errorCode' in error &&
    typeof error.errorCode === 'string'
  ) {
    return error.errorCode;
  }
  return GpsErrorCode.GPS_PROVIDER_UNAVAILABLE;
}

function buildFailedPollResult(params: {
  providerKey: string;
  circuitState: CircuitState;
  errorCode: string;
  message: string;
  retryAfterMs?: number;
  outage?: GpsOutageRecord | null;
}): GpsPollJobResult {
  return {
    ok: false,
    providerKey: params.providerKey,
    fetchedCount: 0,
    ingested: 0,
    rejected: 0,
    spikesFlagged: 0,
    skippedOldTimestamp: 0,
    unlinked: 0,
    resolvedOutagesCount: 0,
    circuitState: params.circuitState,
    errorCode: params.errorCode,
    message: params.message,
    ...(params.retryAfterMs !== undefined ? { retryAfterMs: params.retryAfterMs } : {}),
    outage: params.outage ?? null,
  };
}

type SingleIngestOutcome =
  | {
      accepted: true;
      isSpikeFlagged: boolean;
      position: NormalizedGpsPosition;
      status: 'INGESTED' | 'SPIKE_FLAGGED';
    }
  | {
      accepted: false;
      isSpikeFlagged: false;
      status:
        | 'DEVICE_UNLINKED'
        | 'DEVICE_INACTIVE'
        | 'VEHICLE_ARCHIVED'
        | 'REJECTED_INVALID'
        | 'STALE_TIMESTAMP_IGNORED'
        | 'DEVICE_REBOUND';
    };

async function ingestSinglePositionInTx(
  tx: SqlClient,
  deviceId: string,
  expectedVehicleId: string,
  raw: RawVendorPosition,
  nowUtc: Date,
  thresholds: FreshnessThresholds,
): Promise<{ kind: 'DONE'; outcome: SingleIngestOutcome } | { kind: 'RETRY_REBOUND'; nextVehicleId: string }> {
  await tx.query('SELECT "id" FROM "vehicles" WHERE "id" = $1::uuid FOR UPDATE', [expectedVehicleId]);
  await tx.query('SELECT "id" FROM "gps_devices" WHERE "id" = $1::uuid FOR UPDATE', [deviceId]);

  const devRes = await tx.query<{ id: string; is_active: boolean; vehicle_id: string | null }>(
    'SELECT "id", "is_active", "vehicle_id" FROM "gps_devices" WHERE "id" = $1::uuid',
    [deviceId],
  );
  const device = devRes.rows[0];
  if (!device || !device.vehicle_id) {
    return { kind: 'DONE', outcome: { accepted: false, isSpikeFlagged: false, status: 'DEVICE_UNLINKED' } };
  }
  if (!device.is_active) {
    return { kind: 'DONE', outcome: { accepted: false, isSpikeFlagged: false, status: 'DEVICE_INACTIVE' } };
  }
  if (device.vehicle_id !== expectedVehicleId) {
    return { kind: 'RETRY_REBOUND', nextVehicleId: device.vehicle_id };
  }

  const vehRes = await tx.query<VehicleSnapshotRow>(
    `SELECT "id", "status"::text AS "status", "archived_at", "last_latitude", "last_longitude", "last_gps_recorded_at", "location_freshness"::text AS "location_freshness"
     FROM "vehicles"
     WHERE "id" = $1::uuid`,
    [device.vehicle_id],
  );
  const vehicle = vehRes.rows[0];
  if (!vehicle || vehicle.status === 'ARCHIVED' || vehicle.archived_at !== null) {
    return { kind: 'DONE', outcome: { accepted: false, isSpikeFlagged: false, status: 'VEHICLE_ARCHIVED' } };
  }

  const lastRecordedAt = toDateOrNull(vehicle.last_gps_recorded_at);
  const previousPosition: PreviousGpsReference | null =
    vehicle.last_latitude !== null && vehicle.last_longitude !== null && lastRecordedAt !== null
      ? {
          latitude: vehicle.last_latitude,
          longitude: vehicle.last_longitude,
          recordedAt: lastRecordedAt,
        }
      : null;

  const normalized = normalizeAndClassifyGpsFix(raw, vehicle.id, device.id, nowUtc, {
    ...thresholds,
    previousPosition,
  });

  if (!normalized.ok) {
    return { kind: 'DONE', outcome: { accepted: false, isSpikeFlagged: false, status: 'REJECTED_INVALID' } };
  }

  if (lastRecordedAt && normalized.position.recordedAt.getTime() <= lastRecordedAt.getTime()) {
    return {
      kind: 'DONE',
      outcome: { accepted: false, isSpikeFlagged: false, status: 'STALE_TIMESTAMP_IGNORED' },
    };
  }

  const isSpikeFlagged = normalized.flags.includes('TELEPORTATION_SPIKE');

  await tx.query<{ id: string }>(
    `INSERT INTO "gps_positions" (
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
      $1::uuid,
      $2::uuid,
      $3::double precision,
      $4::double precision,
      ST_SetSRID(ST_MakePoint($4::double precision, $3::double precision), 4326)::geography,
      $5::double precision,
      $6::double precision,
      CAST($7 AS "gps_source"),
      CAST($8 AS "location_freshness"),
      $9,
      $10,
      $11::timestamptz,
      $12::timestamptz
    )
    RETURNING "id"`,
    [
      vehicle.id,
      device.id,
      normalized.position.latitude,
      normalized.position.longitude,
      normalized.position.speed,
      normalized.position.heading,
      normalized.position.source,
      normalized.position.locationFreshness,
      isSpikeFlagged,
      normalized.position.rawPayloadHash ?? null,
      normalized.position.recordedAt,
      normalized.position.receivedAt,
    ],
  );

  if (!isSpikeFlagged) {
    await tx.query(
      `UPDATE "vehicles"
       SET
         "last_latitude" = $2::double precision,
         "last_longitude" = $3::double precision,
         "last_point" = ST_SetSRID(ST_MakePoint($3::double precision, $2::double precision), 4326)::geography,
         "last_speed_kmh" = $4::double precision,
         "last_heading_deg" = $5::double precision,
         "last_gps_recorded_at" = $6::timestamptz,
         "last_gps_received_at" = $7::timestamptz,
         "location_freshness" = CAST($8 AS "location_freshness"),
         "position_source" = CAST($9 AS "gps_source"),
         "updated_at" = NOW()
       WHERE "id" = $1::uuid
         AND ("last_gps_recorded_at" IS NULL OR "last_gps_recorded_at" < $6::timestamptz)`,
      [
        vehicle.id,
        normalized.position.latitude,
        normalized.position.longitude,
        normalized.position.speed,
        normalized.position.heading,
        normalized.position.recordedAt,
        normalized.position.receivedAt,
        normalized.position.locationFreshness,
        normalized.position.source,
      ],
    );

    await tx.query(
      `UPDATE "gps_devices"
       SET
         "last_seen_at" = $2::timestamptz,
         "last_freshness" = CAST($3 AS "location_freshness"),
         "updated_at" = NOW()
       WHERE "id" = $1::uuid
         AND ("last_seen_at" IS NULL OR "last_seen_at" < $2::timestamptz)`,
      [
        device.id,
        normalized.position.recordedAt,
        normalized.position.locationFreshness,
      ],
    );
  }

  return {
    kind: 'DONE',
    outcome: {
      accepted: true,
      isSpikeFlagged,
      position: normalized.position,
      status: isSpikeFlagged ? 'SPIKE_FLAGGED' : 'INGESTED',
    },
  };
}

async function ingestSinglePosition(
  db: SqlPool,
  redis: WorkerRedisClient | null | undefined,
  providerKey: string,
  raw: RawVendorPosition,
  nowUtc: Date,
  thresholds: FreshnessThresholds,
  logger?: WorkerLogger,
): Promise<SingleIngestOutcome> {
  const lookup = await db.query<DeviceLookupRow>(
    `SELECT "id", "external_device_id", "vehicle_id", "is_active"
     FROM "gps_devices"
     WHERE "provider_key" = $1 AND "external_device_id" = $2
     LIMIT 1`,
    [providerKey, raw.externalDeviceId],
  );
  const dev = lookup.rows[0];
  if (!dev || !dev.vehicle_id) {
    return { accepted: false, isSpikeFlagged: false, status: 'DEVICE_UNLINKED' };
  }
  if (!dev.is_active) {
    return { accepted: false, isSpikeFlagged: false, status: 'DEVICE_INACTIVE' };
  }

  let targetVehicleId = dev.vehicle_id;
  let finalOutcome: SingleIngestOutcome = {
    accepted: false,
    isSpikeFlagged: false,
    status: 'DEVICE_REBOUND',
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const step = await withTransaction(db, (tx) =>
      ingestSinglePositionInTx(tx, dev.id, targetVehicleId, raw, nowUtc, thresholds),
    );
    if (step.kind === 'DONE') {
      finalOutcome = step.outcome;
      break;
    }
    targetVehicleId = step.nextVehicleId;
  }

  if (finalOutcome.accepted) {
    const pos = finalOutcome.position;
    if (!finalOutcome.isSpikeFlagged) {
      await writeVehicleSnapshotCache(
        redis,
        {
          vehicleId: pos.vehicleId,
          deviceId: pos.deviceId,
          externalDeviceId: pos.externalDeviceId ?? null,
          latitude: pos.latitude,
          longitude: pos.longitude,
          speedKmh: pos.speed,
          headingDeg: pos.heading,
          locationFreshness: pos.locationFreshness as LocationFreshness,
          source: pos.source,
          recordedAt: pos.recordedAt.toISOString(),
          receivedAt: pos.receivedAt.toISOString(),
        },
        logger,
      );
    }

    await publishRealtimeEvent(
      redis,
      {
        type: 'gps.position.updated',
        vehicleId: pos.vehicleId,
        deviceId: pos.deviceId,
        externalDeviceId: pos.externalDeviceId ?? null,
        latitude: pos.latitude,
        longitude: pos.longitude,
        speedKmh: pos.speed,
        headingDeg: pos.heading,
        locationFreshness: pos.locationFreshness as LocationFreshness,
        source: pos.source,
        isSpikeFlagged: finalOutcome.isSpikeFlagged,
        recordedAt: pos.recordedAt.toISOString(),
        receivedAt: pos.receivedAt.toISOString(),
      },
      logger,
    );
  }

  return finalOutcome;
}

async function resolveOpenOutages(
  db: SqlPool,
  redis: WorkerRedisClient | null | undefined,
  providerKey: string,
  nowUtc: Date,
  logger?: WorkerLogger,
): Promise<number> {
  const res = await db.query<{ id: string; error_code: string }>(
    `UPDATE "gps_provider_outages"
     SET "resolved_at" = $2::timestamptz, "circuit_state" = 'CLOSED'
     WHERE "provider_key" = $1 AND "resolved_at" IS NULL
     RETURNING "id", "error_code"`,
    [providerKey, nowUtc],
  );

  for (const row of res.rows) {
    await publishRealtimeEvent(
      redis,
      {
        type: 'gps.outage.resolved',
        providerKey,
        outageId: row.id,
        errorCode: row.error_code,
        circuitState: 'CLOSED',
        consecutiveFailures: 0,
        message: 'GPS provider outage resolved',
        timestampUtc: nowUtc.toISOString(),
      },
      logger,
    );
  }

  return res.rowCount ?? res.rows.length;
}

async function recordOutageFailure(
  db: SqlPool,
  redis: WorkerRedisClient | null | undefined,
  providerKey: string,
  errorCode: string,
  circuitState: CircuitState,
  sanitizedMessage: string,
  nowUtc: Date,
  logger?: WorkerLogger,
): Promise<GpsOutageRecord> {
  const openRes = await db.query<{ id: string; consecutive_failures: number; error_code: string }>(
    `SELECT "id", "consecutive_failures", "error_code"
     FROM "gps_provider_outages"
     WHERE "provider_key" = $1 AND "resolved_at" IS NULL
     ORDER BY "started_at" DESC
     LIMIT 1`,
    [providerKey],
  );

  const existing = openRes.rows[0];
  const persistedCircuitState = circuitState === 'OPEN' ? 'OPEN' : 'CLOSED';

  if (existing) {
    const nextFailures = existing.consecutive_failures + 1;
    const updRes = await db.query<OutageRow>(
      `UPDATE "gps_provider_outages"
       SET
         "error_code" = $2,
         "circuit_state" = $3,
         "consecutive_failures" = $4,
         "message" = $5
       WHERE "id" = $1::uuid
       RETURNING "id", "provider_key", "error_code", "circuit_state", "consecutive_failures", "message", "started_at", "resolved_at"`,
      [
        existing.id,
        errorCode.slice(0, 64),
        persistedCircuitState,
        nextFailures,
        sanitizedMessage.slice(0, 500),
      ],
    );
    const row = updRes.rows[0]!;
    const record: GpsOutageRecord = {
      id: row.id,
      providerKey: row.provider_key,
      errorCode: row.error_code,
      circuitState: row.circuit_state,
      consecutiveFailures: Number(row.consecutive_failures),
      message: row.message,
      startedAt: toIso(row.started_at),
      resolvedAt: row.resolved_at ? toIso(row.resolved_at) : null,
    };

    await publishRealtimeEvent(
      redis,
      {
        type: 'gps.outage.updated',
        providerKey,
        outageId: record.id,
        errorCode: record.errorCode,
        circuitState: record.circuitState,
        consecutiveFailures: record.consecutiveFailures,
        message: record.message,
        timestampUtc: nowUtc.toISOString(),
      },
      logger,
    );
    return record;
  }

  const insRes = await db.query<OutageRow>(
    `INSERT INTO "gps_provider_outages" (
       "provider_key",
       "error_code",
       "circuit_state",
       "consecutive_failures",
       "message",
       "started_at"
     ) VALUES ($1, $2, $3, $4, $5, $6::timestamptz)
     RETURNING "id", "provider_key", "error_code", "circuit_state", "consecutive_failures", "message", "started_at", "resolved_at"`,
    [
      providerKey,
      errorCode.slice(0, 64),
      persistedCircuitState,
      1,
      sanitizedMessage.slice(0, 500),
      nowUtc,
    ],
  );
  const row = insRes.rows[0]!;
  const record: GpsOutageRecord = {
    id: row.id,
    providerKey: row.provider_key,
    errorCode: row.error_code,
    circuitState: row.circuit_state,
    consecutiveFailures: Number(row.consecutive_failures),
    message: row.message,
    startedAt: toIso(row.started_at),
    resolvedAt: row.resolved_at ? toIso(row.resolved_at) : null,
  };

  await publishRealtimeEvent(
    redis,
    {
      type: 'gps.outage.opened',
      providerKey,
      outageId: record.id,
      errorCode: record.errorCode,
      circuitState: record.circuitState,
      consecutiveFailures: record.consecutiveFailures,
      message: record.message,
      timestampUtc: nowUtc.toISOString(),
    },
    logger,
  );

  return record;
}

export async function runGpsPollJob(options: GpsPollJobOptions): Promise<GpsPollJobResult> {
  const {
    db,
    redis,
    provider,
    rateLimiter,
    circuitBreaker,
    nowUtc = new Date(),
    extraSecrets,
    logger,
  } = options;

  if (provider.providerKey === 'manual') {
    return buildFailedPollResult({
      providerKey: provider.providerKey,
      circuitState: circuitBreaker.getSnapshot().state,
      errorCode: GpsErrorCode.GPS_PROVIDER_MANUAL_MODE,
      message: 'GPS_PROVIDER=manual skips external polling jobs.',
    });
  }

  const circuitCheck = circuitBreaker.canExecute();
  if (!circuitCheck.allowed) {
    return buildFailedPollResult({
      providerKey: provider.providerKey,
      circuitState: circuitCheck.state,
      errorCode: GpsErrorCode.GPS_CIRCUIT_OPEN,
      message: 'GPS provider circuit breaker is open',
      retryAfterMs: circuitCheck.retryAfterMs,
    });
  }

  const rateCheck = rateLimiter.tryConsume(1);
  if (!rateCheck.allowed) {
    circuitBreaker.releaseHalfOpenProbe();
    return buildFailedPollResult({
      providerKey: provider.providerKey,
      circuitState: circuitBreaker.getSnapshot().state,
      errorCode: GpsErrorCode.GPS_PROVIDER_RATE_LIMITED,
      message: 'GPS provider token-bucket quota exhausted',
      retryAfterMs: rateCheck.retryAfterMs,
    });
  }

  let capabilities: GpsProviderCapabilities;
  try {
    capabilities = provider.getCapabilities();
  } catch (error) {
    circuitBreaker.releaseHalfOpenProbe();
    const errorCode = extractProviderErrorCode(error);
    const rawMsg =
      error instanceof Error ? error.message : 'GPS provider capabilities lookup failed';
    const sanitizedMsg = redactSensitiveText(rawMsg, extraSecrets).slice(0, 500);
    logger?.error(`GPS provider getCapabilities failed: ${sanitizedMsg}`);
    return buildFailedPollResult({
      providerKey: provider.providerKey,
      circuitState: circuitBreaker.getSnapshot().state,
      errorCode,
      message: sanitizedMsg,
    });
  }

  let targetDeviceIds = options.externalDeviceIds ?? [];
  if (targetDeviceIds.length === 0) {
    try {
      const devicesRes = await db.query<{ external_device_id: string }>(
        `SELECT d."external_device_id"
         FROM "gps_devices" d
         INNER JOIN "vehicles" v ON v."id" = d."vehicle_id"
         WHERE d."provider_key" = $1
           AND d."is_active" = true
           AND d."vehicle_id" IS NOT NULL
           AND v."status" <> 'ARCHIVED'::"vehicle_status"
           AND v."archived_at" IS NULL
         ORDER BY d."id" ASC`,
        [provider.providerKey],
      );
      targetDeviceIds = devicesRes.rows.map((r) => r.external_device_id);
    } catch (error) {
      circuitBreaker.releaseHalfOpenProbe();
      const rawMsg = error instanceof Error ? error.message : 'GPS poll device lookup failed';
      logger?.error(
        `GPS poll local DB device lookup failed: ${redactSensitiveText(rawMsg, extraSecrets).slice(0, 500)}`,
      );
      throw error;
    }
  }

  let rawPositions: RawVendorPosition[];
  try {
    await provider.authenticate();
    rawPositions = await provider.fetchLatestPositions(
      targetDeviceIds.length > 0 ? targetDeviceIds : undefined,
    );
    circuitBreaker.recordSuccess();
  } catch (error) {
    if (error instanceof WorkerGpsProviderError && error.retryAfterSeconds) {
      rateLimiter.applyRetryAfter(error.retryAfterSeconds);
    }

    const errorCode = extractProviderErrorCode(error);
    const rawMsg = error instanceof Error ? error.message : 'GPS poll failed';
    const sanitizedMsg = redactSensitiveText(rawMsg, extraSecrets).slice(0, 500);
    const cbSnapshot = circuitBreaker.recordFailure(error, errorCode);

    const outage = await recordOutageFailure(
      db,
      redis,
      provider.providerKey,
      errorCode,
      cbSnapshot.state,
      cbSnapshot.lastErrorMessage ?? sanitizedMsg,
      nowUtc,
      logger,
    );

    return buildFailedPollResult({
      providerKey: provider.providerKey,
      circuitState: cbSnapshot.state,
      errorCode,
      message: outage.message,
      outage,
    });
  }

  try {
    const thresholds = await loadGpsFreshnessThresholds(
      db,
      capabilities.recommendedPollIntervalSeconds,
    );

    let ingested = 0;
    let rejected = 0;
    let spikesFlagged = 0;
    let skippedOldTimestamp = 0;
    let unlinked = 0;

    for (const raw of rawPositions) {
      const outcome = await ingestSinglePosition(
        db,
        redis,
        provider.providerKey,
        raw,
        nowUtc,
        thresholds,
        logger,
      );
      if (outcome.accepted) {
        ingested += 1;
        if (outcome.isSpikeFlagged) {
          spikesFlagged += 1;
        }
      } else if (outcome.status === 'STALE_TIMESTAMP_IGNORED') {
        skippedOldTimestamp += 1;
      } else if (outcome.status === 'DEVICE_UNLINKED' || outcome.status === 'DEVICE_INACTIVE') {
        unlinked += 1;
        rejected += 1;
      } else {
        rejected += 1;
      }
    }

    const resolvedOutagesCount = await resolveOpenOutages(
      db,
      redis,
      provider.providerKey,
      nowUtc,
      logger,
    );

    return {
      ok: true,
      providerKey: provider.providerKey,
      fetchedCount: rawPositions.length,
      ingested,
      rejected,
      spikesFlagged,
      skippedOldTimestamp,
      unlinked,
      resolvedOutagesCount,
      circuitState: 'CLOSED',
      outage: null,
    };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : 'GPS poll local ingestion failed';
    logger?.error(
      `GPS poll local DB ingestion failed after provider fetch: ${redactSensitiveText(rawMsg, extraSecrets).slice(0, 500)}`,
    );
    throw error;
  }
}
