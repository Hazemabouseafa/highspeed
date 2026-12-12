# System Design Specification — High Speed Manual Fleet Operations & Visual Platform Redesign

**Date:** 2026-12-12  
**Status:** Draft for Builder Check & Partner Approval  
**Target Workspace:** `C:/Users/w.i/.gemini/antigravity/scratch/smart-fleet-platform`  
**Selected Direction:** Option أ (Preserve hardened transactional core; re-architect Fleet/GPS/Matching for first-class Manual Mode; full frontend & dashboard redesign) + Option 1 (Hybrid Manual Check-in & Map Hub Coordinates) + Brand-New Concrete/Graphite/Transit-Emerald Visual Identity.

---

## 1. Intent, Problem Statement & Non-Goals

### 1.1 Why This Redesign Exists
1. **Remove External GPS API Dependency (`iTrack` Optional):** Today, the platform assumes live vendor GPS telemetry (`GPS_PROVIDER=itrack`, `GPS_UNKNOWN`/`GPS_OFFLINE` exclusions in `MatchingService` and `MatchingSqlRepository`, and `v."last_point" IS NOT NULL` in flexible PostGIS queries). When operated manually without external GPS hardware/API, active vehicles and scheduled trips get excluded or show degraded telemetry warnings.
2. **Make Admin & Driver Manual Dispatch First-Class:** Give Admin and Drivers 1-click controls to set vehicle readiness, assign hub/map coordinates (`MANUAL_ADMIN` / `MANUAL_DRIVER`), operate Fixed Routes and Flexible Trips end-to-end, and see honest operational labels (`تشغيل يدوي`) without fake "Live GPS" claims.
3. **Elevate Visual Craft & Dashboard Utility:** Replace static sample previews and flat KPI-only admin tables with a completely new, award-calibrated Arabic RTL identity (`Concrete Daylight` `#F4F5F3`, `Asphalt Graphite` `#111413`, `Transit Emerald` `#0D6B4F`, `Noto Kufi Arabic` display + `IBM Plex Sans Arabic` + `IBM Plex Mono`), real live data on `/` (zero hardcoded sample schedules pretending to be live trips), real analytical charts + inline dispatch workbench in `/admin`, and 1-tap mobile check-in in `/driver`.

### 1.2 Explicit Non-Goals
- Do **not** rewrite `AuthModule`, `RbacModule`, `BookingsModule` transactional row locks / `EXCLUDE USING gist`, `PaymentsModule` `HMAC-SHA256` webhooks, `NotificationsModule`, or `AuditModule`. Keep all existing concurrency and RBAC invariants intact.
- Do **not** invent external iTrack vendor API endpoints or remove `ITrackGpsAdapter`; retain `ITrackGpsAdapter` behind `GpsProviderAdapter` for optional future activation.
- Do **not** fabricate customer testimonials, fake KPI numbers, or fake live telemetry when no data exists in PostgreSQL.

---

## 2. Architecture Overview (Manual-First Modular Monolith)

```
┌───────────────────────────┐       HTTPS / WSS (/api/v1, /socket.io)       ┌─────────────────────────────┐
│ apps/web (Next.js 15 RTL) │ ◄────────────────────────────────────────────► │ apps/api (NestJS Monolith)  │
│  • / Editorial Transit    │                                                │  • Env & Mode: MANUAL|ITRACK│
│  • /book, /trips, /bookings│                                               │  • Vehicles + ManualLoc API │
│  • /driver (1-Tap Checkin)│                                                │  • Driver Self Check-In API │
│  • /admin (Command Center)│                                                │  • Matching (Manual-Aware)  │
└───────────────────────────┘                                                │  • Bookings, Payments, Auth │
                                                                             └──────────────┬──────────────┘
                                                                                            │
                    ┌───────────────────────────────────────────────────────────────────────┤
                    ▼                                                                       ▼
      ┌──────────────────────────────┐                                      ┌───────────────────────────────┐
      │ PostgreSQL 16 + PostGIS 3.4  │                                      │ Redis 7.4 + apps/worker       │
      │  • vehicles (positionSource, │                                      │  • expiry-sweep (60s)         │
      │    manualHubNameAr, lastPoint)│                                     │  • fixed-trip-scheduler (6h)  │
      │  • gps_positions (immutable) │                                      │  • gps-retention-pruner       │
      │  • bookings / payments /     │                                      │  • gps-poll (ONLY if !manual) │
      │    vehicle_assignments       │                                      │  • staleness-sweep (external) │
      └──────────────────────────────┘                                      └───────────────────────────────┘
```

