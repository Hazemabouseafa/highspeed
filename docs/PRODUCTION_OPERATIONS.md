# Production Operations & Monitoring Runbook (`PRODUCTION_OPERATIONS.md`)

**Authoritative Source Files Inspected:**
- [`apps/api/src/modules/health/health.controller.ts`](../apps/api/src/modules/health/health.controller.ts) & [`apps/api/src/modules/health/health.service.ts`](../apps/api/src/modules/health/health.service.ts)
- [`apps/api/src/common/filters/all-exceptions.filter.ts`](../apps/api/src/common/filters/all-exceptions.filter.ts) & [`apps/api/src/common/utils/redact.ts`](../apps/api/src/common/utils/redact.ts)
- [`apps/worker/src/worker.runtime.ts`](../apps/worker/src/worker.runtime.ts), [`apps/worker/src/health.ts`](../apps/worker/src/health.ts), [`apps/worker/src/common/logger.ts`](../apps/worker/src/common/logger.ts), [`apps/worker/src/common/redact.ts`](../apps/worker/src/common/redact.ts)
- [`apps/worker/src/jobs/gps-retention-pruner.processor.ts`](../apps/worker/src/jobs/gps-retention-pruner.processor.ts)
- [`infra/nginx/default.conf`](../infra/nginx/default.conf)

---

## 1. Health, Readiness & Liveness Endpoints

| Check / Endpoint | Source | Expected Healthy Response | What It Verifies |
|---|---|---|---|
| `GET /api/v1/health` | `HealthController.getHealth()` (`@Public()`, `@SkipThrottle()`) | `200` `{ "status": "ok", "service": "api", "timestampUtc": "..." }` | NestJS HTTP process liveness (Docker `api` `HEALTHCHECK`) |
| `GET /api/v1/ready` | `HealthController.getReady()` (`@Public()`, `@SkipThrottle()`) | `200` `status: "ok"` (`503` `status: "degraded"` on dependency failure) | PostgreSQL `SELECT 1`, `PostGIS_Version()`, Redis `PING`, `gpsConfig` (`GPS_PROVIDER=mock` forbidden in prod), and `gps` telemetry (`provider`, `configured`, `healthy`, `circuitState`, `lastSuccessfulSyncAt`, `errorCode`) |
| `GET http://127.0.0.1:4001/health` (internal) | `WorkerHealthServer` (`WORKER_HEALTH_PORT=4001`) | `200` `{ "status": "ok", "service": "worker", "checks": { postgres, redis, queues, gps } }` (`503` if shutting down or DB/Redis down) | Worker PostgreSQL + Redis reachability, registered BullMQ queue count, GPS circuit breaker state |
| `/tmp/worker-heartbeat` (internal container file) | `touchHeartbeat()` (`WORKER_HEARTBEAT_FILE`) | File mtime age `< 90000` ms | Touched on boot, every `15s` interval, and on every completed BullMQ job; checked first by `worker.Dockerfile` `HEALTHCHECK` |
| `GET /nginx-health` | `infra/nginx/default.conf` (`standalone-proxy` only) | `200` `ok` | Nginx worker responsiveness (`access_log off`) |

---

## 2. Structured Logging & Automatic Credential Redaction

- **API Exception Redaction (`AllExceptionsFilter` + `apps/api/src/common/utils/redact.ts`):**
  - Sanitizes `postgres://` / `postgresql://` / `redis://` / `rediss://` URIs (`[REDACTED_URI]`), credentialed URLs, query parameters (`token`, `secret`, `api_key`, `password`, `signature`, etc.), `Cookie` / `Set-Cookie`, `Bearer`/`Basic` headers, SQL snippets (`[REDACTED_SQL]`), and literal env secrets (`GOOGLE_MAPS_SERVER_API_KEY`, `ITRACK_*`, `PAYMENT_WEBHOOK_SECRET`).
  - Suppresses stack traces in API responses and error logs when `NODE_ENV=production`.
- **Worker JSON Logging (`createWorkerLogger` + `apps/worker/src/common/redact.ts`):**
  - Emits single-line JSON (`{ timestampUtc, level, service: "worker", context, message, meta? }`) to stdout/stderr, redacting `extraSecrets` (`ITRACK_*`, `GOOGLE_MAPS_SERVER_API_KEY`) and sensitive object keys recursively (`[REDACTED]`).

Inspect container logs safely:
```bash
docker compose -f docker-compose.prod.yml logs --tail=200 api
docker compose -f docker-compose.prod.yml logs --tail=200 worker
```

---

## 3. BullMQ Queues & Scheduled Background Jobs (`apps/worker/src/worker.runtime.ts`)

