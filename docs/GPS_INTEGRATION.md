# GPS Telemetry, Worker Pipelines, Realtime Maps & Vehicle Matching Architecture

**Phase:** Phase 3 (Authoritative Implementation Reference)  
**Scope:** `GpsModule`, `ITrackGpsAdapter` contract status, `MockGpsProvider` isolation, `@smart-fleet/worker` BullMQ pipelines, `RealtimeModule` Socket.IO/Redis gateway, and `MatchingModule` with Google Routes API + degraded Haversine fallback.  
**Related Specs:** [ITRACK_INTEGRATION_CONTRACT.md](./ITRACK_INTEGRATION_CONTRACT.md), [PERMISSIONS_MATRIX.md](./PERMISSIONS_MATRIX.md), [DECISIONS_APPROVED.md](./DECISIONS_APPROVED.md), [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md).

---

## 1. End-to-End Phase 3 Architecture

```
                         ┌───────────────────────────┐
                         │  GPS Vendor / Simulator   │
                         │  (MockGpsProvider |       │
                         │   ITrackGpsAdapter shell) │
                         └─────────────┬─────────────┘
                                       │ GpsProviderAdapter
            ┌──────────────────────────┴──────────────────────────┐
            ▼                                                     ▼
┌───────────────────────┐                             ┌───────────────────────┐
│   @smart-fleet/worker │                             │      @smart-fleet/api │
│  - gps-poll (BullMQ)  │                             │  - AdminGpsController │
│  - gps-staleness-sweep│                             │  - GpsIngestionService│
│  - fixed-trip-sched   │                             │  - GpsEventsService   │
│  - gps-retention-prune│                             └───────────┬───────────┘
│  - expiry-sweep       │                                         │
└───────────┬───────────┘                                         │
            │ Redis Pub/Sub (`fleet:realtime:events`)             │ RxJS
            │ + Cache (`gps:vehicle:latest:<vehicleId>`)          │
            └──────────────────────────┬──────────────────────────┘
                                       ▼
                     ┌───────────────────────────────────┐
                     │     RealtimeModule (API)          │
                     │  - RealtimeBridgeService          │
                     │  - RealtimeGateway (/socket.io)   │
                     │  - RedisIoAdapter                 │
                     │  - RealtimeSnapshotService (REST) │
                     └─────────────────┬─────────────────┘
                                       │ Role-Scoped Rooms & Snapshots
                                       ▼
                    [ Admin Fleet | Driver | Tracked Customer ]

                         ┌───────────────────────────┐
                         │    MatchingModule (API)   │
                         │  - PostGIS Spatial SQL    │
                         │  - GoogleMapsService      │
                         │    (Routes v2 + Fallback) │
                         │  - Hard Exclusions &      │
                         │    Weighted Ranking       │
                         └───────────────────────────┘
```

---

## 2. `GpsModule` & Provider Abstraction (`apps/api/src/modules/gps/`)

### 2.1 `GpsProviderAdapter` Contract
Canonical types live in `packages/shared/src/contracts/gps.ts`:
- `GpsProviderAdapter` (`providerKey`, `getCapabilities()`, `authenticate()`, `fetchDevices()`, `fetchLatestPositions()`, optional `fetchPositionHistory()`, optional `parseWebhook()`, `healthCheck()`).
- `RawVendorPosition` -> validated and converted via `normalizeAndClassifyGpsFix()` into `NormalizedGpsPosition`.
- `GpsProviderRegistry` (`apps/api/src/modules/gps/gps-provider.registry.ts`) resolves `GPS_PROVIDER` (`'manual'`, `'mock'`, or `'itrack'`, defaulting cleanly to `'manual'` in production).
- In **Manual Operations Mode** (`GPS_PROVIDER=manual`), `ManualGpsProvider` (`apps/api/src/modules/gps/providers/manual-gps.provider.ts`) returns `{ provider: 'manual', configured: true, healthy: true, circuitState: 'CLOSED', reasonCode: 'MANUAL_OPERATIONS_MODE' }`, external `poll-now`/webhooks return `409 GPS_PROVIDER_MANUAL_MODE`, Admin (`PATCH /api/v1/admin/vehicles/:id/manual-location`) & Driver (`PATCH /api/v1/driver/me/vehicle/location`) set `MANUAL_ADMIN`/`MANUAL_DRIVER` coordinates (`deviceId: null`) with indefinite TTL (exempt from staleness decay and retention pruning), and active `isManualDispatchEnabled` vehicles + unassigned `SCHEDULED` fixed trips remain bookable cleanly.