### 2.1 Approaches Considered
- **Chosen — Surgical Backend Re-architecture + Full Frontend & Dashboard Rebuild (Option أ + Manual Mode 1):** Keeps all hardened Postgres exclusion constraints, `Idempotency-Key` atomicity, and AST-verified RBAC guards while making `MANUAL` the default operating mode across env validation, GPS/Matching, Worker, Admin, Driver, and Web UI.
- **Rejected — Full Greenfield Rewrite:** Rebuilding bookings, payments, and auth from scratch risks reintroducing race conditions and broken security controls with zero business benefit.

---

## 3. Backend & Database System Design (`MANUAL` Operations)

### 3.1 Prisma Schema & Migration (`apps/api/prisma/migrations/0002_manual_fleet_ops/migration.sql`)
1. **Extend `GpsSource` enum** (preserving existing values cleanly with `ALTER TYPE "gps_source" ADD VALUE IF NOT EXISTS ...` + matching `prisma/schema.prisma`):
   - Keep `ITRACK_WEBHOOK`, `ITRACK_POLL`, `MOCK_DEV`.
   - Add `MANUAL_ADMIN` and `MANUAL_DRIVER`.
2. **Extend `Vehicle` model (`vehicles` table):**
   - `positionSource GpsSource? @map("position_source")` — records whether current `lastLatitude`/`lastLongitude`/`lastPoint` came from `MANUAL_ADMIN`, `MANUAL_DRIVER`, `ITRACK_*`, or `MOCK_DEV`.
   - `manualZoneNameAr String? @map("manual_zone_name_ar") @db.VarChar(120)` — human-readable Cairo station/zone label (e.g., `محطة المعادي`, `التجمع الخامس`) shown to drivers, admins, and customers.
   - `isManualDispatchEnabled Boolean @default(true) @map("is_manual_dispatch_enabled")` — lets admin explicitly toggle whether a vehicle accepts manual booking/dispatch when operating without hardware GPS.
   - Note: `CREATE EXTENSION IF NOT EXISTS` and all `ALTER TABLE` / `ALTER TYPE` operations MUST remain strictly additive and idempotent for existing production volumes (`prisma migrate deploy`, never `migrate reset`).

### 3.2 Environment & GPS Provider Mode (`apps/api/src/config/env.ts` & `apps/worker/src/config/env.ts`)
- **`GpsProviderMode`:** `'manual' | 'mock' | 'itrack'` (`GPS_PROVIDER`, default `'manual'` in production Compose / Coolify and `.env.production.example`; `'mock'` remains allowed in development/test and forbidden in production unless `ALLOW_MOCK_GPS_IN_PRODUCTION=true`).
- **Predeploy Check (`infra/scripts/predeploy-check.sh`) & Docker Compose:**
  - `predeploy-check.sh` accepts `GPS_PROVIDER=manual` (new recommended default when operating manually without vehicle GPS hardware) as well as `GPS_PROVIDER=itrack` (requiring `ITRACK_BASE_URL` and `ITRACK_AUTH_MODE` only when `itrack` is selected).
  - `docker-compose.yml` & `docker-compose.prod.yml` default `GPS_PROVIDER: ${GPS_PROVIDER:-manual}`.

### 3.3 Manual Position Updates, Read-Path Semantics & RBAC Ownership (Locked Resolutions R1-R6)

The following architecture contracts resolve all concurrency, enum-compatibility, RBAC, and read-path consistency constraints cleanly:

