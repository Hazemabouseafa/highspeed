import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GpsErrorCode, GpsSource, LocationFreshness } from '@smart-fleet/shared/enums';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueryResultRow, SqlPool, SqlPoolClient, SqlQueryResult } from '../src/common/db';
import { REDIS_GPS_LATEST_KEY_PREFIX, REDIS_REALTIME_CHANNEL } from '../src/common/events';
import { validateWorkerEnv } from '../src/config/env';
import { WorkerHealthServer, touchHeartbeat } from '../src/health';
import { runExpirySweepJob } from '../src/jobs/expiry-sweep.processor';
import { runFixedTripSchedulerJob } from '../src/jobs/fixed-trip-scheduler.processor';
import { runGpsPollJob } from '../src/jobs/gps-poll.processor';
import { runGpsRetentionPrunerJob } from '../src/jobs/gps-retention-pruner.processor';
import { runGpsStalenessSweepJob } from '../src/jobs/gps-staleness-sweep.processor';
import { WorkerITrackGpsAdapter } from '../src/providers/itrack-gps.adapter';
import { WorkerMockGpsAdapter } from '../src/providers/mock-gps.adapter';
import { CircuitBreaker } from '../src/resilience/circuit-breaker';
import { TokenBucketRateLimiter } from '../src/resilience/rate-limiter';
import { WORKER_QUEUE_NAMES, bootstrapWorker, buildWorkerSchedules } from '../src/worker.runtime';

interface RecordedQuery {
  sql: string;
  params: readonly unknown[];
}

function createMockSqlPool(
  handler: (sql: string, params: readonly unknown[], isTx: boolean) => SqlQueryResult,
): { pool: SqlPool; queries: RecordedQuery[]; txCount: { value: number } } {
  const queries: RecordedQuery[] = [];
  const txCount = { value: 0 };

  const runQuery = async <T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params: readonly unknown[] = [],
    isTx = false,
  ): Promise<SqlQueryResult<T>> => {
    queries.push({ sql, params });
    return handler(sql, params, isTx) as SqlQueryResult<T>;
  };

  const pool: SqlPool = {
    query: <T extends QueryResultRow = QueryResultRow>(
      sql: string,
      params: readonly unknown[] = [],
    ) => runQuery<T>(sql, params, false),
    connect: async (): Promise<SqlPoolClient> => ({
      query: async <T extends QueryResultRow = QueryResultRow>(
        sql: string,
        params: readonly unknown[] = [],
      ) => {
        if (sql === 'BEGIN') {
          txCount.value += 1;
          return { rows: [], rowCount: 0 } as SqlQueryResult<T>;
        }
        if (sql === 'COMMIT' || sql === 'ROLLBACK') {
          return { rows: [], rowCount: 0 } as SqlQueryResult<T>;
        }
        return runQuery<T>(sql, params, true);
      },
      release: () => undefined,
    }),
    end: async () => undefined,
  };

  return { pool, queries, txCount };
}

function createMockRedis() {
  const kv = new Map<string, string>();
  const published: Array<{ channel: string; payload: Record<string, unknown> }> = [];

  return {
    kv,
    published,
    client: {
      status: 'ready',
      get: vi.fn(async (key: string) => kv.get(key) ?? null),
      set: vi.fn(async (key: string, value: string, _mode?: string, _ttl?: number) => {
        kv.set(key, value);
        return 'OK';
      }),
      publish: vi.fn(async (channel: string, message: string) => {
        published.push({ channel, payload: JSON.parse(message) as Record<string, unknown> });
        return 1;
      }),
    },
  };
}

describe('Task 3.2 — @smart-fleet/worker Env & Production Guards', () => {
  it('validates development defaults and rejects unsafe production configurations', () => {
    const devEnv = validateWorkerEnv({ NODE_ENV: 'development' });
    expect(devEnv.gpsProvider).toBe('mock');
    expect(devEnv.appTimezone).toBe('Africa/Cairo');
    expect(devEnv.defaultCurrency).toBe('EGP');
    expect(devEnv.gpsHistoryRetentionDays).toBe(90);
    expect(devEnv.workerHeartbeatFile).toBe('/tmp/worker-heartbeat');
    expect(devEnv.workerHealthPort).toBe(4001);

    // Production forbids GPS_PROVIDER=mock unless explicit flag is set
    expect(() =>
      validateWorkerEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://fleet_prod:StrongPass123!@postgres:5432/smart_fleet_prod',
        REDIS_URL: 'redis://:StrongRedisPass123!@redis:6379',
        GPS_PROVIDER: 'mock',
      }),
    ).toThrow(/GPS_PROVIDER=mock/i);

    // Production forbids placeholder credentials
    expect(() =>
      validateWorkerEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://fleet:fleet_dev_password@postgres:5432/smart_fleet',
        REDIS_URL: 'redis://:StrongRedisPass123!@redis:6379',
        GPS_PROVIDER: 'itrack',
      }),
    ).toThrow(/DATABASE_URL/i);

    expect(() =>
      validateWorkerEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://fleet_prod:StrongPass123!@postgres:5432/smart_fleet_prod',
        REDIS_URL: 'redis://:CHANGE_ME_REDIS@redis:6379',
        GPS_PROVIDER: 'itrack',
      }),
    ).toThrow(/REDIS_URL/i);

    // Retention days bounds check (1..3650)
    expect(() =>
      validateWorkerEnv({
        NODE_ENV: 'test',
        GPS_HISTORY_RETENTION_DAYS: '0',
      }),
    ).toThrow(/GPS_HISTORY_RETENTION_DAYS/i);

    expect(() =>
      validateWorkerEnv({
        NODE_ENV: 'test',
        GPS_HISTORY_RETENTION_DAYS: '3651',
      }),
    ).toThrow(/GPS_HISTORY_RETENTION_DAYS/i);

    // Explicit production override + strong URLs succeed
    const prodEnv = validateWorkerEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://fleet_prod:StrongPass123!@postgres:5432/smart_fleet_prod',
      REDIS_URL: 'redis://:StrongRedisPass123!@redis:6379',
      GPS_PROVIDER: 'itrack',
      GPS_HISTORY_RETENTION_DAYS: '180',
    });
    expect(prodEnv.gpsProvider).toBe('itrack');
    expect(prodEnv.gpsHistoryRetentionDays).toBe(180);
  });
});

