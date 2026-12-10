# ARCHITECTURE — Smart Transportation & Fleet Booking Platform

**Pattern:** Modular Monolith + Dedicated Background Worker + Mobile-First Next.js Frontend  
**Deployment Target:** Docker + Docker Compose + Coolify on VPS (Zero-Data-Loss Persistence)

---

## 1. Monorepo Directory Structure

Using `pnpm` workspaces:

```
smart-fleet-platform/
├── apps/
│   ├── web/                # Next.js (App Router, TypeScript, Tailwind CSS, shadcn/ui)
│   │   ├── src/app/        # Public/Customer (RTL), Driver Portal (/driver), Admin (/admin)
│   │   ├── src/components/ # Design system primitives, mobile sheets, map views, tables
│   │   └── src/lib/        # API client, Socket.IO client, RTL formatters, auth session
│   ├── api/                # NestJS REST + Socket.IO Gateway (Modular Monolith)
│   │   ├── src/modules/    # Domain modules (Auth, RBAC, Fleet, GPS, Routes, Trips, Matching, Bookings, Payments, Notifications, Audit, Settings, Health)
│   │   └── prisma/         # Prisma schema, SQL PostGIS migrations, seed (dev-only)
│   └── worker/             # Dedicated BullMQ + Cron Background Worker
│       └── src/jobs/       # Hold expiration, GPS polling/staleness, Trip generator, GPS retention, Notification dispatch
├── packages/
│   ├── shared/             # Shared TypeScript DTOs, Zod schemas, state enums, constants, error codes
│   └── config/             # Shared ESLint, TypeScript, Tailwind presets
├── infra/
│   ├── docker/             # Multi-stage Dockerfiles (web, api, worker) & init-postgis.sql
│   ├── nginx/              # Reverse proxy config (if standalone compose outside Coolify proxy)
│   └── scripts/            # Backup (pg_dump + uploads), Restore, Pre-deploy verification
├── docs/                        # Operational, schema, API, security, QA, and Coolify docs
├── docker-compose.yml           # Coolify / Production zero-config stack (Postgres/PostGIS, Redis, API, Worker, Web, Nginx)
├── docker-compose.dev.yml       # Local dev infrastructure (Postgres/PostGIS + Redis)
├── docker-compose.prod.yml      # Identical production Compose alias (for explicit -f docker-compose.prod.yml)
├── docker-compose.standalone.yml # Optional override publishing host port 80:80 without Coolify proxy
└── package.json
```

---

## 2. Backend Modular Monolith (`apps/api`)

Strictly separated NestJS modules; inter-module interaction goes through exported services or domain events—never cross-module direct external HTTP calls:

1. **`AuthModule` & `RbacModule`**:
   - Password hashing (`argon2id`), JWT short-lived access token + HTTP-only secure refresh token rotation stored hashed in DB (`UserSession`), CSRF protection (double-submit/SameSite+Origin check for cookie flows).
   - Guards: `JwtAuthGuard`, `RolesGuard`, `PermissionsGuard`, `OwnershipGuard`.
   - Roles: `CUSTOMER`, `DRIVER`, `ADMIN` with fine-grained permissions (`Permission` table) enforced on every controller/handler in Backend.
2. **`FleetModule` (`DriversModule` + `VehiclesModule`)**:
   - Strict separation of `User`, `Driver`, and `Vehicle`.
   - `VehicleAssignment` tracks driver-to-vehicle history (`assignedAt`, `unassignedAt`, `isCurrent`) with partial unique constraint guaranteeing at most one active assignment per vehicle (or configurable driver concurrency rule) while preserving full historical audit.
3. **`GpsModule`**:
   - Holds `GpsProviderAdapter` registry (`ITrackGpsAdapter`, `MockGpsProvider`).
   - Validates coordinates/timestamps, computes `LocationFreshness`, updates `Vehicle.lastPosition` snapshot + Redis cache + `GPSPosition` time-series history, emits Socket.IO `fleet:position` updates.
4. **`RoutesModule` (Fixed Routes Engine)**:
   - Manages `Route` (template definition: origin, destination, geometry polyline, schedule days/times, seat price, full-vehicle price, capacity, default vehicle/driver, active flag) and ordered `RouteStop` records with PostGIS coordinates.
   - Generates `Trip` instances (`Trip.routeId` links to template) without mixing template edits into active/historical trips.
5. **`TripsModule` (Fixed & Flexible Trip Execution + Flexible Requests)**:
   - Manages `Trip` lifecycle (`SCHEDULED -> ACCEPTING_REQUESTS -> DRIVER_ASSIGNED -> READY -> IN_PROGRESS -> COMPLETED | CANCELLED`).
   - Manages `TripRequest` for Flexible Trips with expiration TTL (`expiresAt`) and atomic driver/admin acceptance using `SELECT ... FOR UPDATE` / conditional `UPDATE WHERE status = 'OPEN'` so **two drivers can never accept the same request**.