1. **Telemetry Representation & Hybrid Coexistence (R1):**
   - Preserve `LocationFreshness` enum values (`LIVE | STALE | OFFLINE | UNKNOWN`) across DB, API, Socket.IO, and Worker so existing hardware fixtures (`MockGpsProvider` / `ITrackGpsAdapter`), telemetry thresholds, and UI meta maps keep 100% backward compatibility.
   - Add `positionSource: GpsSource | null` (`MANUAL_ADMIN | MANUAL_DRIVER | ITRACK_POLL | ITRACK_WEBHOOK | MOCK_DEV`), `manualZoneNameAr: string | null`, `isManualDispatchEnabled: boolean` (default `true`), and derived `telemetryMode: 'MANUAL' | 'GPS' | 'UNPINNED'` to vehicle/GPS/matching DTOs and `CachedVehicleGpsSnapshot`.
   - **Indefinite Manual Pin TTL (User Decision #2):** When `positionSource IN ('MANUAL_ADMIN', 'MANUAL_DRIVER')`, `locationFreshness` remains `LIVE` indefinitely until explicitly updated, cleared via `{ clearLocation: true }`, or the vehicle/driver becomes inactive. Read-time `classifyLocationFreshness(...)` helpers in `GpsIngestionService`, `GpsService`, `MatchingService`, and `RealtimeSnapshotService` MUST return `LIVE` without age decay for `MANUAL_ADMIN`/`MANUAL_DRIVER` rows, and both API and Worker `gps-staleness-sweep` jobs MUST skip vehicles whose `positionSource IN ('MANUAL_ADMIN', 'MANUAL_DRIVER')`.
   - Every UI/API consumer displays honest labels derived from `(locationFreshness, positionSource, telemetryMode)`: **`تحديث يدوي بواسطة الإدارة`** (`MANUAL_ADMIN`), **`تحديث يدوي بواسطة السائق`** (`MANUAL_DRIVER`), **`غير محددة الموقع (تشغيل يدوي)`** (`UNPINNED`), and never masquerades manual pins as automatic iTrack hardware GPS.
   - In `GPS_PROVIDER=manual` mode: manual polling/iTrack webhooks return deterministic `409 Conflict` (`GPS_PROVIDER_MANUAL_MODE`), `/health` & `/ready` report healthy `MANUALLY_OPERATED` telemetry readiness (never signaling hardware GPS outage), and frontend `isBookableMatchingCandidate()` permits any backend-eligible (`eligible === true`) manual or unassigned fixed-route candidate cleanly.

2. **Schema Nullability, GPS History Retention & Clear-Location Reset (R6):**
   - Migration `0002_manual_fleet_ops` executes `ALTER TABLE "gps_positions" ALTER COLUMN "device_id" DROP NOT NULL;` and updates Prisma (`deviceId String?`, optional `device GPSDevice?`) plus `GPSPosition` nullable `deviceId` in DTOs, Redis cache snapshots, Socket.IO Zod event payloads (`workerGpsPositionUpdatedSchema`), `RealtimeSnapshotService`, and `gps.sql.ts`.
   - `gps-retention-pruner` preserves `MANUAL_ADMIN` and `MANUAL_DRIVER` rows (or never deletes the latest manual audit trail for active vehicles).
   - Passing `{ clearLocation: true }` clears `lastLatitude`, `lastLongitude`, `lastPoint`, `lastSpeedKmh`, `lastHeadingDeg`, `lastGpsRecordedAt`, `lastGpsReceivedAt`, `positionSource`, and `manualZoneNameAr`, resets `locationFreshness = 'UNKNOWN'`, deletes Redis GPS snapshot cache, records `VEHICLE_MANUAL_LOCATION_CLEARED` in `AuditLog`, and emits realtime Socket.IO updates.

3. **Matching Engine Manual Dispatch & Fixed Route Unassigned Scheduled Trips (R3):**
   - **Flexible City-Wide & Unpinned Fallback (User Decision #1):** When `GPS_PROVIDER=manual`, `MatchingSqlRepository.findFlexibleVehicleCandidates` includes `VehicleStatus.ACTIVE` vehicles with `isManualDispatchEnabled = true` and active/ready driver even if `last_point IS NULL` or beyond the 15 km pickup radius. Vehicles pinned inside radius rank first (using real distance/ETA), followed by out-of-radius/unpinned manual-dispatch vehicles tagged **`جاهز للإسناد اليدوي`** using deterministic neutral fallback factor scores in `computeWeightedScore` when `etaMinutes === null`. `TripRequestsService.findEligibleFlexibleDriverIds()` validates `isManualDispatchEnabled` in manual mode.
   - **Unassigned `SCHEDULED` Fixed Trips (User Decision #3):** `MatchingService.search` for `TripKind.FIXED_ROUTE` treats `SCHEDULED` / `ACCEPTING_REQUESTS` trips with `vehicleId = null` as eligible (`VehicleStatus.ACTIVE` effective readiness) and bypasses `GPS_UNKNOWN`/`GPS_OFFLINE` exclusions for scheduled fixed trips so routes remain seat-bookable before dispatch assignment.

4. **Admin Manual Vehicle Position & Dispatch Toggle (`VehiclesController`):**
   - `PATCH /api/v1/admin/vehicles/:id/manual-location` (`@Roles(RoleName.ADMIN)`, `@RequirePermissions(PERMISSIONS.VEHICLES_MANAGE)`)
   - Input (`ZodValidationPipe`): `{ latitude: number (-90..90, rejecting 0,0), longitude: number (-180..180), zoneNameAr?: string, markActive?: boolean, isManualDispatchEnabled?: boolean, notes?: string }` OR `{ clearLocation: true, notes?: string }`.
   - Executes inside `$transaction` with `lockRowForUpdate('vehicles', id)`, writes immutable `GPSPosition` (`source: 'MANUAL_ADMIN'`, `deviceId: null`) + `AuditLog` (`VEHICLE_MANUAL_LOCATION_UPDATED` / `VEHICLE_MANUAL_LOCATION_CLEARED`), updates spatial point, and emits `GpsEventsService.emitPositionUpdated` after commit.
   - Note on RBAC (R5): Reuse `PERMISSIONS.VEHICLES_MANAGE` on Admin manual updates and register new `PERMISSIONS.DRIVER_SELF_VEHICLE_UPDATE = 'driver:self:vehicle:update'` in `rbac.constants.ts` + idempotent `INSERT ... ON CONFLICT DO NOTHING` SQL backfill in `0002_manual_fleet_ops` granting it to `DRIVER` and `ADMIN`. Also update `env-security.spec.ts` AST controller route assertions.

5. **Driver 1-Tap Manual Check-In Endpoint (`DriverSelfController`, R4):**
   - `PATCH /api/v1/driver/me/vehicle/location` (`@Roles(RoleName.DRIVER)`, `@RequirePermissions(PERMISSIONS.DRIVER_SELF_VEHICLE_UPDATE)`)
   - Resolves the driver's target vehicle **strictly server-side** (ignoring any client `vehicleId`): (1) active assigned `Trip` (`status IN ('DRIVER_ASSIGNED', 'READY', 'IN_PROGRESS')` with non-archived `vehicleId`) first, falling back to (2) standing `VehicleAssignment` (`isCurrent = true`). Returns `409 Conflict` if the driver has no active vehicle assignment.
   - Accepts either GPS check-in `{ useDeviceGps: true, latitude, longitude, accuracyMeters? }` OR 1-tap hub preset `{ hubCode, notes? }` (resolved from shared `CAIRO_HUB_PRESETS`), persists `GPSPosition` (`source: 'MANUAL_DRIVER'`, `deviceId: null`), updates `vehicles.last_*` + `locationFreshness = 'LIVE'`, writes `AuditLog`, and publishes realtime Socket.IO events.
   - Enforces active driver check (`DriverStatus.ACTIVE` + active `UserAccountStatus.ACTIVE` + owns active `VehicleAssignment` — never trusting a client-supplied `vehicleId`!).
   - Accepts `{ latitude, longitude, zoneNameAr?, sourceDetail?: 'HUB_PRESET' | 'BROWSER_GPS' }`.
   - Updates assigned `Vehicle` (`positionSource = 'MANUAL_DRIVER'`, `manualZoneNameAr`), appends `GPSPosition` (`source: 'MANUAL_DRIVER'`), logs `AuditLog`, and emits post-commit Socket.IO `gps.position.updated`!
3. **Cairo Transit Hub Presets (`packages/shared`):**
   - Export canonical hub presets in `@smart-fleet/shared` (`CAIRO_HUB_PRESETS`: Ramses, Maadi, Nasr City, Fifth Settlement / New Cairo, Sheikh Zayed, 6th of October, Giza Square, Cairo University, Dokki/Mohandessin, Heliopolis) so Frontend maps, Admin manual pinning, Driver 1-tap check-in, and Customer pickup selectors share one typed coordinate catalog.

### 3.4 Manual-Aware Vehicle Matching (`MatchingService` & `MatchingSqlRepository`)
1. **Zero GPS Hardware Exclusion in Manual Mode (`evaluateCandidateHardExclusions` + `MatchingService`):**
   - Add `telemetryMode?: 'manual' | 'gps'` (or `allowManualFallback?: boolean`) option to `MatchingRequestCriteria` / `evaluateCandidateHardExclusions`.
   - **Rule (R3):**
     - **Fixed Route Trips (`TripKind.FIXED_ROUTE`):** Never hard-exclude a scheduled trip (`SCHEDULED` / `ACCEPTING_REQUESTS`) for `GPS_UNKNOWN` or missing `vehicleId`/`driverId` (`unassigned SCHEDULED trips` use `VehicleStatus.ACTIVE` effective readiness when `vehicleId === null`, matching `BookingsService`)! Scheduled route stops & timetable remain bookable cleanly before dispatch attachment!
     - **Flexible Trips (`TripKind.FLEXIBLE_TRIP`):**
       - When `GPS_PROVIDER=manual` (or `positionSource` is `MANUAL_ADMIN`/`MANUAL_DRIVER`):
         - Vehicles with `MANUAL_ADMIN` / `MANUAL_DRIVER` coordinates bypass staleness decay (`GPS_STALE` / `GPS_UNKNOWN` not triggered solely by elapsed seconds since manual check-in).
         - Active vehicles with `isManualDispatchEnabled = true` and an active `Driver` (`DriverStatus.ACTIVE`) that have **no pinned coordinates yet** (`last_point IS NULL`) OR are beyond the 15 km pickup radius are STILL returned by `findFlexibleVehicleCandidates` (sorted after in-radius coordinate-pinned vehicles), marked `eligible: true` with `etaSource: 'ESTIMATED_FALLBACK'`, `pickupDistanceMeters: null`, `etaMinutes: null`, `telemetryMode: 'MANUAL'`, deterministic neutral fallback scores in `computeWeightedScore(...)`, and clear UI note **"جاهز للإسناد اليدوي — يحدد وقت الوصول بعد تأكيد السائق"**.
       - Vehicles explicitly set to `VehicleStatus.MAINTENANCE` / `ARCHIVED`, `isManualDispatchEnabled = false` (in manual mode), or with `hasFullVehicleLock`, `CAPACITY_FULL`, or `DRIVER_UNAVAILABLE` remain strictly excluded as before!
   - **Strict Separation:** When `GPS_PROVIDER=itrack` (hardware telemetry enabled in future), all strict GPS freshness exclusions (`GPS_OFFLINE`, `GPS_STALE`, `GPS_UNKNOWN`) apply unchanged so existing `matching.spec.ts` hardware tests keep passing verbatim!
2. **Manual Health Readiness (`GpsService.getReadinessTelemetry` & `HealthService`):**
   - When `GPS_PROVIDER=manual`, `getReadinessTelemetry()` reports:
     `{ provider: 'manual', configured: true, healthy: true, circuitState: 'CLOSED', lastSuccessfulSyncAt: null }` (with `reasonCode: 'MANUAL_OPERATIONS_MODE'` optional metadata — ZERO fake `ITRACK_CONTRACT_NOT_FINALIZED` outage errors!).

### 3.5 Background Worker (`apps/worker`)
- `WorkerGpsProviderRegistry` recognizes `'manual'` (`configured: true`, `supportsPolling: false`, `supportsWebhooks: false`).
- `buildWorkerSchedules`: skips scheduling `gps-poll` when `gpsProvider === 'manual'`.
- `gps-staleness-sweep.processor.ts`: updates SQL `WHERE` clause to ONLY sweep vehicles whose `position_source` is NOT `MANUAL_ADMIN` and NOT `MANUAL_DRIVER` (i.e. hardware/mock vehicles decay to `STALE -> OFFLINE`, while manual check-ins remain stable!).

---

## 4. Visual Identity, Design System & Multi-Surface UX Redesign

### 4.1 New Visual Identity ("Concrete & Transit Emerald")
Designed strictly against `unslop` (+ `rtl.md`), `awwwards-web-design`, `design-taste-frontend`, and `ui-polish`:

| Token Role | Light Mode (Public / Customer / Driver / Admin Light) | Dark Operations Mode (Admin Cabin `[data-theme="dark"]` & Dark Chapters) | Notes / Contrast |
|---|---|---|---|
| `--bg-canvas` | `#F4F5F3` (Honed Concrete) | `#0E1110` (Night Asphalt) | Zero cream+terracotta cliché; zero `#000` pure black |
| `--surface-card` | `#FFFFFF` | `#151A18` | High-clarity elevated surface |
| `--surface-raised` | `#EAECE8` | `#1E2522` | Subtle hairline separation |
| `--bg-sidebar` | `#111413` (Graphite Rail) | `#0A0D0C` | Architectural contrast shell |
| `--text-primary` | `#121614` | `#ECEDEB` | Contrast > `14:1` |
| `--text-secondary` | `#434C47` | `#A2ACA7` | Contrast > `7:1` |
| `--text-muted` | `#5B655F` | `#8F9994` | Contrast > `4.8:1` (`>= 4.5:1`) |
| `--accent-primary` | `#0D6B4F` (Transit Emerald) | `#22A87E` (`#0B1A15` ink on fill) | Single owned chrome accent (`< 5%` surface area) |
| `--accent-primary-hover` | `#09523C` | `#1B8E6A` | Clear tactile hover shift |
| `--accent-primary-subtle` | `#E3F1EC` | `rgba(34, 168, 126, 0.14)` | Selection tint |
| `--border-hairline` | `rgba(18, 22, 20, 0.10)` | `rgba(236, 237, 235, 0.09)` | Quiet 1px structural rules |

- **Semantic Status Colors (Domain-Only, Never Used as Brand Chrome):**
  - Positive / Active / Confirmed: `#15803D` on `#DCFCE7`
  - Manual Dispatch Info: `#1E40AF` on `#DBEAFE`
  - Pending / Warning: `#B45309` on `#FEF3C7`
  - Danger / Cancelled / Blocked: `#B91C1C` on `#FEE2E2`
- **Typography System (`rtl.md` Compliant):**
  - Display (Public `/` only): `Noto Kufi Arabic` (`400`, `600`) at `clamp(2.1rem, 1.4rem + 2.4vw, 3.6rem)`, `line-height: 1.28`, `letter-spacing: 0`.
  - Interface & Dashboards: `IBM Plex Sans Arabic` + `IBM Plex Sans` (`400`, `500`, `600`), body `15–16px`, `line-height: 1.65`, `letter-spacing: 0`, NO serif fonts on dashboards, NO italics on Arabic, NO `uppercase` tracked labels.
  - Figures / Codes / EGP / Times: `IBM Plex Mono` with `font-variant-numeric: tabular-nums` and `<Bdi ltr>`.
- **Nested Radius & Anti-Slop Guarantees:**
  - Scale (`design-tokens`): `--radius-control: 8px`, `--radius-card: 12px`, `--radius-panel: 16px`, `--radius-sheet: 20px`; inner button inside `16px` padded card uses `calc()` or `8px` cleanly.
  - Zero emojis anywhere in UI, aria-labels, or mock fixtures (strict `lucide-react` single set `18px`, `strokeWidth={1.5}`).
  - Zero hue gradients, zero glowing orbs, zero `animate-pulse` on static badges, zero 3-equal-feature-card grids.
  - All primary buttons/inputs `>= 44px` touch target (`>= 48px` primary CTAs).

### 4.2 Public Landing Page (`/`) — MotionSites + Awwwards Architecture
1. **Quiet Editorial Navigation (`PortalHeader`):**
   - High Speed wordmark (`BrandMark` + name hydrated from `PublicBrandingSettings`), 3 crisp links (`الخطوط الثابتة`, `احجز الآن`, `حجوزاتي`), plus 1 quiet `تسجيل الدخول` control (no crowded `/admin` / `/driver` buttons on customer hero!).
2. **Chapter 1 — Above-the-Fold Asymmetric Split Hero (`min-h-[calc(100svh-4.5rem)]`):**
   - **Start (Right in RTL) — Open Typographic Column:** Strong headline + concrete Arabic value proposition + primary & secondary CTAs (`حجز مقعد أو مركبة`, `جدول الخطوط الثابتة`) + calm bottom architectural rule showing live hydrated platform facts (`الخطوط المتاحة` fetched live from `/routes`, `نظام التشغيل: يدوي وتلقائي`, `العملة: EGP`).
   - **End (Left in RTL) — Interactive Quick-Book & Live Corridor Console:**
     - Top asphalt-graphite schematic showing Cairo corridor nodes (`CairoHubPresets`), highlighting selected pickup & destination interactively when the user changes dropdowns!
     - Live Fixed vs Flexible toggle, Cairo hub selectors, Seat / Full Vehicle selector, direct navigation to `/book?...`.
3. **Chapter 2 — Live Hydrated Fixed Routes Timetable Runway (Dark Graphite Chapter `#111413`):**
   - Queries real `GET /api/v1/routes` & `GET /api/v1/trips` on load!
   - If scheduled trips exist in PostgreSQL -> renders real departure times, remaining seats, origin/destination, and direct **"احجز"** link per row.
   - If DB has `0` trips yet (brand-new Coolify deployment!) -> renders a clean, honest empty timetable panel ("تتم جدولة مواعيد الخطوط حاليًا من لوحة التشغيل") with direct CTA to request a Flexible Trip (`/book?mode=FLEXIBLE_TRIP`), **never showing fake placeholder departures as live trips**.
4. **Chapter 3 — Operating Models & Fleet Classes (Asymmetric Editorial Split — NOT 3 equal cards):**
   - Left/Right asymmetric split contrasting **الخطوط الثابتة وخط الجامعات** (auto-confirmed, fixed stops, predictable pricing) vs **الرحلات المرنة وحجز المركبة بالكامل** (door-to-door Cairo pickup/destination, driver/manager review, zero overbooking).
   - Interactive Vehicle Tier Selector (`سيدان تنفيذية` / `ميكروباص 14 راكب` / `ميني باص 28 راكب`) showing exact seating rules and payment options (`نقدي` + `إلكتروني قابل للربط`).
5. **Chapter 4 — Architectural Waypoint Footer:**
   - Quiet bottom band containing customer links, company contact details from `PublicBrandingSettings`, and discreet staff portal links (`/driver` بوابة السائق, `/login?redirect=%2Fadmin` دخول الإدارة).
6. **Controlled Motion (`GSAP + Lenis` on `/` only):**
   - Smooth scroll progress along the **Transit Waypoint Rail**; calm CSS rest visibility (`opacity: 1` by default — zero stuck hidden sections!); strict `gsap.matchMedia('(prefers-reduced-motion: no-preference)')` + cleanup.

### 4.3 Real Operations Admin Command Center (`/admin/*`)
Transform `/admin` from passive CRUD pages into a cohesive **Fleet & Dispatch Command Center**:

1. **Streamlined Navigation Shell (`AdminShell.tsx`):**
   - Keep all 19 routes working (zero broken URLs!), visually organized cleanly into 4 logical groups:
     1) **مركز القيادة**: النظرة العامة (`/admin`)، خريطة التشغيل والتمركز (`/admin/map`)، طلبات الرحلات المرنة (`/admin/trip-requests`)
     2) **الأسطول والخطوط**: المركبات (`/admin/vehicles`)، السائقون (`/admin/drivers`)، الخطوط (`/admin/routes`)، محطات التوقف (`/admin/route-stops`)، الرحلات (`/admin/trips`)
     3) **الحجوزات والمالية**: الحجوزات (`/admin/bookings`)، المدفوعات (`/admin/payments`)، قواعد التسعير (`/admin/pricing`)، التقارير (`/admin/reports`)
     4) **النظام والإعدادات**: العملاء (`/admin/customers`)، الإشعارات (`/admin/notifications`)، وضع التتبع والتشغيل (`/admin/gps-integration`)، بوابات الدفع (`/admin/payment-settings`)، الصلاحيات (`/admin/roles`)، إعدادات النظام (`/admin/settings`)، سجل التدقيق (`/admin/audit-logs`).
   - Top Bar shows concise operational pulse: **`وضع التشغيل: يدوي (بدون GPS خارجي)`** (or active iTrack status), Pending Action count pill linking straight to `/admin/trip-requests`, Light/Dark cabin toggle, and quick `+ مركبة` / `+ رحلة` actions.

