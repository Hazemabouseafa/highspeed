# Phase 6 QA, Security & Responsive Verification Report (`TEST_REPORT.md`)

**Date:** 2026-12-09  
**Phase / Task:** Phase 6 — Task 6.1 (Full QA, Security Audit, 10-Viewport + Landscape RTL E2E & Verification Report)  
**Branch:** `feat/phase3-7`  
**Verification Host:** Windows 11 (`pnpm.cmd`, Node.js, Vitest v4.1.12, Next.js 15.5.29 production server, headless Chromium via `playwright-core`)

---

## 1. Executive Summary

All automated build, schema validation, static typechecking, strict zero-warning ESLint, unit/integration test suites (`410` tests across `33` test files: `32` Vitest specs + `1` Node test runner file), compiled API/Worker dry-boot checks, static TypeScript AST security & RBAC controller audits (`31` controller files / `32` `@Controller` classes / `96` routes), and the expanded **231-check 10-viewport + mobile landscape Playwright RTL E2E matrix** exited **`0`** with **0 failures, 0 skipped tests, 0 console/page errors, and 0 horizontal overflow**.

> [!IMPORTANT]
> **Honest Runtime Environment Boundary:** The local Windows verification host has **no Docker daemon, live PostgreSQL + PostGIS instance, or Redis server** running. Accordingly, database migrations, PostGIS spatial SQL execution, PostgreSQL `EXCLUDE USING gist` exclusion constraints under multi-connection concurrency, BullMQ runtime workers, Socket.IO Redis adapter scaling, real `iTrack` GPS polling, live merchant payment gateway webhooks, and Staging VPS Coolify backup/restore drills remain **Pending Staging/Docker Execution** (detailed in Section 7).

---

## 2. Scope, Methodology & Build Verification

Every verification command below ran **after** the final code/test edit (`CustomerBookingPortal.tsx`, `DriverPaymentsClient.tsx`, `matching.sql.ts`, `matching.spec.ts`, `booking-concurrency-security.spec.ts`, `env-security.spec.ts`, `admin-portal.spec.tsx`, `customer-portal.spec.tsx`, `driver-portal.spec.tsx`, and `apps/web/e2e/responsive-design-system.mjs`):

| Check | Exact Command | Observed Outcome | Exit Code |
|---|---|---|---|
| **Prisma Schema Validation** | `DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/smart_fleet" pnpm.cmd --filter @smart-fleet/api prisma:validate` | `The schema at prisma\schema.prisma is valid 🚀` | `0` |
| **Package & App Builds** | `pnpm.cmd --filter @smart-fleet/config build && @smart-fleet/shared build && @smart-fleet/api build && @smart-fleet/worker build && @smart-fleet/web build` | All 5 workspaces compiled cleanly; Next.js built all 34 static/dynamic App Router routes with zero lint/type warnings | `0` |
| **API Compiled Boot Smoke** | `SKIP_DB_CONNECT_ON_BOOT=true` compiled `apps/api/dist/app.module` `NestFactory.createApplicationContext` init + close | `API_APP_MODULE_BOOT_OK` | `0` |
| **Worker Dry-Run Boot Smoke** | `SKIP_WORKER_CONNECT_ON_BOOT=true node apps/worker/dist/main.js --dry-run` | `Worker health HTTP server listening on 0.0.0.0:4001`, `Worker booted with SKIP_WORKER_CONNECT_ON_BOOT=true`, `Worker shutdown complete` | `0` |
| **Monorepo Typecheck** | `pnpm.cmd -r typecheck` (`tsc --noEmit` across all 5 TS workspaces) | 5/5 passed (`config`, `shared`, `api`, `worker`, `web`) | `0` |
| **Monorepo Lint** | `pnpm.cmd -r lint` (`eslint . --max-warnings 0` across all 5 TS workspaces) | 5/5 passed with 0 errors and 0 warnings | `0` |
| **Workspace Vitest Suite** | `pnpm.cmd -r test` | 32 test files passed, **396/396 tests passed** (0 failed, 0 skipped) | `0` |
| **Infrastructure Config Suite** | `node infra/tests/infra-config.test.mjs` | 2 suites passed, **14/14 tests passed** (0 failed, 0 skipped) | `0` |
| **Playwright RTL E2E Matrix** | `pnpm.cmd --filter @smart-fleet/web test:e2e` | **231/231 checks passed** against `next start`, 0 console/page errors, 0 horizontal overflow | `0` |