6. **`MatchingModule` (Vehicle Matching Engine)**:
   - Evaluates candidate vehicles & active trips for a customer request (`pickup`, `destination`, `bookingType`, `passengerCount`).
   - Uses **PostGIS** (`ST_DWithin`, `ST_Distance`, `ST_LineLocatePoint`) for spatial filtering and route corridor alignment, plus **Google Maps Platform** (Routes / Distance Matrix API with caching & graceful degraded fallback) for road ETA and detour distance.
   - Scores candidates via Admin-configurable weights (`SystemSetting`): GPS freshness penalty/filter, available seat capacity, heading/route alignment, detour distance, road ETA, vehicle/driver status.
   - Returns ranked matches AND internal exclusion reasons (`CAPACITY_FULL`, `VEHICLE_FULL_BOOKED`, `GPS_OFFLINE`, `GPS_STALE`, `EXCESSIVE_DETOUR`, `DRIVER_UNAVAILABLE`) for admin debugging without exposing unavailable vehicles as bookable to customers.
7. **`BookingsModule` (Booking & Concurrency Engine)**:
   - Handles `SEAT` (single/multi-seat) and `FULL_VEHICLE` bookings on both `FIXED_ROUTE` and `FLEXIBLE_TRIP`.
   - **Zero-Double-Booking Concurrency Control**:
     - Runs inside `Serializable` or `ReadCommitted` + pessimistic row lock (`SELECT ... FROM trips WHERE id = $1 FOR UPDATE`) inside `prisma.$transaction`.
     - Enforces mutually exclusive occupancy:
       - `SEAT` booking checks `availableSeats >= requestedSeats` AND no active (`PENDING`/`AWAITING_APPROVAL`/`CONFIRMED`/`IN_PROGRESS`) `BookingVehicle` lock on that `Trip` (or overlapping time window for vehicle-level reservations).
       - `FULL_VEHICLE` booking checks `bookedSeats === 0` AND no active overlapping `BookingVehicle` on that `Vehicle`/`Trip`.
       - Database-level partial unique index / exclusion constraints reinforce application locks.
     - Temporary holds (`PENDING` with `holdExpiresAt`) reserve capacity immediately and auto-release via Worker + lazy expiry check.
     - Mandatory `Idempotency-Key` header persisted in `IdempotencyRecord` (scoped per user + endpoint + payload hash).
     - Preserves immutable `BookingStatusHistory` audit trail.
8. **`PaymentsModule` (Payment Engine)**:
   - `PaymentProvider` interface (`CashPaymentProvider`, pluggable `OnlinePaymentProvider` adapters).
   - `CASH`: Tracks expected amount, records collection by authorized `DRIVER` (only for trips assigned to them) or `ADMIN`, timestamps, collector ID, and blocks unauthorized modifications.
   - `ONLINE`: Creates Payment Intent in Backend, returns checkout redirect/token, verifies Webhook HMAC/signature over raw body, checks amount + currency + booking reference, enforces idempotent transaction deduplication (`providerTransactionId` unique constraint), updates `PaymentStatus` **solely from verified backend/webhook callbacks** (never from frontend query params), supports timeout expiration and `Refund` workflows.
9. **`NotificationsModule`**:
   - In-app notifications stored in DB + pushed via Socket.IO; extensible `NotificationChannelProvider` hooks for Email, WhatsApp, and Web/Mobile Push.
10. **`AuditModule`, `SettingsModule`, `HealthModule`**:
    - `AuditLog` records all security-sensitive & operational mutations (who, role, action, target entity, before/after diff, IP, trace ID).
    - `/health` (process liveness) and `/ready` (verifies PostgreSQL `SELECT 1`, PostGIS check, Redis `PING`, and GPS provider health status).

---

## 3. Core State Machines (Strictly Decoupled)

- **`BookingStatus`**: `PENDING` → `AWAITING_APPROVAL` → `CONFIRMED` → `IN_PROGRESS` → `COMPLETED` | `CANCELLED` | `EXPIRED` | `REJECTED`
- **`PaymentStatus`**: `UNPAID` → `PENDING` → `PAID` | `FAILED` → `PARTIALLY_REFUNDED` | `REFUNDED`
- **`TripStatus`**: `SCHEDULED` → `ACCEPTING_REQUESTS` → `DRIVER_ASSIGNED` → `READY` → `IN_PROGRESS` → `COMPLETED` | `CANCELLED`
- **`TripRequestStatus`**: `OPEN` → `ACCEPTED` | `REJECTED` | `EXPIRED` | `CANCELLED`
- **`LocationFreshness`**: `LIVE` | `STALE` | `OFFLINE` | `UNKNOWN`

---

## 4. Database Design Highlights (`PostgreSQL 16 + PostGIS 3.4 + Prisma`)