2. **Redesigned Overview Command Center (`/admin/page.tsx` -> `AdminOverviewClient.tsx`):**
   - **First-Run Setup Progress Strip (shown cleanly whenever `vehicles === 0 || drivers === 0 || routes === 0`):** 4 actionable checklist links (`إضافة سائق` -> `إضافة مركبة` -> `تعريف خط ثابت` -> `توليد رحلات`) with live green checkmarks as each count becomes `> 0`!
   - **Tiered Asymmetric Grid Layout (No uniform 4-card template grid!):**
     - **Actionable Headline Metrics Row:** Compact border-separated strip highlighting what matters most in Manual Ops:
       1) الأسطول الجاهز (`Active Vehicles / Manual Positioned vs Maintenance`)
       2) الطلبات والتنبيهات التشغيلية (`OPEN TripRequests + Late/Pending Payment Reconciliation`) — clicking jumps to inline queue!
       3) الرحلات الجارية والمجدولة (`Active Trips` + Seat utilization %)
       4) صافي التحصيل المالي (`Cash + Online Net Revenue EGP`)
     - **Primary Data Visualization (`7-Day Cash vs Online Revenue SVG Chart`):** Custom accessible RTL SVG bar chart with axis rules, `tabular-nums` monospaced totals, zero rainbow colors (Emerald primary for Cash, Graphite/Muted for Online), and hover/focus summary values — computed strictly from real `/admin/payments` rows!
     - **Secondary Visual (`Fleet Readiness & Utilization Breakdown`):** Clean proportional horizontal bar showing Active Dispatched, Active Standby, Maintenance, and Manual-Pinned counts.
     - **Inline Dispatch Queue (Interactive `ResponsiveDataView`):** Displays active `OPEN` Flexible TripRequests and payment/reconciliation alerts (preserving Part 01 policy R2: Fixed Routes auto-confirm, Flexible Requests await Admin/Driver approval) WITH inline quick actions (**إسناد مركبة وسائق / رفض / متابعة التحصيل**) right inside a modal from the Overview page without forcing navigation across 3 screens!

