# High Speed Manual Operations & Platform Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild High Speed Transportation (`هاي سبيد للنقل`) to run end-to-end in **Manual Operations Mode (`GPS_PROVIDER=manual`)** with zero external GPS API dependency—while preserving optional `iTrack` hardware compatibility—and deliver a brand-new **Honed Concrete & Transit Emerald** visual identity across the public flagship site, customer booking flow, driver portal, and real operations admin command center.

**Architecture:** Preserve the battle-tested modular-monolith transactional core (`AuthModule`, `RbacModule`, `BookingsModule`, `IdempotencyService`, `PaymentsModule`, `NotificationsModule`, `AuditModule`, Coolify Docker Compose), extend PostgreSQL + PostGIS non-destructively in migration `0002_manual_fleet_ops` (`MANUAL_ADMIN`/`MANUAL_DRIVER` enum values, `is_manual_dispatch_enabled`, nullable `gps_positions.device_id`, RBAC permission backfill), make vehicle matching/GPS/worker/readiness manual-first with indefinite TTL for manual pins and bookable unassigned `SCHEDULED` fixed trips, and rebuild all frontend surfaces under a unified Concrete & Transit Emerald token system.

**Tech Stack:** TypeScript, NestJS, Prisma 6, PostgreSQL 16 + PostGIS 3.4, Redis + BullMQ, Socket.IO, Next.js 15, React 19, Tailwind CSS, GSAP + Lenis (`/` only), Vitest, `playwright-core`.

**Spec:** `docs/superpowers/specs/2026-12-12-manual-ops-redesign-design.md` (commit `7499e78`)

---

## Global Constraints

- **Zero External API Requirement:** Production defaults to `GPS_PROVIDER=manual` (`env.ts`, `apps/worker/src/config/env.ts`, `predeploy-check.sh`, `docker-compose.yml`, `docker-compose.prod.yml`) with zero outage alarms while keeping `itrack` and `mock` modes functional when explicitly selected.
- **Honest Manual Pin Semantics:** Manual pins (`positionSource IN ('MANUAL_ADMIN', 'MANUAL_DRIVER')`) remain `LIVE` indefinitely until updated, cleared (`{ clearLocation: true }`), or vehicle/driver becomes inactive—never auto-decayed by read paths or staleness sweeps; UI & DTOs expose explicit `telemetryMode` (`MANUAL | GPS | UNPINNED`) and Arabic origin labels (`تحديث يدوي بواسطة الإدارة` / `تحديث يدوي بواسطة السائق`).
- **New Visual Identity ("Concrete & Transit Emerald"):** Light canvas `#F4F5F3`, dark night asphalt `#0E1110`, graphite rail `#111413`, Transit Emerald primary `#0D6B4F` (light) / `#22A87E` (dark). Display typography `Noto Kufi Arabic` (`/` hero only); UI/dashboards strictly `IBM Plex Sans Arabic` + `IBM Plex Mono` (`tabular-nums` + `<Bdi ltr>`). Zero emojis anywhere in UI, zero AI purple glows/gradients, `letter-spacing: 0`, `>= 44px` interactive touch targets, zero horizontal overflow across `320px–1440px`.
- **RBAC & Security:** Backend validates `@Roles`, `@RequirePermissions`, and ownership (`DriverSelfController` resolves active vehicle server-side via active `Trip` then standing `VehicleAssignment`, ignoring any client `vehicleId`); update `apps/api/test/env-security.spec.ts` AST controller route assertions when adding endpoints.
- **No Fabricated Live Data:** Public `/` and `/admin` Overview render real hydrated API rows or honest empty/setup states—never fake placeholder departures or synthetic revenue bars.
- **NestJS Explicit DI:** Every injected constructor dependency in NestJS classes uses `@Inject(...)` cleanly for Vitest esbuild compatibility.

## Review Focus

1. **Nullable `device_id` Cascade Across API, Worker & Realtime:** `gps_positions.device_id` becomes `UUID NULL`; ensure Prisma, `gps.sql.ts`, `GpsPositionDto`, `CachedVehicleGpsSnapshot`, `workerGpsPositionUpdatedSchema`, `RealtimeSnapshotService`, and `GpsIngestionService` handle `deviceId: null` and `externalDeviceId: null` without throwing runtime Zod/serialization errors -> pinned in Task 1 & Task 2 (`schema-migration.test.ts`, `gps.spec.ts`, `realtime.spec.ts`, `worker.spec.ts`).
2. **Read-Time & Sweep Decay Guard on Manual Pins:** A vehicle manually pinned by Admin/Driver >10 minutes ago must still classify as `LIVE` across `GpsIngestionService.classifyLocationFreshness`, `GpsService`, `MatchingService`, `RealtimeSnapshotService`, and `gps-staleness-sweep` -> pinned in Task 2 (`gps.spec.ts`, `worker.spec.ts`) & Task 3 (`matching.spec.ts`).
3. **Coolify Existing-DB RBAC Upgrade Path:** `ensureCatalogSeeded()` only seeds missing role keys, so existing DB deployments upgrading to `0002` must receive `'driver:self:vehicle:update'` on `DRIVER` and `ADMIN` via idempotent `0002` SQL backfill -> pinned in Task 1 (`schema-migration.test.ts`) & Task 2 (`gps.spec.ts`).
4. **Driver Vehicle Spoofing Guard:** `PATCH /api/v1/driver/me/vehicle/location` must resolve only the authenticated driver's active `Trip` vehicle or current standing `VehicleAssignment`, returning `409` if unassigned and rejecting/ignoring forged `vehicleId` body fields -> pinned in Task 2 (`gps.spec.ts`).
5. **Unassigned Fixed Trips & Unpinned City-Wide Manual Dispatch:** Fixed-route `SCHEDULED` trips with `vehicleId = null` must not fail matching or frontend `isBookableMatchingCandidate`, and flexible manual mode (`GPS_PROVIDER=manual`) must return active `isManualDispatchEnabled = true` vehicles even with `lastPoint = null` or outside 15 km radius -> pinned in Task 3 (`matching.spec.ts`, `trip-requests.spec.ts`) & Task 5 (`customer-portal.spec.tsx`).