describe('Task 3.2 — Resilience (Rate Limiter, Circuit Breaker & Contract-Gated iTrack)', () => {
  it('enforces deterministic token bucket quotas, refill, and Retry-After cooldown', () => {
    let nowMs = 1_000_000;
    const limiter = new TokenBucketRateLimiter({
      maxRequestsPerMinute: 60,
      burstCapacity: 2,
      now: () => nowMs,
    });

    expect(limiter.tryConsume().allowed).toBe(true);
    expect(limiter.tryConsume().allowed).toBe(true);
    const exhausted = limiter.tryConsume();
    expect(exhausted.allowed).toBe(false);
    expect(exhausted.retryAfterMs).toBeGreaterThanOrEqual(999);

    // Advance 1s -> 1 token refilled (60/min = 1/sec)
    nowMs += 1_000;
    expect(limiter.tryConsume().allowed).toBe(true);

    // Apply Retry-After: 30s
    limiter.applyRetryAfter(30);
    const blocked = limiter.tryConsume();
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(30_000);

    nowMs += 30_000;
    expect(limiter.tryConsume().allowed).toBe(true);
  });

  it('transitions CircuitBreaker CLOSED -> OPEN -> HALF_OPEN -> CLOSED with exponential backoff & credential redaction', () => {
    let nowMs = 10_000;
    const breaker = new CircuitBreaker({
      failureThreshold: 3,
      baseCooldownMs: 5_000,
      maxCooldownMs: 60_000,
      jitterRatio: 0.2,
      now: () => nowMs,
      random: () => 0.5, // +10% jitter
      extraSecrets: ['super_secret_itrack_key_99'],
    });

    expect(breaker.canExecute()).toEqual({ allowed: true, state: 'CLOSED', retryAfterMs: 0 });

    breaker.recordFailure(
      new Error('Auth failed using ITRACK_API_KEY=super_secret_itrack_key_99 against postgres://u:p@db/app'),
      GpsErrorCode.GPS_PROVIDER_AUTH_FAILED,
    );
    expect(breaker.getSnapshot().state).toBe('CLOSED');

    breaker.recordFailure(new Error('timeout 1'), GpsErrorCode.GPS_PROVIDER_TIMEOUT);
    expect(breaker.getSnapshot().state).toBe('CLOSED');

    const opened = breaker.recordFailure(
      new Error('super_secret_itrack_key_99 leaked'),
      GpsErrorCode.GPS_PROVIDER_UNAVAILABLE,
    );
    expect(opened.state).toBe('OPEN');
    expect(opened.consecutiveFailures).toBe(3);
    expect(opened.lastErrorMessage).not.toContain('super_secret_itrack_key_99');

    // Cooldown = 5000 * 1.1 = 5500ms
    const blocked = breaker.canExecute();
    expect(blocked.allowed).toBe(false);
    expect(blocked.state).toBe('OPEN');
    expect(blocked.retryAfterMs).toBe(5_500);

    // Advance past cooldown -> HALF_OPEN single probe
    nowMs += 5_500;
    expect(breaker.canExecute()).toEqual({ allowed: true, state: 'HALF_OPEN', retryAfterMs: 0 });
    expect(breaker.canExecute().allowed).toBe(false); // second concurrent call blocked while probe in flight

    // Probe fails -> back to OPEN with 2x backoff (10000 * 1.1 = 11000ms)
    const reopened = breaker.recordFailure(new Error('still down'), GpsErrorCode.GPS_PROVIDER_UNAVAILABLE);
    expect(reopened.state).toBe('OPEN');
    expect(breaker.canExecute().retryAfterMs).toBe(11_000);

    // Advance and recover -> CLOSED
    nowMs += 11_000;
    expect(breaker.canExecute().state).toBe('HALF_OPEN');
    const recovered = breaker.recordSuccess();
    expect(recovered.state).toBe('CLOSED');
    expect(recovered.consecutiveFailures).toBe(0);
  });

  it('keeps WorkerITrackGpsAdapter strictly contract-gated with redacted errors and zero fabricated endpoints', async () => {
    const env = validateWorkerEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://fleet_prod:StrongPass123!@postgres:5432/smart_fleet_prod',
      REDIS_URL: 'redis://:StrongRedisPass123!@redis:6379',
      GPS_PROVIDER: 'itrack',
      ITRACK_BASE_URL: 'https://itrack.vendor.example',
      ITRACK_AUTH_MODE: 'api_key',
      ITRACK_API_KEY: 'vendor_secret_live_12345',
    });

    const adapter = new WorkerITrackGpsAdapter(env);
    await expect(adapter.authenticate()).rejects.toThrow(/ITRACK_CONTRACT_NOT_FINALIZED/);
    try {
      await adapter.fetchLatestPositions();
      expect.unreachable('Expected fetchLatestPositions to throw');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      expect(message).toContain('ITRACK_CONTRACT_NOT_FINALIZED');
      expect(message).not.toContain('vendor_secret_live_12345');
    }

    const health = await adapter.healthCheck();
    expect(health.healthy).toBe(false);
    expect(health.lastErrorCode).toBe('ITRACK_CONTRACT_NOT_FINALIZED');
  });
});