3. **Interactive Manual Dispatch Map (`/admin/map` -> `AdminMapClient.tsx`):**
   - Uses existing `FleetMap` upgraded to interactive **Pin & Dispatch Mode**:
     - Select any vehicle from the fleet list (shows pinned + unpinned vehicles!).
     - Click a **Cairo Hub preset button** OR **click anywhere on the map canvas** to fill target coordinates & optional zone label, then submit `PATCH /admin/vehicles/:id/manual-location`!
     - Shows vehicle freshness/source badge (`تحديث يدوي - الإدارة` / `تحديث يدوي - السائق` / `تتبع GPS` / `غير محدد الموقع بعد`) and lets Admin filter by Manual vs Hardware GPS vs Unpinned.

4. **Vehicles Page (`/admin/vehicles`) & Trips/Routes Pages (`/admin/trips`, `/admin/routes`):**
   - `/admin/vehicles` adds a **تحديد الموقع اليدوي** action modal right alongside driver assignment & history!
   - `/admin/gps-integration` cleanly focuses on **وضع التشغيل والتتبع (Manual Mode Active vs External iTrack Adapter)**:
     - Clearly explains when running in `MANUAL` mode that external GPS devices are **optional**, lists manual check-in sources (`MANUAL_ADMIN`, `MANUAL_DRIVER`), and still preserves full GPS device CRUD + history viewer for any hardware units if added later.
   - All tables stay full-width structured on desktop (`>= 768px`) and transform cleanly into mobile cards (`< 768px`) with zero horizontal overflow (`320px–1440px`).