---

## 3. Per-Workspace & Per-Test-File Breakdown

### 3.1 Summary by Workspace

| Workspace | Runner | Files Passed | Passed | Failed | Skipped |
|---|---|---:|---:|---:|---:|
| `@smart-fleet/config` | Vitest v4.1.12 | 1 | 4 | 0 | 0 |
| `@smart-fleet/shared` | Vitest v4.1.12 | 7 | 131 | 0 | 0 |
| `@smart-fleet/api` | Vitest v4.1.12 | 17 | 158 | 0 | 0 |
| `@smart-fleet/worker` | Vitest v4.1.12 | 1 | 17 | 0 | 0 |
| `@smart-fleet/web` | Vitest v4.1.12 + jsdom | 6 | 86 | 0 | 0 |
| `infra` | `node --test` | 1 | 14 | 0 | 0 |
| **Automated Unit / Integration Total** | — | **33** | **410** | **0** | **0** |
| `@smart-fleet/web` (E2E) | `playwright-core` + `next start` | 1 (`responsive-design-system.mjs`) | **231 checks** | **0** | **0** |

### 3.2 Per-File Verbatim Counts

#### `packages/config` (4/4)
- `packages/config/test/preset.test.ts`: **4 passed** (Tailwind preset RTL token mapping, font stacks, surface & contrast tokens)

#### `packages/shared` (131/131)
- `packages/shared/test/enums.test.ts`: **5 passed**
- `packages/shared/test/formatting.test.ts`: **6 passed** (Cairo `Africa/Cairo` formatting, Western digits `ar-EG`, EGP piasters)
- `packages/shared/test/gps.test.ts`: **6 passed** (Null Island `(0,0)`, WGS84 bounds, freshness thresholds, teleportation spike math)
- `packages/shared/test/payment.test.ts`: **3 passed**
- `packages/shared/test/matching.test.ts`: **5 passed** (`evaluateCandidateHardExclusions`, weight bounds)
- `packages/shared/test/state-machines.test.ts`: **73 passed** (`BookingStatus`, `PaymentStatus`, `TripStatus`, `TripRequestStatus` exhaustive transition matrix)
- `packages/shared/test/schemas.test.ts`: **33 passed** (Zod `.strict()` validation, Egypt phone normalization, `FULL_VEHICLE` / `SEAT` rules)

#### `apps/api` (158/158)
- `apps/api/test/auth-rbac.spec.ts`: **13 passed**
- `apps/api/test/booking-concurrency-security.spec.ts`: **8 passed**
- `apps/api/test/bookings.spec.ts`: **13 passed**
- `apps/api/test/bootstrap-admin.spec.ts`: **8 passed**
- `apps/api/test/env-security.spec.ts`: **12 passed** (includes TypeScript AST static scanner self-checks + Phase 6 static SQL/secrets & 31-controller-file / 32-class / 96-route RBAC scan)
- `apps/api/test/fleet-assignments.spec.ts`: **9 passed**
- `apps/api/test/gps.spec.ts`: **12 passed**
- `apps/api/test/health.controller.spec.ts`: **8 passed**
- `apps/api/test/infrastructure-services.spec.ts`: **6 passed**
- `apps/api/test/matching.spec.ts`: **7 passed**
- `apps/api/test/password-jwt.spec.ts`: **7 passed**
- `apps/api/test/payments-notifications.spec.ts`: **11 passed**
- `apps/api/test/realtime.spec.ts`: **9 passed**
- `apps/api/test/routes-trips.spec.ts`: **11 passed**
- `apps/api/test/schema-migration.test.ts`: **7 passed**
- `apps/api/test/settings-audit.spec.ts`: **8 passed**
- `apps/api/test/trip-requests.spec.ts`: **9 passed**