| Queue Name | Schedule / Cadence | Processor / Role | Operational Notes |
|---|---|---|---|
| `gps-poll` | Every `max(5, capabilities.recommendedPollIntervalSeconds)` s (`30s` default for iTrack) — scheduled only when `providerConfigured === true` | `runGpsPollJob` | Uses `TokenBucketRateLimiter` + `CircuitBreaker` (5 consecutive failures -> `OPEN`, exponential cooldown `15s..300s`); opens/resolves `gps_provider_outages`; publishes `gps.position.updated` & `gps.outage.*` |
| `gps-staleness-sweep` | Every `30s` | `runGpsStalenessSweepJob` | Evaluates active non-archived vehicles against `gps.freshness_thresholds`, updates stale/offline transitions, refreshes Redis `gps:vehicle:latest:<vehicleId>` |
| `fixed-trip-scheduler` | Every `6h` | `runFixedTripSchedulerJob` | Materializes upcoming `FIXED_ROUTE` `Trip`s across `FIXED_TRIP_HORIZON_DAYS` (default `14`, `1..31`) in DST-exact `Africa/Cairo` time idempotently |
| `gps-retention-pruner` | Cron `15 3 * * *` (`Africa/Cairo`) | `runGpsRetentionPrunerJob` | Deletes `gps_positions` older than `GPS_HISTORY_RETENTION_DAYS` (default `90`) in bounded `5000`-row CTE batches (max `20` batches/run) using `gps_positions_received_at_idx` |
| `expiry-sweep` | Every `60s` | `runExpirySweepJob` | Uses `FOR UPDATE SKIP LOCKED` to expire overdue `PENDING` `bookings` and `OPEN` `trip_requests`, releasing seats/vehicles cleanly |

---

## 4. Incident Triage Playbooks

### 4.1 PostgreSQL or PostGIS Unhealthy (`/api/v1/ready` returns `503`)
1. Check `docker compose -f docker-compose.prod.yml ps postgres` and `docker compose -f docker-compose.prod.yml logs --tail=100 postgres`.
2. Verify `pg_isready` inside `postgres` container and confirm extensions exist (`SELECT extname FROM pg_extension;` -> `postgis`, `pgcrypto`, `uuid-ossp`, `btree_gist`).
3. Check disk space (`df -h`) — if full, review Section 5 before removing anything.

### 4.2 Redis Unhealthy / Socket.IO Cross-Replica Broadcast or BullMQ Stalled
1. Check `docker compose -f docker-compose.prod.yml ps redis` and `docker compose -f docker-compose.prod.yml logs --tail=100 redis`.
2. Confirm `REDIS_PASSWORD` matches `REDIS_URL` across `redis`, `api`, and `worker`.
3. Note: API `RedisIoAdapter` attaches `@socket.io/redis-adapter` for Socket.IO `/socket.io` room fanout across API replicas, while `RealtimeBridgeService` subscribes to Redis channel `fleet:realtime:events` for worker-to-API events; clients fall back to REST `RealtimeSnapshotService` sync on reconnect (`ConnectionBannerState`).

### 4.3 iTrack GPS Outage (`ITRACK_CONTRACT_NOT_FINALIZED` or `circuitState: "OPEN"`)
1. Query `GET /api/v1/ready` or Admin `GET /api/v1/admin/gps/health` (`@Roles(ADMIN)`, `gps:read`) to view `circuitState`, `consecutiveFailures`, `activeOutage`, and `countsByFreshness`.
2. If `errorCode === "ITRACK_CONTRACT_NOT_FINALIZED"`, the contract-gated adapter in `apps/api/src/modules/gps/providers/itrack-gps.adapter.ts` & `apps/worker/src/providers/itrack-gps.adapter.ts` has not yet been bound to vendor endpoints per [`docs/ITRACK_INTEGRATION_CONTRACT.md`](./ITRACK_INTEGRATION_CONTRACT.md) §5.
3. On vendor `429`/`5xx`, the worker circuit breaker protects vendor quotas automatically; stale/offline vehicles are transparently flagged by `gps-staleness-sweep` rather than shown as `LIVE`.

### 4.4 Google Maps Server API Degraded Mode
- If `GOOGLE_MAPS_SERVER_API_KEY` is missing, rate-limited, or unreachable, `GoogleMapsService` (`apps/api/src/modules/matching/google-maps.service.ts`) falls back cleanly to `etaSource: "ESTIMATED_FALLBACK"` (`degradedMode: true`) using Haversine estimates so matching and booking stay available. Check Google Cloud quota/billing & VPS egress IP restriction.

---

## 5. Safe Disk & Docker Cleanup Rules

1. **Automated DB Pruning:** `gps-retention-pruner` prevents unbounded `gps_positions` table growth (`GPS_HISTORY_RETENTION_DAYS=90`).
2. **Automated Backup Pruning:** `infra/scripts/backup.sh` prunes local backups older than `BACKUP_RETENTION_DAYS` (`30`).
3. **Safe Docker Cleanup:** Remove unused dangling build layers/old images only:
   ```bash
   docker image prune -f
   docker builder prune --filter "until=168h" -f
   ```
4. **NEVER** run `docker volume prune` or `docker system prune --volumes` or `docker compose down -v` on production — doing so risks wiping `postgres_data`, `redis_data`, or `uploads_data`.