### 2.2 `ITrackGpsAdapter` Contract Status (Zero Fabricated Endpoints)
- Implemented in `apps/api/src/modules/gps/providers/itrack-gps.adapter.ts` and `apps/worker/src/providers/itrack-gps.adapter.ts`.
- **Contract-Gated Rule:** Live HTTP endpoints, auth headers, and proprietary vendor response schemas remain intentionally disabled until official vendor documentation and credentials satisfy all 10 items in [`docs/ITRACK_INTEGRATION_CONTRACT.md` §5](./ITRACK_INTEGRATION_CONTRACT.md#5-missing-vendor-specifications-required-before-live-itrack-implementation).
- `ITrackGpsAdapter.getConfigMetadata()` inspects `ITRACK_BASE_URL`, `ITRACK_AUTH_MODE`, `ITRACK_API_KEY` / `ITRACK_USERNAME`+`ITRACK_PASSWORD`, and `ITRACK_WEBHOOK_SECRET` without ever exposing credential values.
- Calling `authenticate()`, `fetchDevices()`, `fetchLatestPositions()`, `fetchPositionHistory()`, or `parseWebhook()` throws a credential-scrubbed `GpsProviderError` with `contractStatus: 'ITRACK_CONTRACT_NOT_FINALIZED'` (`GpsErrorCode.GPS_PROVIDER_AUTH_FAILED`).
- `healthCheck()` reports `{ provider: 'itrack', healthy: false, lastErrorCode: 'ITRACK_CONTRACT_NOT_FINALIZED', ... }`.
- `normalizeCanonicalFixturePositions()` validates and hashes (`SHA-256`) sanitized canonical fixture payloads for automated contract testing while redacting metadata via `sanitizeGpsMetadata()`.

### 2.3 `MockGpsProvider` Development & Test Isolation
- Implemented in `apps/api/src/modules/gps/providers/mock-gps.provider.ts` and `apps/worker/src/providers/mock-gps.adapter.ts`.
- Simulates 3 default Egyptian corridor scenarios:
  - `MOCK-CAI-LIVE-01`: continuous kinematic interpolation across Cairo corridors (`Tahrir -> Ramses -> Abbassiya -> Nasr City -> Heliopolis`) capped at `<= 90 km/h` with monotonic `LIVE` timestamps so consecutive polls never trigger false teleportation spikes.
  - `MOCK-CAI-STALE-01`: Giza–Dokki feeder intentionally timestamped `nowUtc - 150s` (`STALE`).
  - `MOCK-CAI-OFFLINE-01`: Maadi depot unit timestamped `nowUtc - 420s` with `isDeviceOffline: true` (`OFFLINE`).
- **Production Safety Guard:** Both `validateEnv()` (`apps/api/src/config/env.ts`), `validateWorkerEnv()` (`apps/worker/src/config/env.ts`), and `MockGpsProvider.assertAllowedInCurrentEnv()` fail closed with `GPS_MOCK_FORBIDDEN_IN_PRODUCTION` when `NODE_ENV=production` unless `ALLOW_MOCK_GPS_IN_PRODUCTION=true` is explicitly declared.

### 2.4 Ingestion Validation, Freshness & Outages (`GpsIngestionService`, `GpsSqlRepository`, `GpsService`)
1. **Coordinate & Timestamp Sanity (`normalizeAndClassifyGpsFix`):**
   - Rejects `NaN`, non-finite numbers, out-of-range coordinates (`lat` outside `[-90, 90]`, `lng` outside `[-180, 180]`), and Null Island `(0, 0)` fixes (`GPS_INVALID_COORDINATES`).
   - Rejects future timestamps exceeding `maxClockSkewSeconds` (`+120s` default, `GPS_CLOCK_SKEW`).
   - Rejects out-of-order older fixes (`recordedAt <= vehicle.lastGpsRecordedAt`, `STALE_TIMESTAMP_IGNORED`).
   - Flags teleportation spikes (`implied speed > 220 km/h`, `TELEPORTATION_SPIKE`, persisted on `gps_positions.is_spike_flagged = true`) without overwriting the vehicle's last valid `last_point` snapshot or Redis cache.
2. **Row-Locked Monotonic Persistence:**
   - Acquires `SELECT id FROM ... FOR UPDATE` locks in deterministic order `vehicles -> gps_devices` inside `prisma.$transaction`.
   - Inserts `gps_positions` with PostGIS `ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography` via parameterized `$queryRaw` (`apps/api/src/modules/gps/gps.sql.ts`).
   - Updates `vehicles` monotonically (`"last_gps_recorded_at" IS NULL OR "last_gps_recorded_at" < $recordedAt`) and writes Redis latest cache key `gps:vehicle:latest:<vehicleId>` (`EX 3600`).
3. **Freshness Honesty State Machine:**
   - Configurable via `SystemSetting` `'gps.freshness_thresholds'` (fallback `DEFAULT_GPS_THRESHOLDS`: `liveThresholdSeconds = 60`, `staleThresholdSeconds = 300`, `maxClockSkewSeconds = 120`, `maxSpeedKmh = 220`).
   - When polling, `liveThresholdSeconds` is bounded to `Math.max(base.liveThresholdSeconds, Math.ceil(1.5 * pollIntervalSeconds))`.
   - `OFFLINE` and `UNKNOWN` vehicles are never classified as `LIVE`. `GpsService.listLivePositions()` recomputes freshness against `nowUtc` at read time.
4. **Outage & Circuit Breaker Tracking (`GpsService` + `/api/v1/ready`):**
   - Tracks `GpsProviderOutage` rows in PostgreSQL; after `>= 5` consecutive poll failures transitions circuit state to `OPEN`; resolves open outages automatically on the next successful poll.
   - `GET /api/v1/ready` surfaces `checks.gps` (`provider`, `configured`, `healthy`, `circuitState`, `lastSuccessfulSyncAt`, `errorCode?`).
   - Admin endpoints under `/api/v1/admin/gps/*` (`health`, `devices` list/create/patch, `positions/live`, `vehicles/:vehicleId/history`, `poll-now`) enforce `@Roles(ADMIN)` and `gps:read` / `gps:manage`.

---

## 3. Background Worker Service (`apps/worker/`)

`@smart-fleet/worker` runs independently via `node dist/main.js` using `pg` (`$1, $2` parameterized SQL, zero Prisma runtime dependency), `ioredis`, and `bullmq`, exposing `GET /health` on `WORKER_HEALTH_PORT` (default `4001`) and updating `WORKER_HEARTBEAT_FILE` (`/tmp/worker-heartbeat`).

### 3.1 BullMQ Queues & Schedules (`apps/worker/src/worker.runtime.ts`)

| Queue Name | Schedule / Cadence | Processor | Core Responsibilities & Guarantees |
|---|---|---|---|
| `gps-poll` | Every `max(5, capabilities.recommendedPollIntervalSeconds)` seconds (when provider configured) | `runGpsPollJob` | Checks `CircuitBreaker` (`CLOSED -> OPEN -> HALF_OPEN`, single probe lock + `releaseHalfOpenProbe()`), consumes `TokenBucketRateLimiter` (`maxRequestsPerMinute` + `Retry-After`), polls active non-archived linked `gps_devices`, ingests via `vehicles -> gps_devices` `FOR UPDATE` transactions, updates Redis `gps:vehicle:latest:<vehicleId>`, opens/resolves `gps_provider_outages`, publishes `gps.position.updated` & `gps.outage.*` to `fleet:realtime:events`. |
| `gps-staleness-sweep` | Every `30s` | `runGpsStalenessSweepJob` | Evaluates active non-archived vehicles against `gps.freshness_thresholds`, updates only changed rows under `vehicles -> gps_devices` locks with optimistic `last_gps_recorded_at` / `location_freshness` guards, refreshes Redis cache, publishes `gps.freshness.changed`. |
| `fixed-trip-scheduler` | Every `6h` | `runFixedTripSchedulerJob` | Scans active non-archived `routes` across `FIXED_TRIP_HORIZON_DAYS` (default `14`), computes DST-exact `Africa/Cairo` UTC instants, clamps `total_seat_capacity` to active `defaultVehicle.seat_capacity`, inserts `FIXED_ROUTE` `SCHEDULED` trips idempotently (`ON CONFLICT ("route_id", "scheduled_departure_at") DO NOTHING`). |
| `gps-retention-pruner` | Cron `15 3 * * *` (`Africa/Cairo`) | `runGpsRetentionPrunerJob` | Deletes `gps_positions` older than `GPS_HISTORY_RETENTION_DAYS` (default `90`) in bounded CTE `LIMIT` batches (`gps_positions_received_at_idx`) without long table locks. |
| `expiry-sweep` | Every `60s` | `runExpirySweepJob` | Uses `FOR UPDATE SKIP LOCKED` + `UPDATE ... RETURNING` to expire overdue `PENDING` `bookings` (`hold_expires_at <= now()`) and `OPEN` `trip_requests` (`expires_at <= now()`), releases `booking_seats` & `booking_vehicles`, decrements `trips.booked_seats_count`, writes `booking_status_history`, and emits `booking.updated` / `trip_request.updated`. |

---

## 4. Realtime Socket.IO Gateway & Reconnect Snapshots (`apps/api/src/modules/realtime/`)

### 4.1 Transport, CORS & Redis Pub/Sub
- Mounted on `/socket.io` (aligned with `infra/nginx/default.conf`) via `RedisIoAdapter` (`apps/api/src/modules/realtime/redis-io.adapter.ts`).
- Enforces `CORS_ORIGINS` (`credentials: true`) at both HTTP CORS and Engine.IO `allowRequest` handshake levels; disables EIO3.
- Attaches `@socket.io/redis-adapter` (`pubClient` + `subClient`) for multi-instance horizontal fanout, degrading cleanly to single-node mode when `SKIP_DB_CONNECT_ON_BOOT=true`, `NODE_ENV=test`, or Redis is unreachable at startup.
- `RealtimeBridgeService` subscribes to both in-process `GpsEventsService` (RxJS) and Redis Pub/Sub channel `fleet:realtime:events` (`.duplicate()` subscriber).

### 4.2 Authentication, Rooms & Privacy Isolation (`RealtimeGateway`, `RealtimePublisherService`, `RealtimeSnapshotService`)
- **Handshake Auth:** Verifies `HS256` Bearer JWT from `handshake.auth.token` or `Authorization` header, requires `User.status === 'ACTIVE'` (`archivedAt === null`), resolves effective RBAC permissions via `RbacService`, and disconnects `SUSPENDED` / `ARCHIVED` `Driver` profiles immediately. Client-supplied `userId`, `role`, or `driverId` fields are ignored.
- **Auto-Joined Verified Rooms:**
  - `user:<userId>` (every authenticated socket)
  - `admin:fleet` (`ADMIN` with `gps:read` or `bookings:manage`)
  - `driver:<driverId>` (active non-suspended/non-archived `DRIVER`)
  - `customer:<userId>` (`CUSTOMER`)
- **Dynamic Room Subscriptions:**
  - `subscribe:trip` (`trip:<tripId>`) and `subscribe:booking` (`booking:<bookingId>`) validate UUIDs and enforce backend ownership (`ADMIN`, assigned active `DRIVER`, or owning/active-booking `CUSTOMER`). Unauthorized requests fail with `{ ok: false, errorCode: 'AUTH_FORBIDDEN' }` and write `AUTH_FORBIDDEN` to `AuditLog`.
- **Customer Telemetry & PII Guardrails:**
  - `isSpikeFlagged` GPS positions and `gps.outage.*` events are emitted exclusively to `admin:fleet` (never to drivers or customers).
  - Customer `trip:<tripId>` GPS updates are emitted **only** when `trip.status` is in `ACTIVE_TRIP_TRACKING_STATUSES` (`'DRIVER_ASSIGNED' | 'READY' | 'IN_PROGRESS'`), omitting `vehicleId`, `driverId`, `deviceId`, `externalDeviceId`, and `isSpikeFlagged`.
  - Customer `trip_request.updated` payloads replace `acceptedByDriverId` with boolean `driverAssigned`.
- **Reconnect Recovery:**
  - Both Socket.IO (`sync:snapshot` -> `realtime:snapshot`) and `GET /api/v1/realtime/snapshot` deliver a role-scoped state snapshot:
    - `ADMIN`: live fleet positions, freshness counts, and open outages.
    - `DRIVER`: current `VehicleAssignment` vehicle (with real-time freshness) + assigned trips.
    - `CUSTOMER`: own `PENDING`/`CONFIRMED` bookings + sanitized trip markers (`marker: null` outside `ACTIVE_TRIP_TRACKING_STATUSES`).

---

## 5. Matching Engine, Google Maps Routes & Degraded Fallback (`apps/api/src/modules/matching/`)

### 5.1 PostGIS Spatial Queries (`matching.sql.ts`)
- Strictly uses parameterized Prisma `$queryRaw` tagged templates (zero `$queryRawUnsafe` / `$executeRawUnsafe`).
- **Flexible Candidates (`FLEXIBLE_TRIP`):** Queries non-archived `vehicles` joined with active `vehicle_assignments` (`is_current = true`), `drivers`, `users`, active `booking_vehicles` locks, and active trip seat loads, computing `ST_Distance` / `ST_DWithin` against `vehicles.last_point`.
- **Fixed-Route Candidates (`FIXED_ROUTE`):** Queries active bookable `trips` (`SCHEDULED`, `ACCEPTING_REQUESTS`, `DRIVER_ASSIGNED`, `READY` with `scheduled_departure_at > now`) joined with active `routes`, `vehicles`, `drivers`, `users`, and `booking_vehicles`, evaluating corridor proximity (`ST_Distance`, `ST_DWithin`) and directional order (`ST_LineLocatePoint`) over `COALESCE(r."route_geometry", ST_MakeLine(t."origin_point"::geometry, t."destination_point"::geometry)::geography)`.

### 5.2 Hard Exclusions, Scoring & Integer Piaster Pricing (`matching.service.ts`)
- **Freshness Evaluation:** Re-evaluates `locationFreshness` in real time from `lastGpsRecordedAt` + `GpsIngestionService.getFreshnessThresholds()` — stale/offline vehicles are never treated as `LIVE`.
- **Hard Exclusions:** Reuses `evaluateCandidateHardExclusions` from `@smart-fleet/shared/contracts/matching` (`CAPACITY_FULL`, `VEHICLE_FULL_BOOKED`, `GPS_OFFLINE`, `GPS_STALE`, `GPS_UNKNOWN`, `DRIVER_UNAVAILABLE`, `VEHICLE_UNAVAILABLE`, `EXCESSIVE_DETOUR`), augmented with:
  - `Driver.user.status === 'ACTIVE'` and `archivedAt === null` enforcement (`DRIVER_UNAVAILABLE`).
  - `pickupDistanceMeters > weights.maxPickupDistanceMeters` (`EXCESSIVE_DETOUR`).
  - Fixed-route directional mismatch (`destinationRouteFraction <= pickupRouteFraction`) or off-corridor bounds (`ROUTE_MISMATCH`), plus `allowSeatBooking` / `allowFullVehicleBooking` enforcement.
- **Normalized Weighted Scoring (`[0, 1]`):**
  - Combines 5 normalized sub-scores (`etaScore`, `detourScore`, `corridorScore`, `freshnessScore`, `capacityFitScore`) weighted by `MatchingWeights` (`etaWeight`, `detourWeight`, `corridorAlignmentWeight`, `freshnessWeight`, `capacityFitWeight`, summing to `1.0 +/- 0.001`).
  - When `allowStaleVehicles === true`, `STALE` vehicles incur `freshnessScore = 0.4` plus multiplicative `stalePenalty` (`1 - stalePenalty`), keeping them ranked below comparable `LIVE` vehicles.
  - Deterministic sort: `eligible` desc (`true` first) -> `score` desc -> `etaMinutes` asc -> `vehicleId` asc -> `tripId` asc.
- **Estimated EGP Pricing:**
  - `FIXED_ROUTE`: uses authoritative `Trip.seatPrice * passengerCount` or `Trip.fullVehiclePrice` via `parseDecimalToPiasters` / `formatPiastersToDecimal`.
  - `FLEXIBLE_TRIP`: matches active `PricingRule` (vehicle-type match -> generic rule -> parameterized default `{ baseFare: "30.00", perKmRate: "8.50", minimumFare: "50.00" }`) using `Prisma.Decimal` + integer piaster rounding (`ZERO` floating-point drift).

### 5.3 Google Maps Routes Integration & Degraded Fallback (`google-maps.service.ts`)
- Reads `GOOGLE_MAPS_SERVER_API_KEY` from `ConfigService<AppEnv>` (never exposed in logs, responses, or error messages; scrubbed via `redactSensitiveText`).
- Calls Google Routes API `POST https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix` with `X-Goog-Api-Key`, field mask `originIndex,destinationIndex,status,condition,distanceMeters,duration`, `travelMode: 'DRIVE'`, `routingPreference: 'TRAFFIC_AWARE'`, and bounded `2500ms` `AbortController` timeout (only when `GOOGLE_MAPS_SERVER_API_KEY` is configured and `NODE_ENV !== 'test'`, or when a mock `fetch` is injected in tests).
- **Graceful Degraded Mode:** When `GOOGLE_MAPS_SERVER_API_KEY` is absent/empty (`degradedReason: 'MAPS_KEY_MISSING'`) or Google Routes returns a non-2xx HTTP error, network error, missing route element, or timeout (`degradedReason: 'MAPS_API_UNAVAILABLE'`), seamlessly falls back to the Cairo corridor estimator (`roadFactor = 1.35 * haversineMeters`, `35 km/h` average speed), returning `{ etaSource: 'ESTIMATED_FALLBACK', degradedMode: true, degradedReason }`.

### 5.4 Endpoints & Admin Weights (`matching.controller.ts`)
- `POST /api/v1/matching/search` (`@Public()` + `@OptionalAuth()`):
  - Validates coordinates with `geoPointSchema` (rejecting Null Island `(0,0)` and out-of-bounds WGS84 coordinates).
  - Role-aware projection: omits `driverId`, `driver` PII, `plateNumber`, `fleetCode`, `lastPosition`, and `scoreBreakdown` unless the caller is an authenticated `ADMIN` with `gps:read`.
- `GET /api/v1/admin/matching/weights` (`@Roles(ADMIN)` + `settings:read`): returns stored `SystemSetting` `'matching.weights'` or `DEFAULT_MATCHING_WEIGHTS`.
- `PUT /api/v1/admin/matching/weights` (`@Roles(ADMIN)` + `settings:manage`): validates non-negative weights summing to `1.0 +/- 0.001` and `stalePenalty` in `[0, 1]`, upserts `'matching.weights'`, and records `MATCHING_WEIGHTS_UPDATED` in `AuditLog` inside `$transaction`.

---

## 6. Environment Variables & Pending External Dependencies

| Variable | Component | Optional? | Purpose / Fallback Behavior |
|---|---|---|---|
| `GPS_PROVIDER` | API & Worker | Prod default `'manual'` (`'itrack'` optional) | `'mock'` in dev/test; `'manual'` default or `'itrack'` in production (`mock` blocked unless `ALLOW_MOCK_GPS_IN_PRODUCTION=true`) |
| `ITRACK_BASE_URL`, `ITRACK_AUTH_MODE`, `ITRACK_API_KEY`, `ITRACK_USERNAME`, `ITRACK_PASSWORD`, `ITRACK_WEBHOOK_SECRET` | API & Worker | Pending vendor docs | Metadata validated; live HTTP/webhook calls remain gated (`ITRACK_CONTRACT_NOT_FINALIZED`) until `docs/ITRACK_INTEGRATION_CONTRACT.md` §5 is signed off |
| `GPS_HISTORY_RETENTION_DAYS` | Worker | Optional (default `90`) | Retention window (`1..3650` days) for `gps-retention-pruner` |
| `FIXED_TRIP_HORIZON_DAYS` | Worker | Optional (default `14`) | Rolling trip generation window (`1..31` days) in `Africa/Cairo` |
| `WORKER_HEALTH_PORT`, `WORKER_HEARTBEAT_FILE` | Worker | Optional (`4001`, `/tmp/worker-heartbeat`) | Worker `GET /health` endpoint and container `HEALTHCHECK` heartbeat file |
| `GOOGLE_MAPS_SERVER_API_KEY` | API & Worker | Optional in dev & prod | Enables live Google Routes `computeRouteMatrix`; degrades cleanly to `ESTIMATED_FALLBACK` (`1.35x` Haversine @ `35 km/h`) when omitted or failing |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Web | Optional in dev | Browser Maps JS key (referrer-restricted in GCP; fallback map surface renders when empty) |

---

## 7. Verification Status & Local Runtime Boundary

- **Local Windows Dev Host Constraint:** Docker, PostgreSQL 16 + PostGIS 3.4, and Redis server runtimes are not installed on the local Windows development host.
- **What Ran Locally:** All Phase 3 & Phase 4 automated Vitest suites (`apps/api`, `apps/worker`, `packages/shared`) verified parameterized raw PostGIS SQL repositories (`gps.sql.ts`, `matching.sql.ts`, `trips.sql.ts`, `trip-requests.sql.ts`), BullMQ worker job processors (`gps-poll`, `gps-staleness-sweep`, `fixed-trip-scheduler`, `gps-retention-pruner`, `expiry-sweep`), and Redis Pub/Sub realtime bridging against deterministic in-memory/mock harnesses with row-lock and SQL boundary validation.
- **Pending Staging / Docker Verification:** Live execution against PostgreSQL 16 + PostGIS 3.4 (`ST_DWithin`, `ST_LineLocatePoint`, GIST exclusion constraints, `FOR UPDATE SKIP LOCKED`) and a live Redis instance awaits Docker Desktop or staging VPS provisioning.