#### `apps/worker` (17/17)
- `apps/worker/test/worker.spec.ts`: **17 passed** (`expiry-sweep`, `gps-poll`, `gps-staleness-sweep`, `gps-retention-pruner`, `fixed-trip-scheduler`, `WorkerRuntime` dry-run)

#### `apps/web` (86/86 Vitest + 231/231 Playwright Checks)
- `apps/web/test/tokens.test.ts`: **4 passed**
- `apps/web/test/primitives.test.tsx`: **12 passed**
- `apps/web/test/auth-map-client.spec.tsx`: **20 passed**
- `apps/web/test/driver-portal.spec.tsx`: **15 passed**
- `apps/web/test/customer-portal.spec.tsx`: **17 passed**
- `apps/web/test/admin-portal.spec.tsx`: **18 passed**
- `apps/web/e2e/responsive-design-system.mjs`: **231 passed**

#### `infra` (14/14)
- `infra/tests/infra-config.test.mjs`: **14 passed** (`Dockerfile` non-root + healthcheck, `docker-compose.prod.yml` data persistence & private DB/Redis, `nginx/default.conf`, `bash -n` + LF checks, `predeploy-check.sh` / `restore.sh` guards, all 9 Phase 7 runbooks cross-reference & safety checks, and synthetic `.env` `--env-file` predeploy validation)

---

## 4. Critical Security & Concurrency Test Matrix (8 CRITICAL Cases)

All 8 CRITICAL security & concurrency flows are verified end-to-end in `apps/api/test/booking-concurrency-security.spec.ts` (backed by in-memory transactional row-locking, `P2002`/`23P01` error simulation, and real NestJS HTTP pipeline + `JwtAuthGuard` + `RolesGuard` + `PermissionsGuard` + `OwnershipService`), plus companion domain specs:

| # | Critical Requirement | Exact Test File & Case Name | Companion Suites | Status |
|---|---|---|---|---|
| **0** | Async `confirmIntent` `PENDING` non-failure + later webhook settle | `booking-concurrency-security.spec.ts`: `0. Async confirmIntent returning PENDING keeps Payment & Booking PENDING without falling through to FAILED, then settles PAID via later webhook` | `payments-notifications.spec.ts` | **PASS** (in-memory DB harness) |
| **1** | Simultaneous Last-Seat Contention (`Promise.all`: strictly 1 wins `201`, others `409`, 0 oversell) | `booking-concurrency-security.spec.ts`: `1. Simultaneous Last-Seat Contention (Promise.all): strictly 1 wins (201), others 409, zero oversell or negative seats` | `bookings.spec.ts`, `schema-migration.test.ts` | **PASS** (in-memory lock harness; live Postgres `23P01`/row-lock pending Staging) |
| **2** | `SEAT` vs `FULL_VEHICLE` Simultaneous Conflict & Mutual Exclusion | `booking-concurrency-security.spec.ts`: `2. SEAT vs FULL_VEHICLE Simultaneous Conflict (Promise.all) & sequential mutual-exclusion rejections` | `bookings.spec.ts`, `schema-migration.test.ts` | **PASS** (in-memory harness; live Postgres `EXCLUDE USING gist` pending Staging) |
| **3** | Dual/Multi-Driver Simultaneous `TripRequest` Acceptance (`Promise.all`: 1 wins, 0 orphan `Trip`s) | `booking-concurrency-security.spec.ts`: `3. Dual/Multi-Driver Simultaneous TripRequest Acceptance (Promise.all): strictly 1 wins, zero orphan Trips or duplicate Bookings` | `trip-requests.spec.ts` | **PASS** (in-memory harness) |
| **4** | Concurrent `Idempotency-Key` Replay/Mismatch Attacks & Webhook Deduplication | `booking-concurrency-security.spec.ts`: `4. Concurrent Idempotency-Key Replay & Mismatch Attacks + Webhook Deduplication` | `bookings.spec.ts`, `payments-notifications.spec.ts` | **PASS** |
| **5** | Payment Security & Webhook Integrity (raw-body HMAC, amount/currency tampering, cash spoofing, refund bounds including negative/zero/over-limit/partial/full/post-refund) | `booking-concurrency-security.spec.ts`: `5. Payment Security & Webhook Integrity (HMAC tampering, amount/currency tampering, cash spoofing, refund boundaries)` | `payments-notifications.spec.ts` | **PASS** |
| **6** | Frontend Confirmation / Price Spoofing Block & Unauthorized Booking Mutations | `booking-concurrency-security.spec.ts`: `6. Frontend Confirmation / Price Spoofing Block & Unauthorized Booking Mutations` | `bookings.spec.ts`, `trip-requests.spec.ts`, `customer-portal.spec.tsx` | **PASS** |
| **7** | State Separation Verification (`BookingStatus`, `PaymentStatus`, `TripStatus` independent evolution & transition guards) | `booking-concurrency-security.spec.ts`: `7. State Separation Verification: independent BookingStatus, PaymentStatus, and TripStatus evolution without collapsing enums` | `packages/shared/test/state-machines.test.ts`, `routes-trips.spec.ts` | **PASS** |