describe('Task 3.2 — GPS Poll & Staleness Sweep Processors', () => {
  it('polls MockGpsAdapter, normalizes & inserts gps_positions, updates vehicles monotonically, caches Redis snapshot, and publishes event', async () => {
    const vehicleId = '11111111-1111-4111-8111-111111111111';
    const deviceId = '22222222-2222-4222-8222-222222222222';
    const nowUtc = new Date('2026-12-08T12:00:00.000Z');
    const staleRecordedAt = new Date('2026-12-08T12:05:00.000Z'); // newer than incoming -> monotonic skip

    const vehicleState = {
      id: vehicleId,
      status: 'ACTIVE',
      archived_at: null as Date | null,
      last_latitude: 30.0444,
      last_longitude: 31.2357,
      last_gps_recorded_at: new Date('2026-12-08T11:58:00.000Z'),
      location_freshness: 'STALE',
    };

    const { pool, queries } = createMockSqlPool((sql, params) => {
      if (sql.includes('FROM "system_settings"')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM "gps_devices"') && sql.includes('WHERE "provider_key" = $1') && !sql.includes('external_device_id')) {
        return {
          rows: [
            { id: deviceId, external_device_id: 'MOCK-CAI-LIVE-01', vehicle_id: vehicleId, is_active: true },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM "gps_devices"') && sql.includes('external_device_id')) {
        return {
          rows: [{ id: deviceId, external_device_id: 'MOCK-CAI-LIVE-01', vehicle_id: vehicleId, is_active: true }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM "vehicles"') && sql.includes('FOR UPDATE')) {
        return { rows: [{ id: vehicleId }], rowCount: 1 };
      }
      if (sql.includes('FROM "gps_devices"') && sql.includes('FOR UPDATE')) {
        return { rows: [{ id: deviceId }], rowCount: 1 };
      }
      if (sql.includes('FROM "gps_devices"') && sql.includes('WHERE "id" = $1')) {
        return { rows: [{ id: deviceId, is_active: true, vehicle_id: vehicleId }], rowCount: 1 };
      }
      if (sql.includes('FROM "vehicles"') && sql.includes('WHERE "id" = $1')) {
        return { rows: [{ ...vehicleState }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO "gps_positions"')) {
        return { rows: [{ id: '33333333-3333-4333-8333-333333333333' }], rowCount: 1 };
      }
      if (sql.includes('UPDATE "vehicles"')) {
        const incomingRecorded = params[5] as Date;
        if (vehicleState.last_gps_recorded_at && incomingRecorded <= vehicleState.last_gps_recorded_at) {
          return { rows: [], rowCount: 0 };
        }
        vehicleState.last_gps_recorded_at = incomingRecorded;
        vehicleState.location_freshness = String(params[7]);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('UPDATE "gps_devices"')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM "gps_provider_outages"')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    const redis = createMockRedis();
    const mockAdapter = new WorkerMockGpsAdapter(
      validateWorkerEnv({ NODE_ENV: 'test' }),
      () => nowUtc,
    );
    const rateLimiter = new TokenBucketRateLimiter({ maxRequestsPerMinute: 120 });
    const circuitBreaker = new CircuitBreaker({ failureThreshold: 5 });

    const res = await runGpsPollJob({
      db: pool,
      redis: redis.client,
      provider: mockAdapter,
      rateLimiter,
      circuitBreaker,
      nowUtc,
      externalDeviceIds: ['MOCK-CAI-LIVE-01'],
    });

    expect(res.ok).toBe(true);
    expect(res.ingested).toBe(1);
    expect(redis.kv.has(`${REDIS_GPS_LATEST_KEY_PREFIX}${vehicleId}`)).toBe(true);
    const cached = JSON.parse(redis.kv.get(`${REDIS_GPS_LATEST_KEY_PREFIX}${vehicleId}`)!);
    expect(cached).toMatchObject({
      vehicleId,
      deviceId,
      externalDeviceId: 'MOCK-CAI-LIVE-01',
      locationFreshness: LocationFreshness.LIVE,
    });
    expect(redis.published).toHaveLength(1);
    expect(redis.published[0]?.channel).toBe(REDIS_REALTIME_CHANNEL);
    expect(redis.published[0]?.payload.type).toBe('gps.position.updated');

    // Verify parameterized PostGIS SQL was used (no raw interpolation)
    const insertQuery = queries.find((q) => q.sql.includes('INSERT INTO "gps_positions"'));
    expect(insertQuery).toBeDefined();
    expect(insertQuery?.sql).toContain('ST_SetSRID(ST_MakePoint($4::double precision, $3::double precision), 4326)::geography');

    // Second run with vehicle already having a newer last_gps_recorded_at must reject stale fix monotonically
    vehicleState.last_gps_recorded_at = staleRecordedAt;
    const staleRes = await runGpsPollJob({
      db: pool,
      redis: redis.client,
      provider: mockAdapter,
      rateLimiter,
      circuitBreaker,
      nowUtc,
      externalDeviceIds: ['MOCK-CAI-LIVE-01'],
    });
    expect(staleRes.ok).toBe(true);
    expect(staleRes.ingested).toBe(0);
    expect(staleRes.skippedOldTimestamp).toBe(1);
  });

  it('opens and resolves gps_provider_outages across failing and recovering polls without leaking credentials', async () => {
    const nowUtc = new Date('2026-12-08T12:00:00.000Z');
    let openOutage: { id: string; consecutive_failures: number; error_code: string } | null = null;
    const { pool } = createMockSqlPool((sql, params) => {
      if (sql.includes('FROM "system_settings"')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM "gps_devices"') && sql.includes('WHERE "provider_key" = $1')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('SELECT "id", "consecutive_failures", "error_code" FROM "gps_provider_outages"')) {
        return { rows: openOutage ? [openOutage] : [], rowCount: openOutage ? 1 : 0 };
      }
      if (sql.includes('INSERT INTO "gps_provider_outages"')) {
        openOutage = {
          id: '99999999-9999-4999-8999-999999999999',
          consecutive_failures: Number(params[3]),
          error_code: String(params[1]),
        };
        return {
          rows: [
            {
              id: openOutage.id,
              provider_key: params[0],
              error_code: params[1],
              circuit_state: params[2],
              consecutive_failures: params[3],
              message: params[4],
              started_at: params[5],
              resolved_at: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('UPDATE "gps_provider_outages"') && sql.includes('SET "resolved_at"')) {
        const prev = openOutage;
        openOutage = null;
        return { rows: prev ? [{ id: prev.id, error_code: prev.error_code }] : [], rowCount: prev ? 1 : 0 };
      }
      if (sql.includes('UPDATE "gps_provider_outages"')) {
        if (openOutage) {
          openOutage.consecutive_failures = Number(params[3]);
        }
        return {
          rows: [
            {
              id: params[0],
              provider_key: 'itrack',
              error_code: params[1],
              circuit_state: params[2],
              consecutive_failures: params[3],
              message: params[4],
              started_at: nowUtc,
              resolved_at: null,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const redis = createMockRedis();
    const env = validateWorkerEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://fleet_prod:StrongPass123!@postgres:5432/smart_fleet_prod',
      REDIS_URL: 'redis://:StrongRedisPass123!@redis:6379',
      GPS_PROVIDER: 'itrack',
      ITRACK_BASE_URL: 'https://itrack.vendor.example',
      ITRACK_AUTH_MODE: 'api_key',
      ITRACK_API_KEY: 'top_secret_token_abc',
    });
    const itrack = new WorkerITrackGpsAdapter(env);
    const rateLimiter = new TokenBucketRateLimiter({ maxRequestsPerMinute: 60 });
    const circuitBreaker = new CircuitBreaker({
      failureThreshold: 2,
      baseCooldownMs: 10_000,
      extraSecrets: ['top_secret_token_abc'],
    });

    const fail1 = await runGpsPollJob({
      db: pool,
      redis: redis.client,
      provider: itrack,
      rateLimiter,
      circuitBreaker,
      nowUtc,
      extraSecrets: ['top_secret_token_abc'],
    });
    expect(fail1.ok).toBe(false);
    expect(fail1.outage?.circuitState).toBe('CLOSED');
    expect(fail1.outage?.message).not.toContain('top_secret_token_abc');
    expect(redis.published.some((e) => e.payload.type === 'gps.outage.opened')).toBe(true);

    const fail2 = await runGpsPollJob({
      db: pool,
      redis: redis.client,
      provider: itrack,
      rateLimiter,
      circuitBreaker,
      nowUtc,
      extraSecrets: ['top_secret_token_abc'],
    });
    expect(fail2.ok).toBe(false);
    expect(fail2.outage?.circuitState).toBe('OPEN');

    // While circuit is OPEN, poll short-circuits without hitting adapter
    const skipped = await runGpsPollJob({
      db: pool,
      redis: redis.client,
      provider: itrack,
      rateLimiter,
      circuitBreaker,
      nowUtc,
    });
    expect(skipped.ok).toBe(false);
    expect(skipped.errorCode).toBe(GpsErrorCode.GPS_CIRCUIT_OPEN);

    // Simulate healthy provider recovery resolving the open outage
    const mockHealthy = new WorkerMockGpsAdapter(
      validateWorkerEnv({ NODE_ENV: 'test' }),
      () => nowUtc,
    );
    const recoveryBreaker = new CircuitBreaker({ failureThreshold: 2 });
    const recovered = await runGpsPollJob({
      db: pool,
      redis: redis.client,
      provider: mockHealthy,
      rateLimiter,
      circuitBreaker: recoveryBreaker,
      nowUtc,
    });
    expect(recovered.ok).toBe(true);
    expect(recovered.resolvedOutagesCount).toBe(1);
    expect(redis.published.some((e) => e.payload.type === 'gps.outage.resolved')).toBe(true);
  });

  it('sweeps staleness thresholds from system_settings, updates changed Postgres/Redis rows only, and emits freshness events', async () => {
    const nowUtc = new Date('2026-12-08T12:10:00.000Z');
    const vLiveToStale = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const vStaleToOffline = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const vAlreadyOffline = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const d1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

    const updatedVehicles: string[] = [];
    const updatedDevices: string[] = [];

    const { pool } = createMockSqlPool((sql, params) => {
      if (sql.includes('FROM "system_settings"')) {
        return {
          rows: [{ value: { liveThresholdSeconds: 45, staleThresholdSeconds: 180 } }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM "vehicles" v') && sql.includes('LEFT JOIN "gps_devices"')) {
        return {
          rows: [
            {
              vehicle_id: vLiveToStale,
              last_gps_recorded_at: new Date(nowUtc.getTime() - 90_000),
              location_freshness: 'LIVE',
              device_id: d1,
              device_last_freshness: 'LIVE',
            },
            {
              vehicle_id: vStaleToOffline,
              last_gps_recorded_at: new Date(nowUtc.getTime() - 240_000),
              location_freshness: 'STALE',
              device_id: null,
              device_last_freshness: null,
            },
            {
              vehicle_id: vAlreadyOffline,
              last_gps_recorded_at: new Date(nowUtc.getTime() - 400_000),
              location_freshness: 'OFFLINE',
              device_id: null,
              device_last_freshness: null,
            },
          ],
          rowCount: 3,
        };
      }
      if (sql.includes('FOR UPDATE')) {
        return { rows: [{ id: params[0] }], rowCount: 1 };
      }
      if (sql.includes('UPDATE "vehicles"')) {
        updatedVehicles.push(`${String(params[0])}:${String(params[1])}`);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('UPDATE "gps_devices"')) {
        updatedDevices.push(`${String(params[0])}:${String(params[1])}`);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const redis = createMockRedis();
    redis.kv.set(
      `${REDIS_GPS_LATEST_KEY_PREFIX}${vLiveToStale}`,
      JSON.stringify({
        vehicleId: vLiveToStale,
        deviceId: d1,
        externalDeviceId: 'DEV-1',
        latitude: 30.04,
        longitude: 31.23,
        speedKmh: 40,
        headingDeg: 90,
        locationFreshness: 'LIVE',
        source: GpsSource.MOCK_DEV,
        recordedAt: new Date(nowUtc.getTime() - 90_000).toISOString(),
        receivedAt: new Date(nowUtc.getTime() - 89_000).toISOString(),
      }),
    );

    const sweepRes = await runGpsStalenessSweepJob({ db: pool, redis: redis.client, nowUtc });
    expect(sweepRes.evaluated).toBe(3);
    expect(sweepRes.transitionedToStale).toBe(1);
    expect(sweepRes.transitionedToOffline).toBe(1);
    expect(updatedVehicles).toEqual([`${vLiveToStale}:STALE`, `${vStaleToOffline}:OFFLINE`]);
    expect(updatedDevices).toEqual([`${d1}:STALE`]);
    const refreshedCache = JSON.parse(redis.kv.get(`${REDIS_GPS_LATEST_KEY_PREFIX}${vLiveToStale}`)!);
    expect(refreshedCache.locationFreshness).toBe('STALE');
    expect(redis.published.filter((e) => e.payload.type === 'gps.freshness.changed')).toHaveLength(2);
  });
});

describe('Task 3.2 — Fixed Trip Scheduler, GPS Retention Pruner & Expiry Sweep', () => {
  it('generates Cairo DST-safe fixed trips with vehicle capacity clamping and ON CONFLICT idempotency', async () => {
    // 2026-04-24 is Egypt spring-forward DST transition day (EET UTC+2 -> EEST UTC+3 at 00:00 Cairo)
    const nowUtc = new Date('2026-04-22T06:00:00.000Z');
    const insertedDepartures = new Set<string>();
    const insertedRows: Array<{
      routeId: string;
      vehicleId: string | null;
      driverId: string | null;
      totalSeatCapacity: number;
      scheduledDepartureAt: Date;
    }> = [];

    const routeActiveVehicle = '10000000-0000-4000-8000-000000000001';
    const routeMaintVehicle = '10000000-0000-4000-8000-000000000002';

    const { pool, queries } = createMockSqlPool((sql, params) => {
      if (sql.includes('FROM "routes" r')) {
        return {
          rows: [
            {
              id: routeActiveVehicle,
              code: 'CAI-ALX',
              origin_name_ar: 'القاهرة',
              origin_lat: 30.0444,
              origin_lng: 31.2357,
              destination_name_ar: 'الإسكندرية',
              destination_lat: 31.2001,
              destination_lng: 29.9187,
              estimated_duration_minutes: 150,
              seat_price: '250.00',
              full_vehicle_price: '2500.00',
              default_seat_capacity: 14,
              schedule_days: [4, 5], // Thu (2026-04-23), Fri (2026-04-24 DST!)
              departure_times: ['08:00'],
              default_vehicle_id: '20000000-0000-4000-8000-000000000001',
              default_driver_id: '30000000-0000-4000-8000-000000000001',
              default_vehicle_status: 'ACTIVE',
              default_vehicle_seat_capacity: 11, // clamps 14 -> 11
              default_driver_status: 'ACTIVE',
              default_driver_user_status: 'ACTIVE',
            },
            {
              id: routeMaintVehicle,
              code: 'CAI-GIZ',
              origin_name_ar: 'التحرير',
              origin_lat: 30.0444,
              origin_lng: 31.2357,
              destination_name_ar: 'الجيزة',
              destination_lat: 30.0131,
              destination_lng: 31.2089,
              estimated_duration_minutes: 45,
              seat_price: '45.00',
              full_vehicle_price: '500.00',
              default_seat_capacity: 14,
              schedule_days: [5],
              departure_times: ['09:00'],
              default_vehicle_id: '20000000-0000-4000-8000-000000000002',
              default_driver_id: '30000000-0000-4000-8000-000000000002',
              default_vehicle_status: 'MAINTENANCE', // must fall back to vehicleId=NULL, capacity=14
              default_vehicle_seat_capacity: 9,
              default_driver_status: 'SUSPENDED', // must fall back to driverId=NULL
              default_driver_user_status: 'ACTIVE',
            },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes('INSERT INTO "trips"')) {
        const routeId = String(params[0]);
        const dep = params[9] as Date;
        const key = `${routeId}:${dep.toISOString()}`;
        if (insertedDepartures.has(key)) {
          return { rows: [], rowCount: 0 };
        }
        insertedDepartures.add(key);
        insertedRows.push({
          routeId,
          vehicleId: (params[1] as string | null) ?? null,
          driverId: (params[2] as string | null) ?? null,
          totalSeatCapacity: Number(params[11]),
          scheduledDepartureAt: dep,
        });
        return { rows: [{ id: `trip-${insertedRows.length}` }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const first = await runFixedTripSchedulerJob({ db: pool, nowUtc, days: 4 });
    expect(first.created).toBe(3);
    expect(first.skipped).toBe(0);

    // Verify DST conversion:
    // 2026-04-23 08:00 Cairo (EET UTC+2) = 06:00Z
    // 2026-04-24 08:00 Cairo (EEST UTC+3) = 05:00Z
    const r1Rows = insertedRows.filter((r) => r.routeId === routeActiveVehicle);
    expect(r1Rows.map((r) => r.scheduledDepartureAt.toISOString())).toEqual([
      '2026-04-23T06:00:00.000Z',
      '2026-04-24T05:00:00.000Z',
    ]);
    expect(r1Rows[0]?.totalSeatCapacity).toBe(11);
    expect(r1Rows[0]?.vehicleId).toBe('20000000-0000-4000-8000-000000000001');

    const r2Row = insertedRows.find((r) => r.routeId === routeMaintVehicle);
    expect(r2Row?.scheduledDepartureAt.toISOString()).toBe('2026-04-24T06:00:00.000Z');
    expect(r2Row?.vehicleId).toBeNull();
    expect(r2Row?.driverId).toBeNull();
    expect(r2Row?.totalSeatCapacity).toBe(14);

    const insertSql = queries.find((q) => q.sql.includes('INSERT INTO "trips"'))?.sql ?? '';
    expect(insertSql).toContain('ON CONFLICT ("route_id", "scheduled_departure_at") DO NOTHING');

    // Second run is strictly idempotent
    const second = await runFixedTripSchedulerJob({ db: pool, nowUtc, days: 4 });
    expect(second.created).toBe(0);
    expect(second.skipped).toBe(3);
  });

  it('prunes expired gps_positions in bounded batches without locking the table', async () => {
    const nowUtc = new Date('2026-12-08T03:15:00.000Z');
    let remainingExpired = 12;
    const { pool, queries } = createMockSqlPool((sql, params) => {
      if (sql.includes('DELETE FROM "gps_positions"')) {
        const limit = Number(params[1]);
        const deleted = Math.min(remainingExpired, limit);
        remainingExpired -= deleted;
        return { rows: [], rowCount: deleted };
      }
      return { rows: [], rowCount: 0 };
    });

    const result = await runGpsRetentionPrunerJob({
      db: pool,
      retentionDays: 90,
      batchSize: 5,
      maxBatches: 10,
      nowUtc,
    });

    expect(result.deletedCount).toBe(12);
    expect(result.batchesExecuted).toBe(3);
    expect(result.hasMore).toBe(false);
    const deleteQueries = queries.filter((q) => q.sql.includes('DELETE FROM "gps_positions"'));
    expect(deleteQueries).toHaveLength(3);
    expect(deleteQueries[0]?.sql).toContain('LIMIT $2::integer');
    expect((deleteQueries[0]?.params[0] as Date).toISOString()).toBe('2026-09-09T03:15:00.000Z');
  });

  it('expires PENDING bookings (releasing seats/vehicles, decrementing trips, recording history) and OPEN trip_requests inside FOR UPDATE SKIP LOCKED transactions', async () => {
    const nowUtc = new Date('2026-12-08T12:00:00.000Z');
    const b1 = '11111111-1111-4111-8111-111111111111';
    const b2 = '22222222-2222-4222-8222-222222222222';
    const trip1 = '33333333-3333-4333-8333-333333333333';
    const tr1 = '44444444-4444-4444-8444-444444444444';

    let bookingExpired = false;
    let requestExpired = false;
    let tripBookedSeats = 5;
    const historyInserts: unknown[] = [];

    const { pool, queries, txCount } = createMockSqlPool((sql, params) => {
      if (sql.includes('FROM "bookings"') && sql.includes('FOR UPDATE SKIP LOCKED')) {
        if (bookingExpired) return { rows: [], rowCount: 0 };
        bookingExpired = true;
        return {
          rows: [
            {
              id: b1,
              booking_code: 'BK-001',
              customer_id: '55555555-5555-4555-8555-555555555555',
              trip_id: trip1,
              booking_type: 'SEAT',
              seat_count: 2,
            },
            {
              id: b2,
              booking_code: 'BK-002',
              customer_id: '66666666-6666-4666-8666-666666666666',
              trip_id: trip1,
              booking_type: 'FULL_VEHICLE',
              seat_count: 4, // intentional GREATEST(0, 5 - 6) clamp test
            },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes('UPDATE "bookings"')) {
        return { rows: [], rowCount: 2 };
      }
      if (sql.includes('UPDATE "booking_seats"')) {
        return { rows: [], rowCount: 2 };
      }
      if (sql.includes('UPDATE "booking_vehicles"')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM "trips"') && sql.includes('FOR UPDATE')) {
        return { rows: [{ id: trip1 }], rowCount: 1 };
      }
      if (sql.includes('UPDATE "trips"')) {
        const decrement = Number(params[1]);
        tripBookedSeats = Math.max(0, tripBookedSeats - decrement);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO "booking_status_history"')) {
        historyInserts.push(params[0]);
        return { rows: [], rowCount: 2 };
      }
      if (sql.includes('FROM "trip_requests"') && sql.includes('FOR UPDATE SKIP LOCKED')) {
        if (requestExpired) return { rows: [], rowCount: 0 };
        requestExpired = true;
        return {
          rows: [
            {
              id: tr1,
              customer_id: '77777777-7777-4777-8777-777777777777',
              booking_type: 'SEAT',
              seat_count: 1,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('UPDATE "trip_requests"')) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const redis = createMockRedis();
    const res = await runExpirySweepJob({ db: pool, redis: redis.client, nowUtc });

    expect(res.expiredBookingsCount).toBe(2);
    expect(res.expiredTripRequestsCount).toBe(1);
    expect(tripBookedSeats).toBe(0);
    expect(historyInserts).toHaveLength(1);
    expect(txCount.value).toBeGreaterThanOrEqual(2);
    expect(queries.some((q) => q.sql.includes('GREATEST(0, "booked_seats_count" - $2::integer)'))).toBe(true);
    expect(redis.published.filter((e) => e.payload.type === 'booking.updated')).toHaveLength(2);
    expect(redis.published.filter((e) => e.payload.type === 'trip_request.updated')).toHaveLength(1);
  });
});

describe('Task 3.2 — Worker Health HTTP Server, Heartbeat & Schedule Registry', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    for (const dir of tmpDirs.splice(0, tmpDirs.length)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('serves GET /health (200 ok / 503 unhealthy) and writes heartbeat safely even on unwritable paths', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'worker-health-'));
    tmpDirs.push(tmpDir);
    const heartbeatFile = path.join(tmpDir, 'worker-heartbeat');

    const hbOk = await touchHeartbeat(heartbeatFile);
    expect(hbOk.ok).toBe(true);
    expect(readFileSync(heartbeatFile, 'utf8').trim().length).toBeGreaterThan(0);

    // Unwritable / non-existent nested root drive path should fail gracefully without throwing
    const badPath = path.join(tmpDir, 'existing-file-not-dir', 'nested', 'heartbeat');
    await touchHeartbeat(path.join(tmpDir, 'existing-file-not-dir'));
    const hbFail = await touchHeartbeat(badPath);
    expect(hbFail.ok).toBe(false);

    let healthy = true;
    const server = new WorkerHealthServer({
      port: 0,
      host: '127.0.0.1',
      heartbeatFile,
      checkHealth: async () => ({
        healthy,
        checks: {
          postgres: { status: healthy ? 'up' : 'down' },
          redis: { status: healthy ? 'up' : 'down' },
          queues: { status: 'up', count: 5 },
        },
      }),
    });

    const port = await server.start();
    try {
      const okRes = await fetch(`http://127.0.0.1:${port}/health`);
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as { status: string; service: string };
      expect(okBody.status).toBe('ok');
      expect(okBody.service).toBe('worker');

      healthy = false;
      const failRes = await fetch(`http://127.0.0.1:${port}/health`);
      expect(failRes.status).toBe(503);
      const failBody = (await failRes.json()) as { status: string };
      expect(failBody.status).toBe('unhealthy');
    } finally {
      await server.close();
    }
  });

  it('builds deterministic idempotent queue schedules for all 5 queues', () => {
    const devEnv = validateWorkerEnv({ NODE_ENV: 'development' });
    const schedules = buildWorkerSchedules(
      devEnv,
      {
        supportsWebhooks: false,
        supportsBulkPositions: true,
        supportsHistory: true,
        recommendedPollIntervalSeconds: 15,
        maxRequestsPerMinute: 120,
      },
      true,
    );

    expect(schedules.map((s) => s.queueName)).toEqual([
      WORKER_QUEUE_NAMES.GPS_POLL,
      WORKER_QUEUE_NAMES.GPS_STALENESS_SWEEP,
      WORKER_QUEUE_NAMES.FIXED_TRIP_SCHEDULER,
      WORKER_QUEUE_NAMES.GPS_RETENTION_PRUNER,
      WORKER_QUEUE_NAMES.EXPIRY_SWEEP,
    ]);
    expect(schedules.find((s) => s.queueName === WORKER_QUEUE_NAMES.GPS_POLL)?.repeat.every).toBe(15_000);
    expect(schedules.find((s) => s.queueName === WORKER_QUEUE_NAMES.GPS_STALENESS_SWEEP)?.repeat.every).toBe(30_000);
    expect(schedules.find((s) => s.queueName === WORKER_QUEUE_NAMES.EXPIRY_SWEEP)?.repeat.every).toBe(60_000);

    const itrackEnv = validateWorkerEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://fleet_prod:StrongPass123!@postgres:5432/smart_fleet_prod',
      REDIS_URL: 'redis://:StrongRedisPass123!@redis:6379',
      GPS_PROVIDER: 'itrack',
    });
    const unconfiguredSchedules = buildWorkerSchedules(
      itrackEnv,
      {
        supportsWebhooks: false,
        supportsBulkPositions: false,
        supportsHistory: false,
        recommendedPollIntervalSeconds: 30,
        maxRequestsPerMinute: 60,
      },
      false,
    );
    expect(unconfiguredSchedules.map((s) => s.queueName)).toEqual([
      WORKER_QUEUE_NAMES.GPS_STALENESS_SWEEP,
      WORKER_QUEUE_NAMES.FIXED_TRIP_SCHEDULER,
      WORKER_QUEUE_NAMES.GPS_RETENTION_PRUNER,
      WORKER_QUEUE_NAMES.EXPIRY_SWEEP,
    ]);
  });

  it('flags teleportation spikes without overwriting vehicle coordinates, aborts stale sweep TOCTOU races, and dry-runs bootstrapWorker cleanly', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'worker-boot-'));
    tmpDirs.push(tmpDir);
    const heartbeatFile = path.join(tmpDir, 'hb');

    // 1. Teleportation spike test (Cairo -> Alexandria in 10s >> 220 km/h)
    const nowUtc = new Date('2026-12-08T12:00:00.000Z');
    const vehicleId = '11111111-1111-4111-8111-111111111111';
    const deviceId = '22222222-2222-4222-8222-222222222222';
    let vehicleUpdated = false;
    let insertedSpikeFlag: boolean | null = null;

    const { pool: spikePool } = createMockSqlPool((sql, params) => {
      if (sql.includes('FROM "system_settings"')) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM "gps_devices"') && sql.includes('external_device_id')) {
        return {
          rows: [{ id: deviceId, external_device_id: 'SPIKE-01', vehicle_id: vehicleId, is_active: true }],
          rowCount: 1,
        };
      }
      if (sql.includes('FOR UPDATE')) return { rows: [{ id: params[0] }], rowCount: 1 };
      if (sql.includes('FROM "gps_devices"') && sql.includes('WHERE "id" = $1')) {
        return { rows: [{ id: deviceId, is_active: true, vehicle_id: vehicleId }], rowCount: 1 };
      }
      if (sql.includes('FROM "vehicles"') && sql.includes('WHERE "id" = $1')) {
        return {
          rows: [
            {
              id: vehicleId,
              status: 'ACTIVE',
              archived_at: null,
              last_latitude: 30.0444,
              last_longitude: 31.2357,
              last_gps_recorded_at: new Date(nowUtc.getTime() - 10_000),
              location_freshness: 'LIVE',
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('INSERT INTO "gps_positions"')) {
        insertedSpikeFlag = Boolean(params[8]);
        return { rows: [{ id: 'pos-spike-1' }], rowCount: 1 };
      }
      if (sql.includes('UPDATE "vehicles"')) {
        vehicleUpdated = true;
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const redis = createMockRedis();
    const spikeAdapter = new WorkerMockGpsAdapter(
      validateWorkerEnv({ NODE_ENV: 'test' }),
      () => nowUtc,
    );
    spikeAdapter.setDeviceScenario('SPIKE-01', 'LIVE', {
      latitude: 31.2001,
      longitude: 29.9187,
      recordedAt: new Date(nowUtc.getTime() - 1_000),
    });

    const spikeRes = await runGpsPollJob({
      db: spikePool,
      redis: redis.client,
      provider: spikeAdapter,
      rateLimiter: new TokenBucketRateLimiter({ maxRequestsPerMinute: 120 }),
      circuitBreaker: new CircuitBreaker(),
      externalDeviceIds: ['SPIKE-01'],
      nowUtc,
    });
    expect(spikeRes.ok).toBe(true);
    expect(spikeRes.spikesFlagged).toBe(1);
    expect(insertedSpikeFlag).toBe(true);
    expect(vehicleUpdated).toBe(false);
    expect(redis.kv.has(`${REDIS_GPS_LATEST_KEY_PREFIX}${vehicleId}`)).toBe(false);

    // 2. Staleness sweep TOCTOU race (UPDATE vehicles returns rowCount = 0 -> skips device & event)
    let deviceUpdatedInRace = false;
    const { pool: racePool } = createMockSqlPool((sql, params) => {
      if (sql.includes('FROM "system_settings"')) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM "vehicles" v') && sql.includes('LEFT JOIN "gps_devices"')) {
        return {
          rows: [
            {
              vehicle_id: vehicleId,
              last_gps_recorded_at: new Date(nowUtc.getTime() - 120_000),
              location_freshness: 'LIVE',
              device_id: deviceId,
              device_last_freshness: 'LIVE',
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FOR UPDATE')) return { rows: [{ id: params[0] }], rowCount: 1 };
      if (sql.includes('UPDATE "vehicles"')) return { rows: [], rowCount: 0 };
      if (sql.includes('UPDATE "gps_devices"')) {
        deviceUpdatedInRace = true;
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const raceRedis = createMockRedis();
    const raceSweep = await runGpsStalenessSweepJob({
      db: racePool,
      redis: raceRedis.client,
      nowUtc,
    });
    expect(raceSweep.evaluated).toBe(1);
    expect(raceSweep.transitions).toHaveLength(0);
    expect(deviceUpdatedInRace).toBe(false);
    expect(raceRedis.published).toHaveLength(0);

    // 3. Dry-run bootstrapWorker lifecycle smoke check
    const runtime = await bootstrapWorker({
      rawEnv: {
        NODE_ENV: 'test',
        SKIP_WORKER_CONNECT_ON_BOOT: 'true',
        WORKER_HEALTH_PORT: '4109',
        WORKER_HEARTBEAT_FILE: heartbeatFile,
      },
      dryRun: true,
      registerSignalHandlers: false,
    });
    expect(runtime.env.workerHealthPort).toBe(4109);
    expect(readFileSync(heartbeatFile, 'utf8').trim().length).toBeGreaterThan(0);
  });
});