- **Primary Keys:** UUIDv7 / UUIDv4 across entities.
- **Financial Precision:** `Decimal(12, 2)` for all prices, fares, payments, refunds, and rules (never `Float`).
- **Timestamps:** All stored as `TIMESTAMPTZ` in UTC; localized in UI.
- **Geospatial Types:** PostGIS `geography(Point, 4326)` for vehicle locations, stops, pickups/destinations; `geography(LineString, 4326)` for route polylines, backed by `GIST` indexes.
- **Core Tables (24):**
  `User`, `UserSession`, `Role`, `Permission`, `RolePermission`, `Driver`, `Vehicle`, `VehicleAssignment`, `GPSDevice`, `GPSPosition`, `GpsProviderOutage`, `Route`, `RouteStop`, `Trip`, `TripRequest`, `Booking`, `BookingStatusHistory`, `BookingSeat`, `BookingVehicle`, `Payment`, `PaymentTransaction`, `Refund`, `PricingRule`, `Notification`, `AuditLog`, `SystemSetting`, `IdempotencyRecord`.
- **Financial & Historical Immutability:** Soft-deactivate users/drivers/vehicles (`status`, `archivedAt`) rather than deleting rows referenced by bookings, trips, or payments.
- **GPS Retention Policy:** Latest coordinate stored on `GPSDevice`/`VehicleSnapshot` for instant reads; `GPSPosition` history pruned by Worker after configurable retention window (default `90 days`) in batched deletes so disk does not bloat.

---

## 5. Dedicated Background Worker (`apps/worker`)

Runs separate container from `apps/api` using Redis + BullMQ:
- **Hold Expiry Job (every 30s):** Marks expired `PENDING` bookings as `EXPIRED`, releases `BookingSeat`/`BookingVehicle` capacity, updates trip availability, notifies customer.
- **GPS Polling & Staleness Sweep:** Polls active `GpsProviderAdapter` (only if provider uses polling, strictly within rate limits) and sweeps all `GPSDevice` freshness states (`LIVE -> STALE -> OFFLINE`), triggering Admin alerts on stale/offline spikes.
- **Fixed Route Trip Materializer:** Daily/hourly rolling scheduler creates upcoming `Trip` records from active `Route` schedules idempotently (`@@unique([routeId, scheduledDepartureAt])`).
- **Notification & Reminder Jobs:** Dispatches upcoming trip reminders, payment expiry warnings, and retryable external channel hooks.
- **GPS History Pruner:** Nightly batched cleanup older than `GPS_HISTORY_RETENTION_DAYS`.

---

## 6. Frontend Mobile-First Arabic RTL Architecture (`apps/web`)

### 6.1 Surface Mode Discipline (per `unslop` + `impeccable` + `ui_ux_pro_max`)
- **Root Setup:** `<html lang="ar" dir="rtl">`, Western digits (`0-9`) with `font-variant-numeric: tabular-nums`, `0` letter-spacing on Arabic, logical Tailwind properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`) everywhere, `IBM Plex Sans Arabic` + `IBM Plex Sans` + `IBM Plex Mono`.
- **Anti-Slop Guardrails:** No purple/glow gradients, no emoji icons (`lucide-react` 1.5px stroke only), no glassmorphism overload, no identical template cards across portals, directional icons mirrored cleanly.
- **Customer Surface (`/` & `/book`, `/trips`, `/bookings`, `/login`):**
  - **Mobile-First:** Full-screen interactive map canvas + draggable multi-snap Bottom Sheet (Search / Available Options / Vehicle Comparison), Map vs List toggle, large sticky booking CTA, offline/stale-GPS warning banners, draft state preserved locally on transient disconnect.
  - **Public Hero / Intro:** Restrained GSAP + Lenis scroll transition ONLY on the public marketing band (respecting `prefers-reduced-motion` and never blocking immediate access to the booking search bar).
- **Driver Portal (`/driver/*`):**
  - Designed mobile-first (`320px–430px` primary): 4-tab fixed Bottom Navigation (`الرحلة الحالية`, `الطلبات`, `التحصيل`, `حسابي` + drawer/sub-views for Assigned Vehicle, Trip History, Notifications, Passenger List, Booking Details).
  - Oversized thumb-friendly action buttons (`Accept`, `Start Trip`, `Complete Trip`, `Record Cash`), zero desktop tables inside driver mobile views.
- **Admin Operations Dashboard (`/admin/*`):**
  - Responsive operational shell: collapsible right-hand RTL sidebar on desktop (`>= 1024px`) converting to slide-over drawer on mobile/tablet; data tables seamlessly switch to structured mobile action cards below `md`; dedicated sub-routes for all 19 operational sections so no single screen is overloaded.

---

## 7. Security & Production Deployment (`infra/` + Coolify)

- **Multi-stage Dockerfiles** for `apps/web`, `apps/api`, `apps/worker`, running as non-root `node` user (`uid 1001`) with `HEALTHCHECK`.
- **Internal Docker Network:** Only `web` and `api` HTTP/Socket ports are exposed to Coolify/Nginx reverse proxy; `postgres` and `redis` stay strictly internal with zero public ports.
- **Zero-Data-Loss Persistence:**
  - Named external/persistent volumes for `postgres_data` and `uploads_data`.
  - Production startup executes **`prisma migrate deploy`** (never `migrate reset`, never `down -v`, never auto-seeding over existing data).
- **Backups & Rollback:** Automated `pg_dump -Fc` + uploads archive script shipped in `infra/scripts/`, tested via restore drill, plus versioned image rollback guide.