---

## 5. 10-Viewport + Landscape Playwright RTL E2E Matrix (`apps/web/e2e/responsive-design-system.mjs`)

Executed against a real compiled Next.js 15.5.29 production server (`next start`) in headless Chromium with `locale: 'ar-EG'` and intercepted `/api/v1/**` mocks:

- **10 Required Portrait Viewports:** `320x640`, `360x780`, `375x812`, `390x844`, `414x896`, `430x932`, `768x1024`, `1024x768`, `1280x800`, `1440x900`
- **Mobile Landscape Viewport:** `844x390`

| Portal / Flow | Routes Covered | Viewports Covered | Checks | Verified Invariants |
|---|---|---|---:|---|
| **Public & Customer Pages** | `/`, `/design-system`, `/book`, `/trips`, `/bookings`, `/login`, `/register` | All 11 viewports (`320..1440` + `844x390`) | **77** | `lang="ar"`, `dir="rtl"`, `scrollWidth === clientWidth`, all visible interactive controls `>= 44px`, `/design-system` `BottomSheet` snap toggle, `[data-surface="driver"][data-theme="dark"]` `#141415` token specificity, mobile Admin `<dialog>` open/close |
| **Customer Interactive Booking Flow** | `/book` -> `POST /bookings` (`Idempotency-Key`) -> `/bookings/[id]` | `390x844`, `844x390`, `1280x800` | **3** | `BottomSheet` expand keeps `scrollWidth <= clientWidth`, `BookingStickyCta` primary button `48px`, booking detail `SF-CUST-E2E-1` renders with 0 errors/overflow |
| **Driver Mobile-First Portal** | `/driver`, `/driver/requests`, `/driver/payments`, `/driver/profile` | All 11 viewports (`320..1440` + `844x390`) | **44** | `0 <table>` elements across all routes/viewports, primary thumb CTAs `>= 48px`, all targets `>= 44px`, 0 overflow, `/driver/payments` cash collection `ConfirmDialog` + `.sf-input-shell` receipt flow at `320x640` |
| **Admin Portal (Core 6 Routes)** | `/admin`, `/admin/map`, `/admin/vehicles`, `/admin/bookings`, `/admin/payments`, `/admin/settings` | All 11 viewports (`320..1440` + `844x390`) | **66** | `ResponsiveDataView` uses stacked mobile cards (`table: block`, `thead: none`) at `320..430px` and semantic `role="region"` `tabindex="0"` desktop tables (`table: table`, visible `thead`) at `768..1440px` + `844x390`; mobile Admin `<dialog>` drawer open/close at `320px` & `768px` |
| **Admin Portal (Remaining 13 of 19 Routes)** | `/admin/trips`, `/admin/route-stops`, `/admin/pricing`, `/admin/roles`, `/admin/trip-requests`, `/admin/drivers`, `/admin/routes`, `/admin/customers`, `/admin/reports`, `/admin/notifications`, `/admin/gps-integration`, `/admin/payment-settings`, `/admin/audit-logs` | `320x640`, `768x1024`, `1440x900` | **39** | Same RTL, `>= 44px` touch target, zero overflow, and `ResponsiveDataView` container-query invariants across all remaining 13 routes (all 19 `/admin/*` routes verified) |
| **Admin Interactive Filter & `<dialog>` Flows** | `/admin/bookings` (filter + cancel `<dialog>`), `/admin/vehicles` (assign `<dialog>`) | `375x812`, `1280x800` | **2** | Status filter `#bookings-status` + `تطبيق التصفية`, native `<dialog open>` renders with `scrollWidth <= clientWidth`, `>= 44px` dialog submit CTA, clean close & feedback banner |
| **Total Playwright E2E Checks** | **31 unique routes across all 3 portals** (`8` Customer/Public incl. `/bookings/[id]` + `4` Driver + `19` Admin) | **10 Portrait + Landscape** | **231** | **231 passed, 0 console/page errors, 0 horizontal overflow** |