---

## File Structure Map

- **Shared Package (`packages/shared`):**
  - `src/enums.ts` (`GpsSource.MANUAL_ADMIN`, `GpsSource.MANUAL_DRIVER`, `TelemetryMode` / `deriveTelemetryMode`)
  - `src/contracts/gps.ts` (`CAIRO_HUB_PRESETS`, `TelemetryMode`, `ManualLocationUpdateInput`, `LiveVehiclePositionDto` + `GpsPositionDto` nullable `deviceId`)
  - `src/contracts/matching.ts` (`telemetryMode` / `allowManualFallback` / `positionSource` / `manualZoneNameAr` / `isManualDispatchEnabled` on matching types + updated `evaluateCandidateHardExclusions` + `TripKind.FIXED_ROUTE` unassigned scheduled trip guard)
  - `src/schemas/booking.ts` (re-export/manual location Zod schemas if shared)
- **Database & Migrations (`apps/api/prisma`):**
  - `schema.prisma` (`GpsSource` additions, `Vehicle.positionSource`, `Vehicle.manualZoneNameAr`, `Vehicle.isManualDispatchEnabled`, `GPSPosition.deviceId String?` & `device GPSDevice?`)
  - `migrations/0002_manual_fleet_ops/migration.sql` (non-destructive enum extend, column additions, `DROP NOT NULL`, RBAC backfill SQL)
- **Backend & Worker (`apps/api`, `apps/worker`, `infra`):**
  - `apps/api/src/config/env.ts`, `apps/worker/src/config/env.ts`, `infra/scripts/predeploy-check.sh`, `docker-compose.yml`, `docker-compose.prod.yml`
  - `apps/api/src/modules/rbac/rbac.constants.ts`
  - `apps/api/src/modules/gps/*` (`gps.schemas.ts`, `gps.sql.ts`, `gps-ingestion.service.ts`, `gps-provider.registry.ts`, `gps.service.ts`, `admin-gps.controller.ts`, `gps.events.ts`, `providers/manual-gps.provider.ts`)
  - `apps/api/src/modules/vehicles/*` (`vehicles.schemas.ts`, `vehicles.service.ts`, `admin-vehicles.controller.ts`)
  - `apps/api/src/modules/drivers/*` (`driver-self.controller.ts`, `drivers.service.ts`, `drivers.schemas.ts`)
  - `apps/api/src/modules/realtime/*` (`realtime.schemas.ts`, `realtime-snapshot.service.ts`, `realtime.types.ts`)
  - `apps/api/src/modules/matching/*` (`matching.sql.ts`, `matching.service.ts`)
  - `apps/api/src/modules/trip-requests/trip-requests.service.ts` & `trip-requests.sql.ts`
  - `apps/api/src/modules/health/health.service.ts`
  - `apps/worker/src/*` (`worker-gps-provider.ts`, `provider-registry.ts`, `worker.runtime.ts`, `jobs/gps-poll.processor.ts`, `jobs/gps-staleness-sweep.processor.ts`, `jobs/gps-retention-pruner.processor.ts`)
- **Design System & Frontend (`packages/config`, `apps/web`):**
  - `packages/config/tailwind/preset.ts`
  - `apps/web/src/styles/tokens.css`, `apps/web/src/app/globals.css`, `apps/web/src/lib/fonts.ts`, `apps/web/src/app/layout.tsx`, `apps/web/src/app/icon.svg`
  - `apps/web/src/components/ui/BrandMark.tsx`, `PortalHeader.tsx`, `apps/web/src/components/primitives/FreshnessBadge.tsx`, `StatusBadge.tsx`, `apps/web/src/components/DesignSystemShowcase.tsx`
  - `apps/web/src/components/customer/*` (`LandingPageClient.tsx`, `useLandingMotion.ts`, `CustomerBookingPortal.tsx`, `TripResultsList.tsx`, `BookingDetailClient.tsx`)
  - `apps/web/src/components/map/FleetMap.tsx`, `apps/web/src/components/map/map-geometry.ts`
  - `apps/web/src/components/admin/*` (`AdminShell.tsx`, `AdminUI.tsx`, `AdminOverviewClient.tsx`, `AdminMapClient.tsx`, `AdminVehiclesClient.tsx`, `AdminGpsIntegrationClient.tsx`, `AdminTripsClient.tsx`, `AdminTripRequestsClient.tsx`)
  - `apps/web/src/components/driver/DriverDashboardClient.tsx`
  - `apps/web/src/lib/*` (`admin-api.ts`, `customer-api.ts`, `driver-api.ts`, `realtime-client.ts`)

---

### Task 1: Shared Package Contracts, Cairo Hub Presets & DB Migration `0002`