### 4.4 Driver Mobile Portal (`/driver`) & Customer Flow (`/book`, `/trips`, `/bookings`)
- **Driver Mobile Dashboard (`/driver`):**
  - Adds a prominent **"تحديث موقعي الحالي"** action panel (`1-Tap Cairo Hub Check-In` OR optional device browser geolocation button) calling `PATCH /driver/me/vehicle/location`, showing the last recorded manual zone/timestamp immediately.
- **Customer Booking Flow (`/book`, `/trips`, `/bookings/[id]`):**
  - Displays honest telemetry tags per option (`تحديث يدوي` / `رحلة مجدولة` / `تتبع لحظي` when hardware GPS is live) using `FreshnessBadge` / `StatusBadge` updates.
  - Allows booking both Fixed Routes AND Flexible Trips cleanly when vehicles are operated manually (with `MANUAL_ADMIN`/`MANUAL_DRIVER` coordinates OR as manual dispatch fallback!).

---

## 5. Verification Plan & Acceptance Criteria
1. **Backend Unit & Integration (`apps/api`, `apps/worker`, `packages/shared`):**
   - `GPS_PROVIDER=manual` validates cleanly in `production` (`env.ts`, `worker/config/env.ts`, `predeploy-check.sh`).
   - `PATCH /admin/vehicles/:id/manual-location` (ADMIN only, 403 for DRIVER/CUSTOMER, Null Island rejected, updates `Vehicle`, writes `GPSPosition` + `AuditLog`, emits post-commit event).
   - `PATCH /driver/me/vehicle/location` (DRIVER only, active operational driver + assigned active vehicle guard, ignores client `vehicleId` injection).
   - `MatchingService`: returns manual-operated Fixed Route trips and Flexible vehicles (with manual pins AND manual unpinned fallback when `gpsProvider === 'manual'`), while still strictly enforcing capacity locks, `VEHICLE_UNAVAILABLE`, `DRIVER_UNAVAILABLE`, and hardware `GPS_OFFLINE` when `itrack` mode is active.
   - `gps-staleness-sweep`: leaves `MANUAL_ADMIN` / `MANUAL_DRIVER` positions intact while still decaying `ITRACK_*` / `MOCK_DEV`.
   - `AdminBootstrapStartupService`: runs non-destructively when `GPS_PROVIDER=manual`.
2. **Frontend Unit & E2E (`apps/web`, `playwright-core`):**
   - New unit tests for `/admin` SVG charts, setup checklist, inline dispatch queue, manual location modal, `/driver` 1-tap check-in, and new concrete/emerald tokens (`#F4F5F3`, `#111413`, `#0D6B4F`).
   - All existing `customer-portal.spec.tsx`, `driver-portal.spec.tsx`, `admin-portal.spec.tsx`, `auth-map-client.spec.tsx` tests updated cleanly and green.
   - Real Next.js production server (`next build` + `next start`) Playwright RTL E2E matrix across all **10 portrait viewports (`320`..`1440`) + `844x390` landscape**: `0` console/page errors, `0` horizontal overflow (`scrollWidth <= clientWidth`), `>= 44px` touch targets, Arabic `dir="rtl"`.
3. **Production Deployment & Coolify Safety:**
   - Default `docker-compose.yml` & `docker-compose.prod.yml` use `GPS_PROVIDER=${GPS_PROVIDER:-manual}` so Coolify deploys green out of the box with zero external API keys!
   - Non-destructive additive migration `0002_manual_fleet_ops` verified with `prisma validate` and safe `ALTER TYPE` / `ALTER TABLE` SQL.