---

## 6. Security & Static Audit Summary

All 5 static security invariants (plus synthetic scanner self-checks) are enforced deterministically via TypeScript AST & regex checks in `apps/api/test/env-security.spec.ts` (`Phase 6 Static Security & Controller RBAC Audit`) and passed in the final `pnpm.cmd -r test` run:

1. **Zero Unsafe Raw SQL (`apps/api/src`, `apps/worker/src`):**
   - `0` occurrences of `$queryRawUnsafe`, `$executeRawUnsafe`, `Prisma.raw`, or non-tagged `$queryRaw(...)` / `$executeRaw(...)` calls in `apps/api/src`. All `23` raw SQL invocations (`19` `$queryRaw` + `4` `$executeRaw` across `prisma-locks.ts`, `prisma.service.ts`, `gps.sql.ts`, `matching.sql.ts`, `routes.sql.ts`, `trips.sql.ts`, and `trip-requests.sql.ts`) are verified via TypeScript AST to be tagged template literals using bound parameters.
   - `0` occurrences of unparameterized `${...}` template interpolation, string concatenation, or non-literal SQL arguments across all **`36` SQL-executing `.query(...)` / `.query<T>(...)` call sites across `apps/worker/src` (`38` total `.query` calls including the `2` typed parameterized wrapper pass-throughs `pool.query(sql, ...)` / `client.query(sql, ...)` in `common/db.ts`)**, covering ALL worker job files (`expiry-sweep.processor.ts`, `fixed-trip-scheduler.processor.ts`, `gps-poll.processor.ts`, `gps-retention-pruner.processor.ts`, `gps-staleness-sweep.processor.ts`, `gps-thresholds.ts`), `common/db.ts`, and `worker.runtime.ts`.
2. **Zero `localStorage` Token/Secret Persistence (`apps/web/src`):**
   - `0` references to `localStorage` anywhere in `apps/web/src`. Access tokens stay strictly in memory (`api-client.ts`), refresh tokens stay in `HttpOnly` `SameSite=Lax` cookies (`sf_refresh_token`), and only non-sensitive UI search drafts use `sessionStorage` (`draft-storage.ts`).
3. **Zero Server Secret Exposure (`apps/web/src`):**
   - `0` references to `ITRACK_API_KEY`, `ITRACK_USERNAME`, `ITRACK_PASSWORD`, `ITRACK_WEBHOOK_SECRET`, `ITRACK_BASE_URL`, `ITRACK_AUTH_MODE`, `PAYMENT_WEBHOOK_SECRET`, `GOOGLE_MAPS_SERVER_API_KEY`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, or `JWT_ACCESS_SECRET` in `apps/web/src`.