**Files:**
- Modify: `packages/shared/src/enums.ts`
- Modify: `packages/shared/src/contracts/gps.ts`
- Modify: `packages/shared/src/contracts/matching.ts`
- Modify: `packages/shared/src/schemas/booking.ts` (and `index.ts` exports)
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/0002_manual_fleet_ops/migration.sql`
- Test: `packages/shared/test/enums.test.ts`, `packages/shared/test/gps.test.ts`, `packages/shared/test/matching.test.ts`, `apps/api/test/schema-migration.test.ts`

**Interfaces:**
- Produces in `@smart-fleet/shared`:
  - `GpsSource`: adds `'MANUAL_ADMIN'` and `'MANUAL_DRIVER'`
  - `TelemetryMode = 'MANUAL' | 'GPS' | 'UNPINNED'`
  - `deriveTelemetryMode(freshness: LocationFreshness, positionSource: GpsSource | null | undefined, hasCoordinates: boolean): TelemetryMode`
  - `GpsProviderMode = 'manual' | 'mock' | 'itrack'`
  - `CAIRO_HUB_PRESETS`: readonly `{ code: string; nameAr: string; nameEn: string; latitude: number; longitude: number }[]` (10 canonical Greater Cairo / Giza transit hubs)
  - `VehicleManualLocationSchema` & `DriverManualCheckInSchema` (rejecting Null Island `0,0`)
  - `evaluateCandidateHardExclusions(input: MatchingCandidateInput, nowUtc?: Date): VehicleExclusionReason[]` supporting `allowManualFallback?: boolean`, `isManualDispatchEnabled?: boolean`, `positionSource?: GpsSource | null`, and `TripKind.FIXED_ROUTE` unassigned scheduled trip rules.

- [ ] **Step 1: Write failing tests in `@smart-fleet/shared` and `schema-migration.test.ts`**
  Add assertions verifying:
  1. `GpsSource.MANUAL_ADMIN` & `GpsSource.MANUAL_DRIVER` exist; `deriveTelemetryMode('LIVE', 'MANUAL_ADMIN', true) === 'MANUAL'`; `CAIRO_HUB_PRESETS.length >= 8`.
  2. `evaluateCandidateHardExclusions`:
     - In manual mode (`allowManualFallback: true`): unpinned active vehicle (`gpsFreshness: 'UNKNOWN'`, `hasCoordinates: false`, `isManualDispatchEnabled: true`) has `0` exclusions; `isManualDispatchEnabled: false` yields `['VEHICLE_UNAVAILABLE']` for flexible trip.
     - Fixed route trip (`tripKind: TripKind.FIXED_ROUTE`) with `isScheduledUnassigned: true` and `gpsFreshness: 'UNKNOWN'` has `0` exclusions.
     - Hardware mode (`allowManualFallback: false`, `positionSource: 'ITRACK_POLL'`): `gpsFreshness: 'OFFLINE'` / `'STALE'` / `'UNKNOWN'` keeps strict GPS exclusion behavior.
  3. `schema-migration.test.ts` validates `0002_manual_fleet_ops/migration.sql` alters `"gps_source"`, adds `position_source`, `manual_zone_name_ar`, `is_manual_dispatch_enabled` on `"vehicles"`, drops `NOT NULL` on `"gps_positions"."device_id"`, and inserts `'driver:self:vehicle:update'` idempotently.

- [ ] **Step 2: Run shared + schema tests to verify they fail**
  Run: `pnpm.cmd --filter @smart-fleet/shared test && pnpm.cmd --filter @smart-fleet/api exec vitest run test/schema-migration.test.ts`
  Expected: FAIL on missing enum values, helper, presets, and `0002_manual_fleet_ops` migration file.

- [ ] **Step 3: Implement shared contracts, Cairo hub presets & `MatchingCandidateInput` updates**
  Update `packages/shared/src/enums.ts`, `contracts/gps.ts` (make `deviceId: string | null`, add `positionSource`, `manualZoneNameAr`, `telemetryMode`, `CAIRO_HUB_PRESETS`), `contracts/matching.ts` (`allowManualFallback`, `isManualDispatchEnabled`, `isScheduledUnassigned`, `positionSource`, `manualZoneNameAr`, `telemetryMode`), and Zod validation schemas for manual coordinate updates / hub check-in (explicitly rejecting `lat === 0 && lng === 0`). Rebuild `@smart-fleet/shared` (`pnpm.cmd --filter @smart-fleet/shared build`).

- [ ] **Step 4: Update `schema.prisma` and author additive SQL migration `0002_manual_fleet_ops/migration.sql`**
  - Update `schema.prisma` cleanly: `GpsSource` (`MANUAL_ADMIN`, `MANUAL_DRIVER`), `Vehicle` fields (`positionSource GpsSource?`, `manualZoneNameAr String? @db.VarChar(120)`, `isManualDispatchEnabled Boolean @default(true)`), `GPSPosition.deviceId String?` and `device GPSDevice?`.
  - Write `apps/api/prisma/migrations/0002_manual_fleet_ops/migration.sql` using `"gps_source"` (snake_case Postgres type name), `ADD COLUMN IF NOT EXISTS`, `ALTER COLUMN "device_id" DROP NOT NULL`, partial index on `(status, is_manual_dispatch_enabled) WHERE archived_at IS NULL`, and idempotent `INSERT INTO "permissions" ... ON CONFLICT ("code") DO NOTHING` + `INSERT INTO "role_permissions" ... ON CONFLICT ("role_id", "permission_id") DO NOTHING` granting `driver:self:vehicle:update` to `DRIVER` and `ADMIN` roles. Never reference new enum literal values in DML inside the same transaction!
  - Validate with `pnpm.cmd --filter @smart-fleet/api exec prisma validate` (and `prisma generate` if needed).

- [ ] **Step 5: Run tests to verify shared + schema migration pass**
  Run: `pnpm.cmd --filter @smart-fleet/shared test && pnpm.cmd --filter @smart-fleet/api exec vitest run test/schema-migration.test.ts`
  Expected: PASS (`0` failed).

- [ ] **Step 6: Commit Task 1**
  Commit changes in `packages/shared` and `apps/api/prisma`.

---

### Task 2: Manual Operations Backend, Worker Guards, Admin Pinning & Driver Check-In

**Files:**
- Modify: `apps/api/src/config/env.ts`, `apps/worker/src/config/env.ts`, `infra/scripts/predeploy-check.sh`, `docker-compose.yml`, `docker-compose.prod.yml`
- Modify: `apps/api/src/modules/rbac/rbac.constants.ts`
- Create: `apps/api/src/modules/gps/providers/manual-gps.provider.ts`
- Modify: `apps/api/src/modules/gps/gps.schemas.ts`, `gps.sql.ts`, `gps-ingestion.service.ts`, `gps-provider.registry.ts`, `gps.service.ts`, `gps.events.ts`, `admin-gps.controller.ts`, `gps.module.ts`
- Modify: `apps/api/src/modules/vehicles/vehicles.schemas.ts`, `vehicles.service.ts`, `admin-vehicles.controller.ts`, `vehicles.module.ts`
- Modify: `apps/api/src/modules/drivers/driver-self.controller.ts`, `drivers.service.ts`, `drivers.module.ts`
- Modify: `apps/api/src/modules/realtime/realtime.schemas.ts`, `realtime-snapshot.service.ts`, `realtime.types.ts`
- Modify: `apps/worker/src/providers/worker-gps-provider.ts`, `provider-registry.ts`, `worker.runtime.ts`, `jobs/gps-poll.processor.ts`, `jobs/gps-staleness-sweep.processor.ts`, `jobs/gps-retention-pruner.processor.ts`
- Test: `apps/api/test/env-security.spec.ts`, `apps/api/test/gps.spec.ts`, `apps/api/test/realtime.spec.ts`, `apps/api/test/fleet-assignments.spec.ts`, `apps/api/test/auth-rbac.spec.ts`, `apps/worker/test/worker.spec.ts`, `infra/tests/infra-config.test.mjs`

**Interfaces:**
- Consumes from Task 1: `GpsSource.MANUAL_ADMIN`, `GpsSource.MANUAL_DRIVER`, `CAIRO_HUB_PRESETS`, `deriveTelemetryMode`, `Vehicle.isManualDispatchEnabled`, nullable `GPSPosition.deviceId`.
- Produces:
  - `PERMISSIONS.DRIVER_SELF_VEHICLE_UPDATE = 'driver:self:vehicle:update'`
  - `PATCH /api/v1/admin/vehicles/:id/manual-location` (supports coordinates OR `{ clearLocation: true }`, optional `zoneNameAr`, `markActive`, `isManualDispatchEnabled`)
  - `PATCH /api/v1/driver/me/vehicle/location` (supports `{ hubCode }` OR `{ useDeviceGps: true, latitude, longitude }`; resolves vehicle strictly via active `Trip` then standing `VehicleAssignment`)
  - `GpsIngestionService.classifyLocationFreshness(...)` honoring `positionSource IN ('MANUAL_ADMIN', 'MANUAL_DRIVER') -> LIVE` indefinitely
  - `GPS_PROVIDER=manual` allowed in `production` env + Compose defaults (`${GPS_PROVIDER:-manual}`).

- [ ] **Step 1: Write failing tests covering Review Focus items #1–#4 & `GPS_PROVIDER=manual`**
  - Update/extend `env-security.spec.ts` (assert `GPS_PROVIDER=manual` succeeds in production while `mock` still fails, update exact AST route counts for the 2 new protected endpoints), `gps.spec.ts` (admin pin, `{ clearLocation: true }`, Null Island rejection, RBAC 403/permission denial, driver active `Trip` -> standing `VehicleAssignment` lookup, ignoring spoofed body `vehicleId`, manual pin skipping `classifyLocationFreshness` / `sweepStaleness` decay, nullable `deviceId` DTO mapping), `realtime.spec.ts` (`deviceId: null` Zod event & snapshot handling), `worker.spec.ts` (`manual` skips `gps-poll`, staleness SQL/handler skips `MANUAL_*`, retention pruner preserves `MANUAL_*`), and `infra-config.test.mjs`.

- [ ] **Step 2: Run targeted backend/worker/infra specs to confirm failures**
  Run: `pnpm.cmd --filter @smart-fleet/api exec vitest run test/env-security.spec.ts test/gps.spec.ts test/realtime.spec.ts` and `pnpm.cmd --filter @smart-fleet/worker test`
  Expected: FAIL on missing `manual` provider, endpoints, permissions, and nullable `deviceId` schemas.

- [ ] **Step 3: Enable `GPS_PROVIDER=manual` across API, Worker, Predeploy & Compose**
  Add `'manual'` to env validation in API (`apps/api/src/config/env.ts`), Worker (`apps/worker/src/config/env.ts`), `infra/scripts/predeploy-check.sh`, and default `${GPS_PROVIDER:-manual}` in `docker-compose.yml` & `docker-compose.prod.yml`. Register `ManualGpsProvider` & `WorkerGpsProviderRegistry` returning `{ configured: true, healthy: true, provider: 'manual', circuitState: 'CLOSED' }`. Return clean `409 Conflict` (`GPS_PROVIDER_MANUAL_MODE`) on external hardware `poll-now` / iTrack webhooks when running in `manual` mode.

- [ ] **Step 4: Implement Admin manual vehicle location (`VehiclesService` + `AdminVehiclesController`) & nullable `deviceId` pipeline**
  - Update `gps.sql.ts`, `gps.schemas.ts`, `gps-ingestion.service.ts`, `gps.service.ts`, `gps.events.ts`, `realtime.schemas.ts`, and `realtime-snapshot.service.ts` so `deviceId` & `externalDeviceId` accept `string | null`, expose `positionSource`, `manualZoneNameAr`, `isManualDispatchEnabled`, and `telemetryMode`, and `classifyLocationFreshness` / `sweepStaleness` never decay `MANUAL_ADMIN` or `MANUAL_DRIVER`.
  - Add `PATCH /api/v1/admin/vehicles/:id/manual-location` in `AdminVehiclesController` (`@Roles(UserRole.ADMIN)`, `@RequirePermissions(PERMISSIONS.VEHICLES_MANAGE)`) implemented inside `VehiclesService.updateManualLocation(...)` using `lockRowForUpdate('vehicles', id)` + immutable `GPSPosition` insert (for coordinate updates) or null reset + `AuditLog` + post-commit `GpsEventsService.emitPositionUpdated` (and cache eviction on `{ clearLocation: true }`).

- [ ] **Step 5: Implement Driver 1-tap hub/device GPS check-in (`DriverSelfController`) + Worker exemptions**
  - Add `PERMISSIONS.DRIVER_SELF_VEHICLE_UPDATE` to `rbac.constants.ts` and `DEFAULT_ROLE_PERMISSIONS.DRIVER` / `ADMIN`.
  - Add `PATCH /api/v1/driver/me/vehicle/location` in `DriverSelfController` (`@Roles(UserRole.DRIVER)`, `@RequirePermissions(PERMISSIONS.DRIVER_SELF_VEHICLE_UPDATE)`) resolving the authenticated driver's active `Trip` vehicle first, falling back to standing `VehicleAssignment`, validating operational status, calling shared manual-location transactional updater with `source = 'MANUAL_DRIVER'`, and ignoring any client `vehicleId`.
  - Update `worker.runtime.ts` (`skip gps-poll` in manual mode), `gps-staleness-sweep.processor.ts` (`AND COALESCE(position_source::text, '') NOT IN ('MANUAL_ADMIN', 'MANUAL_DRIVER')`), and `gps-retention-pruner.processor.ts` (`AND COALESCE(source::text, '') NOT IN ('MANUAL_ADMIN', 'MANUAL_DRIVER')`).

- [ ] **Step 6: Run API, Worker & Infra tests**
  Run: `pnpm.cmd --filter @smart-fleet/api test && pnpm.cmd --filter @smart-fleet/worker test && node infra/tests/infra-config.test.mjs`
  Expected: All specs PASS (`0` failed).

- [ ] **Step 7: Commit Task 2**
  Commit API, Worker, and Infra changes cleanly.

---

### Task 3: Manual-Aware Matching Engine, Unassigned Fixed Trips & Health Readiness

**Files:**
- Modify: `apps/api/src/modules/matching/matching.sql.ts`
- Modify: `apps/api/src/modules/matching/matching.service.ts`
- Modify: `apps/api/src/modules/trip-requests/trip-requests.service.ts`
- Modify: `apps/api/src/modules/trip-requests/trip-requests.sql.ts`
- Modify: `apps/api/src/modules/health/health.service.ts`
- Test: `apps/api/test/matching.spec.ts`, `apps/api/test/trip-requests.spec.ts`, `apps/api/test/health.controller.spec.ts`, `apps/api/test/booking-concurrency-security.spec.ts`

**Interfaces:**
- Consumes: `allowManualFallback`, `deriveTelemetryMode`, `Vehicle.isManualDispatchEnabled`, `GpsService.getReadinessTelemetry`.
- Produces:
  - `MatchingSqlRepository.findFlexibleVehicleCandidates`: includes unpinned & city-wide active manual-dispatch vehicles (`is_manual_dispatch_enabled = true`) when `includeManualCandidates: true`
  - `MatchingService.search` & `computeWeightedScore`: deterministic neutral fallback scoring when `etaMinutes === null`, honest manual ETA label metadata (`etaSource: 'ESTIMATED_FALLBACK'`, `telemetryMode`, `positionSource`, `manualZoneNameAr`), and unassigned `SCHEDULED` fixed-route trip eligibility (`vehicleId === null`)
  - `HealthService`: healthy `MANUALLY_OPERATED` telemetry readiness in `manual` mode.

- [ ] **Step 1: Write failing tests for manual matching, city-wide fallback, unassigned fixed trips & health**
  Add specs in:
  - `matching.spec.ts`:
    1. Flexible search in `GPS_PROVIDER=manual` returns pinned `MANUAL_ADMIN`/`MANUAL_DRIVER` vehicles first, then unpinned/out-of-radius `isManualDispatchEnabled = true` active vehicles with valid scores (never zeroed/excluded), while still excluding `isManualDispatchEnabled = false`, `MAINTENANCE`, `CAPACITY_FULL`, `hasFullVehicleLock`, and `DRIVER_UNAVAILABLE`.
    2. Fixed-route search returns `SCHEDULED` unassigned trips (`vehicleId = null`) and manual-operated trips (`locationFreshness = UNKNOWN` in manual mode) cleanly.
    3. Strict `itrack` mode continues rejecting `GPS_UNKNOWN`/`GPS_STALE`/`GPS_OFFLINE` unchanged.
  - `trip-requests.spec.ts`: eligible flexible driver dispatch filters on `isManualDispatchEnabled` cleanly in manual mode without excluding unpinned active drivers/vehicles.
  - `health.controller.spec.ts`: `getReadiness()` reports `{ status: 'ok', checks.gps.healthy: true, checks.gps.provider: 'manual' }` in `GPS_PROVIDER=manual` mode.

- [ ] **Step 2: Run matching, trip-requests & health tests to confirm failures**
  Run: `pnpm.cmd --filter @smart-fleet/api exec vitest run test/matching.spec.ts test/trip-requests.spec.ts test/health.controller.spec.ts`
  Expected: FAIL on unpinned manual exclusion and `MANUALLY_OPERATED` readiness checks.

- [ ] **Step 3: Update `MatchingSqlRepository`, `MatchingService`, `TripRequestsService` & `HealthService`**
  - Update SQL queries (`matching.sql.ts`, `trip-requests.sql.ts`) to select `position_source`, `manual_zone_name_ar`, `is_manual_dispatch_enabled`, handle `includeManualCandidates: boolean` for unpinned/out-of-radius manual vehicles ordered after in-radius pinned vehicles, and support fixed-route unassigned `SCHEDULED` trips cleanly.
  - Update `MatchingService.search()` and `computeWeightedScore(...)` with neutral fallback score calculations when distance/ETA are `null`, manual metadata propagation (`telemetryMode`, `positionSource`, `manualZoneNameAr`), and explicit fixed-route readiness resolution.
  - Update `HealthService` & `GpsService.getReadinessTelemetry` so `manual` mode returns healthy readiness (`provider: 'manual'`, `healthy: true`, `reasonCode: 'MANUAL_OPERATIONS_MODE'`).

- [ ] **Step 4: Run full API & shared test suites + concurrency check**
  Run: `pnpm.cmd --filter @smart-fleet/api test`
  Expected: All specs PASS cleanly including `booking-concurrency-security.spec.ts`.

- [ ] **Step 5: Commit Task 3**
  Commit matching, trip-requests, and health updates cleanly.

---

### Task 4: "Honed Concrete & Transit Emerald" Design System, Tokens & Primitives

**Files:**
- Modify: `packages/config/tailwind/preset.ts`, `packages/config/test/preset.test.ts`
- Modify: `apps/web/src/styles/tokens.css`, `apps/web/src/app/globals.css`, `apps/web/src/lib/fonts.ts`, `apps/web/src/app/layout.tsx`, `apps/web/src/app/icon.svg`
- Modify: `apps/web/src/components/ui/BrandMark.tsx`, `apps/web/src/components/ui/PortalHeader.tsx`
- Modify: `apps/web/src/components/primitives/FreshnessBadge.tsx`, `apps/web/src/components/primitives/StatusBadge.tsx`, `apps/web/src/components/DesignSystemShowcase.tsx`
- Test: `packages/config/test/preset.test.ts`, `apps/web/test/*` showcase & primitive assertions

**Interfaces:**
- Produces:
  - Light Concrete (`#F4F5F3`) + Night Asphalt (`#0E1110`) + Graphite Rail (`#111413`) + Transit Emerald (`#0D6B4F` light / `#22A87E` dark) CSS variables & Tailwind preset tokens
  - `font-display` (`Noto Kufi Arabic`) exposed alongside `--font-arabic` (`IBM Plex Sans Arabic`) & `--font-mono` (`IBM Plex Mono`) in `layout.tsx`
  - `FreshnessBadge` accepting `{ freshness, positionSource?, manualZoneNameAr?, lastUpdatedAt? }` displaying honest Arabic labels (`تحديث يدوي - الإدارة` / `تحديث يدوي - السائق` / `غير محدد الموقع` / `تتبع GPS مباشر`) with zero fake live claims and zero emojis.

- [ ] **Step 1: Write failing preset & primitive component tests**
  Update `packages/config/test/preset.test.ts` asserting Concrete & Transit Emerald hex ramp (`#F4F5F3`, `#111413`, `#0D6B4F`, `#22A87E`) and add `FreshnessBadge` assertions for `MANUAL_ADMIN`, `MANUAL_DRIVER`, and `UNKNOWN/UNPINNED` labels.

- [ ] **Step 2: Run config & web test subset to confirm failure**
  Run: `pnpm.cmd --filter @smart-fleet/config test && pnpm.cmd --filter @smart-fleet/web test`
  Expected: FAIL on updated color tokens and `FreshnessBadge` manual labels.

- [ ] **Step 3: Implement Concrete & Transit Emerald tokens, fonts, SVG icon, `BrandMark` & telemetry badges**
  - Update `packages/config/tailwind/preset.ts` & `apps/web/src/styles/tokens.css` + `globals.css` with exact tokens from Spec Section 4.1 (`letter-spacing: 0`, nested `--radius-*`, dark `[data-theme="dark"]` tokens, zero AI purple glows/blur-blobs, accessible `>= 4.5:1` muted inks `#5B655F`/`#8F9994`).
  - Configure `Noto_Kufi_Arabic` (`--font-display`) alongside `IBM_Plex_Sans_Arabic`, `IBM_Plex_Sans`, `IBM_Plex_Mono` in `lib/fonts.ts` and `app/layout.tsx`.
  - Refresh `icon.svg` and `BrandMark.tsx` (using `/high-speed-logo.png` cleanly on concrete/graphite surfaces).
  - Upgrade `FreshnessBadge.tsx`, `StatusBadge.tsx`, `PortalHeader.tsx`, and `DesignSystemShowcase.tsx`.

- [ ] **Step 4: Run config + web tests + typecheck**
  Run: `pnpm.cmd --filter @smart-fleet/config test && pnpm.cmd --filter @smart-fleet/web typecheck`
  Expected: PASS.

- [ ] **Step 5: Commit Task 4**
  Commit design system & primitives cleanly.

---

### Task 5: Flagship Public Landing Page `/` (MotionSites + Awwwards) & Customer Booking Flow

**Files:**
- Modify: `apps/web/src/lib/customer-api.ts`, `apps/web/src/lib/realtime-client.ts`, `apps/web/src/components/map/map-geometry.ts`
- Modify: `apps/web/src/components/customer/LandingPageClient.tsx`, `useLandingMotion.ts`
- Modify: `apps/web/src/components/customer/CustomerBookingPortal.tsx`, `TripResultsList.tsx`, `BookingDetailClient.tsx`
- Test: `apps/web/test/customer-portal.spec.tsx`

**Interfaces:**
- Consumes from Task 1 & 4: `CAIRO_HUB_PRESETS`, `FreshnessBadge`, `TelemetryMode`, `Noto Kufi Arabic` `font-display`, Concrete & Emerald tokens.
- Updates:
  - `isBookableMatchingCandidate(option)`: returns `option.eligible === true && option.bookingPolicy.canBook` cleanly for backend-eligible manual, unpinned manual dispatch, and unassigned scheduled fixed-route options (never client-blocking `MANUAL` / `UNPINNED` candidates).
  - `LandingPageClient`: quiet header, asymmetric split hero (`min-h-[calc(100svh-4.5rem)]`) with interactive Cairo corridor schematic synced to pickup/destination selectors, live hydrated fixed-route departures table (`getPublicRoutes()` + `getPublicTrips()`) with honest empty state when `0` trips exist, asymmetric operating-model contrast + vehicle tier tabs, architectural footer with discreet `/driver` & `/login?redirect=%2Fadmin` links, and reduced-motion-safe GSAP + Lenis waypoint rail (`opacity: 1` CSS rest state).

- [ ] **Step 1: Write failing customer portal & landing tests**
  Update `customer-portal.spec.tsx` to verify:
  1. `LandingPageClient` fetches live routes/trips without rendering fake hardcoded departure times when empty (`"تتم جدولة مواعيد الخطوط"` honest empty panel), and updates the interactive Cairo corridor node selection cleanly.
  2. `isBookableMatchingCandidate` accepts eligible manual (`MANUAL_ADMIN`/`MANUAL_DRIVER`), unpinned manual-dispatch (`telemetryMode: 'MANUAL', etaSource: 'ESTIMATED_FALLBACK'`), and unassigned `SCHEDULED` fixed-route options, while blocking `CAPACITY_FULL`/`ineligible` options.
  3. `TripResultsList` renders honest manual labels (`"جاهز للإسناد اليدوي"` / `"تحديث يدوي"`) without fake live GPS claims.

- [ ] **Step 2: Run customer portal tests to confirm failure**
  Run: `pnpm.cmd --filter @smart-fleet/web exec vitest run test/customer-portal.spec.tsx`
  Expected: FAIL on outdated `isBookableMatchingCandidate` and hardcoded landing departures.

- [ ] **Step 3: Implement `LandingPageClient`, `useLandingMotion`, `customer-api.ts` & Customer Booking components**
  Build the architectural Concrete & Emerald landing experience, wire live route/trip hydration, interactive schematic map highlights, GSAP/Lenis waypoint rail (with full `prefers-reduced-motion` cleanup), and upgrade `CustomerBookingPortal` / `TripResultsList` / `BookingDetailClient` / `map-geometry.ts` using `CAIRO_HUB_PRESETS` and honest manual telemetry states.

- [ ] **Step 4: Run customer portal tests & web typecheck**
  Run: `pnpm.cmd --filter @smart-fleet/web exec vitest run test/customer-portal.spec.tsx && pnpm.cmd --filter @smart-fleet/web typecheck`
  Expected: PASS.

- [ ] **Step 5: Commit Task 5**
  Commit public landing and customer booking changes cleanly.

---

### Task 6: Real Operations Admin Command Center, Interactive Pin Map, Driver Check-In, Full E2E & Production Push

**Files:**
- Modify: `apps/web/src/lib/admin-api.ts`, `apps/web/src/lib/driver-api.ts`
- Modify: `apps/web/src/components/map/FleetMap.tsx`
- Modify: `apps/web/src/components/admin/AdminShell.tsx`, `AdminUI.tsx`, `AdminOverviewClient.tsx`, `AdminMapClient.tsx`, `AdminVehiclesClient.tsx`, `AdminGpsIntegrationClient.tsx`, `AdminTripsClient.tsx`, `AdminTripRequestsClient.tsx`
- Modify: `apps/web/src/components/driver/DriverDashboardClient.tsx`
- Modify: `apps/web/test/admin-portal.spec.tsx`, `apps/web/test/driver-portal.spec.tsx`, `apps/web/test/auth-map-client.spec.tsx`, `apps/web/e2e/responsive-design-system.mjs`
- Modify: `docs/TEST_REPORT.md` (and relevant runbooks if ops flags changed)

**Interfaces:**
- Consumes from Task 2 & 4: `adminApi.updateVehicleManualLocation(id, payload)`, `driverApi.checkInVehicleLocation(payload)`, `CAIRO_HUB_PRESETS`, `FreshnessBadge`, Concrete/Emerald CSS tokens & dark operations theme support.
- Adds to `FleetMap`: optional `interactivePinMode?: boolean` and `onMapCoordinatePick?: (lat: number, lng: number) => void` for `/admin/map` click-to-pin dispatch.

- [ ] **Step 1: Write failing tests for Admin Overview visualizations, Pin Map, Vehicles Manual Pin & Driver 1-Tap Check-In**
  Update `admin-portal.spec.tsx`, `driver-portal.spec.tsx`, and `auth-map-client.spec.tsx` verifying:
  1. `AdminOverviewClient` renders setup progress strip when fleet/routes empty, computes 7-Day Cash vs Online SVG bar chart & Fleet Readiness breakdown bar strictly from fetched `/admin/payments` & `/admin/vehicles` data (never hardcoded random figures), and executes inline `OPEN TripRequest` assign/reject actions cleanly inside `AdminOverviewClient`.
  2. `AdminVehiclesClient` and `AdminMapClient` submit `PATCH /admin/vehicles/:id/manual-location` (hub preset, custom/clicked coords, `clearLocation`, and `isManualDispatchEnabled` toggle).
  3. `AdminGpsIntegrationClient` clearly shows **Manual Operations Mode Active** when `provider === 'manual'` with zero false outage alerts while preserving iTrack device CRUD.
  4. `DriverDashboardClient` renders **"تحديث موقعي الحالي"** (`CAIRO_HUB_PRESETS` 1-tap buttons + geolocation button) calling `PATCH /driver/me/vehicle/location` cleanly.

- [ ] **Step 2: Run admin/driver/map tests to confirm failures**
  Run: `pnpm.cmd --filter @smart-fleet/web exec vitest run test/admin-portal.spec.tsx test/driver-portal.spec.tsx test/auth-map-client.spec.tsx`
  Expected: FAIL on new Overview charts/actions, manual location modal, and Driver 1-tap check-in.

- [ ] **Step 3: Implement Admin Command Center (`/admin/*`), Interactive Map Pinning & Driver Check-In**
  - Update `admin-api.ts` & `driver-api.ts` with typed `updateVehicleManualLocation` and `checkInVehicleLocation` calls + extended manual vehicle DTO fields.
  - Upgrade `AdminShell.tsx` (organized 4-group sidebar + top operational status pill `"وضع التشغيل: يدوي (بدون GPS خارجي)"` + quick actions + light/dark operations toggle), `AdminOverviewClient.tsx` (setup onboarding strip, asymmetric headline metrics strip, accessible RTL 7-Day Cash vs Online SVG bar chart, Fleet Readiness horizontal bar, inline `OPEN` `TripRequest` assign/reject modal), `FleetMap.tsx` + `AdminMapClient.tsx` (click-to-pin + hub presets + Manual/GPS/Unpinned filter), `AdminVehiclesClient.tsx` (manual pin modal + dispatch toggle), `AdminGpsIntegrationClient.tsx` (clear Manual vs External GPS operating mode panel), and `DriverDashboardClient.tsx` (prominent 1-Tap Cairo Hub + GPS Check-In widget).

- [ ] **Step 4: Run complete monorepo verification (`typecheck`, `lint`, `build`, all Vitest suites, `infra-config.test.mjs`, and 11-viewport Playwright RTL E2E)**
  1. `pnpm.cmd typecheck`
  2. `pnpm.cmd lint`
  3. `pnpm.cmd build`
  4. `pnpm.cmd --filter @smart-fleet/shared test && pnpm.cmd --filter @smart-fleet/config test && pnpm.cmd --filter @smart-fleet/api test && pnpm.cmd --filter @smart-fleet/worker test && pnpm.cmd --filter @smart-fleet/web test`
  5. `node infra/tests/infra-config.test.mjs`
  6. Update `apps/web/e2e/responsive-design-system.mjs` if needed for new landing/admin/driver selectors & color tokens, compile production `apps/web`, start Next.js server, and run full Playwright matrix across all 10 portrait widths (`320..1440`) + `844x390` landscape verifying `0` errors, `0` horizontal overflow, `dir="rtl"`, and `>= 44px` touch targets.

- [ ] **Step 5: Update Documentation (`TEST_REPORT.md` & affected docs), Final Review, Commit & Push `origin/main`**
  Record observed test & E2E results in `docs/TEST_REPORT.md`, run final clean git check, commit Task 6 + report updates, and `git push origin main` so Coolify deploys directly cleanly.