4. **Zero Legacy Vendor Coupling (`apps/`, `packages/`):**
   - `0` references to legacy `Sha7nawy` branding or vendor adapters across `apps/` and `packages/`.
5. **100% Controller Route Authorization Coverage (`apps/api/src/modules/`):**
   - Parsed via TypeScript AST across all **31 NestJS controller files** (`32` `@Controller` classes) and **96 HTTP routes** under `apps/api/src/modules/`, inspecting each class's and each handler method's own contiguous decorator block without adjacent-method bleed:
     - **13 `@Public()` routes** (`GET /health`, `GET /ready`, `GET /settings/public`, `GET /routes`, `GET /routes/:id`, `GET /trips`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /matching/search` with `@OptionalAuth()`, `POST /bookings/quote` with `@OptionalAuth()`, and `POST /webhooks/payments/:providerKey` protected by raw-body `HMAC-SHA256` + timestamp + replay guard).
     - **83 authenticated routes** — every single one enforces explicit `@Roles(...)` **and** `@RequirePermissions(...)`, cross-checked against `docs/PERMISSIONS_MATRIX.md` (`0` unprotected routes).
   - Global guard chain `ThrottlerGuard -> JwtAuthGuard -> RolesGuard -> PermissionsGuard` plus `OwnershipService` (`assertCustomerOwns`, `assertDriverOwns`) and Socket.IO `RealtimeGateway` JWT/room ownership enforcement are verified in `auth-rbac.spec.ts` and `realtime.spec.ts`.

### Phase 6 Minor Fixes Applied During QA Sweep (TDD)
1. **`apps/web/src/components/customer/CustomerBookingPortal.tsx`:** Updated `BookingStickyCta` `disabled` prop and `handlePrimarySubmit` guard to check `!selectedTripAvailable` as well as `!selectedTrip` when a catalog reload is in flight after changing `seatCount` or `bookingType` (with regression test in `apps/web/test/customer-portal.spec.tsx`).
2. **`apps/web/src/components/driver/DriverPaymentsClient.tsx`:** Added `suspended` early loop exit (`break`) in `fetchAllCashBookings` so chunked manifest fetching stops immediately once `DRIVER_ACCOUNT_NOT_ACTIVE` triggers (with 15-trip multi-chunk regression test in `apps/web/test/driver-portal.spec.tsx`).
3. **`apps/api/src/modules/matching/matching.sql.ts` & `apps/api/test/matching.spec.ts`:** Bounded `bv."reserved_from" < (${params.nowUtc}::timestamptz + interval '2 hours')` alongside `bv."reserved_to" > ${params.nowUtc}::timestamptz` in `findFlexibleVehicleCandidates` so future full-vehicle reservations beyond the 2-hour immediate flexible window do not falsely lock vehicles now (verified in `matching.spec.ts`).
4. **`apps/api/test/booking-concurrency-security.spec.ts`:** Added explicit zero-amount (`amount: '0.00'`) refund rejection assertion (`400 PAYMENT_VALIDATION_ERROR`) in test case `5e` matching its refund boundary spec comment verbatim.
5. **`apps/web/test/admin-portal.spec.tsx`:** Added clean `.unmount()` between sequential page mounts inside multi-step tests and explicit `15_000` timeouts on heavy multi-page integration cases to eliminate transient 5000ms parallel CPU contention timeouts on Windows.
6. **`apps/api/test/env-security.spec.ts`:** Replaced regex line-slice heuristics with TypeScript AST scanners (`scanApiSqlSafety`, `scanWorkerSqlQueries`, `scanWebClientSecurity`, `scanControllerRbac`) plus synthetic self-checks: flags `Prisma.raw`, `$queryRawUnsafe`, `$executeRawUnsafe`, and non-tagged `$queryRaw(...)` / `$executeRaw(...)`; parses generic worker `.query<T>(...)` calls and non-literal SQL expressions across all `36` SQL-executing call sites (`38` total `.query` calls incl. `2` `common/db.ts` pass-throughs); adds `ITRACK_WEBHOOK_SECRET`, `ITRACK_USERNAME`, `ITRACK_BASE_URL`, and `ITRACK_AUTH_MODE` to `apps/web/src` checks; and parses contiguous per-class / per-method decorator blocks without adjacent-method bleed across all `31` controller files (`32` `@Controller` classes / `96` routes).
7. **`apps/web/e2e/responsive-design-system.mjs`:** Updated interactive customer (`/book` expanded `BottomSheet` -> `/bookings/[id]`), driver (`/driver/payments` cash `ConfirmDialog`), and admin (`/admin/bookings` & `/admin/vehicles` modal flows) checks to measure and report actual DOM `documentElement.scrollWidth`, `clientWidth`, `lang`, and `dir` rather than passing `viewport.width` literals.

---

## 7. Honest Limitations & Unexecuted Live Runtimes (Pending Staging/Docker Execution)

The following capabilities were validated only via schema inspection, static tests, compiled boot dry-runs, or in-memory/mock harnesses on this Windows build host, and **must** be executed on a Docker/Linux Staging VPS with live services before production cutover:

| Capability | Why Not Live-Executed Here | Current Verification Status | Staging Cutover Action Required |
|---|---|---|---|
| **Database Migrations (`prisma migrate deploy`)** | No Docker Engine or live PostgreSQL 16 + PostGIS running locally | `prisma validate` & `schema-migration.test.ts` (7/7) passed | Run `prisma migrate deploy` against staging PostgreSQL 16 + PostGIS (`init-postgis.sql`) |
| **PostgreSQL/PostGIS `GIST` & Exclusion Constraints** | In-memory Prisma mock simulates `P2002`/`23P01` and row locking | SQL migration regex & `booking-concurrency-security.spec.ts` passed | Execute real concurrent seat/full-vehicle booking contention test against staging Postgres |
| **Live PostGIS Spatial Queries (`ST_DWithin`, `ST_LineLocatePoint`)** | No live PostGIS engine on Windows host | Parameterized SQL & mock spatial scoring verified in `matching.spec.ts` | Smoke-test `POST /api/v1/matching/search` against seeded staging PostGIS routes/vehicles |
| **BullMQ Workers & Socket.IO Redis Adapter** | No live Redis server running locally | `worker.spec.ts` (17/17), `realtime.spec.ts` (9/9), and `--dry-run` boot passed | Run live `worker` + `api` containers with Redis and verify rolling trip generation, expiry sweep, and multi-replica Socket.IO delivery |
| **Real `iTrack` GPS API Connectivity** | Official iTrack vendor API documentation not yet supplied (`ITRACK_CONTRACT_NOT_FINALIZED`) | Contract boundary, outage state tracking, and secret redaction verified (`gps.spec.ts`) | Supply vendor base URL, auth mode, payload mapping, and credentials per `docs/ITRACK_INTEGRATION_CONTRACT.md` |
| **Live Online Payment Gateway Webhooks** | Merchant sandbox/production gateway credentials not yet configured (`ONLINE_PAYMENT_PROVIDER=none`) | Provider-agnostic abstraction, raw-body `HMAC-SHA256`, replay suppression, and piaster checks verified | Configure real payment provider adapter & merchant webhook secret on Staging |
| **Staging VPS Coolify Deployment & Backup/Restore Drill** | Local Windows host only; no Coolify staging VPS attached | `infra-config.test.mjs` (14/14) verified Compose, Nginx, `backup.sh`, `restore.sh`, `predeploy-check.sh`, and all 9 Phase 7 runbooks | Deploy via Coolify, verify TLS/Nginx routing, and run live `backup.sh` -> `restore.sh` drill |
