# Smart Transportation & Fleet Booking Platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a production-grade, mobile-first Arabic RTL Smart Transportation & Fleet Booking platform (Customer, Driver, Admin) backed by a NestJS modular monolith, PostgreSQL + PostGIS, Redis/BullMQ worker, Socket.IO real-time fleet tracking, pluggable GPS (`GpsProviderAdapter` starting with documented `ITrackGpsAdapter` contract) and Payment providers, packaged for zero-data-loss VPS + Coolify Docker deployment.

**Architecture:** `pnpm` monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/shared`, `packages/config`, `infra/`). Backend uses NestJS REST + Socket.IO + Prisma ORM over PostgreSQL/PostGIS with row-level transaction locks and BullMQ background jobs. Frontend uses Next.js App Router + Tailwind + shadcn/ui with distinct mobile-first RTL UX per role.

**Tech Stack:** Next.js, TypeScript, Tailwind CSS, shadcn/ui, GSAP + Lenis (public landing only), NestJS, Prisma ORM, PostgreSQL 16 + PostGIS 3.4, Redis + BullMQ, Socket.IO, Google Maps Platform, Playwright, Vitest/Jest, Docker + Coolify.

**Spec:** [PROJECT_DISCOVERY.md](./PROJECT_DISCOVERY.md), [ARCHITECTURE.md](./ARCHITECTURE.md), [docs/ITRACK_INTEGRATION_CONTRACT.md](./docs/ITRACK_INTEGRATION_CONTRACT.md).

---

## Global Constraints

- Fixed Routes auto-confirm only when capacity & rules pass; Flexible Trips require authorized Driver or Admin approval and forbid dual-driver acceptance.
- Support both `SEAT` (single/multi) and `FULL_VEHICLE` bookings; mutually exclusive occupancy per trip/period enforced in DB transactions & constraints.
- Strict separation of `BookingStatus`, `PaymentStatus`, `TripStatus`, and `TripRequestStatus`.
- Strict separation of `User`, `Driver`, `Vehicle`, and historical `VehicleAssignment`.
- All prices/amounts stored in `Decimal(12, 2)`; all timestamps stored in UTC; coordinates in PostGIS `geography(Point/LineString, 4326)`.
- Never fabricate undocumented iTrack API endpoints; isolate all GPS access behind `GpsProviderAdapter`; never display `STALE`/`OFFLINE`/`UNKNOWN` GPS as `LIVE`.
- Payment confirmation only via backend/verified webhook (never frontend query params); `PaymentProvider` abstraction supports `CASH` and pluggable `ONLINE`.
- RBAC & resource ownership checks enforced on backend API & Socket.IO gateways.
- Mobile-first Arabic RTL (`lang="ar" dir="rtl"`), logical CSS properties (`ms-*`/`me-*`/`ps-*`/`pe-*`), `0` Arabic letter-spacing, Western digits with `tabular-nums`, tested across `320px`..`1440px`.
- Production deployments (`Coolify + Docker`) must NEVER run `down -v`, `migrate reset`, `DROP DATABASE`, or destructive seed scripts.

## Review Focus (Top 5 High-Risk Edge & Failure Modes)

1. **Last-seat race condition & Seat vs Full-Vehicle collision:** Simultaneous `POST /bookings` requests for the final seat, or concurrent seat booking + full-vehicle booking on the same trip, must leave exactly one winner and fail the others cleanly with `409 Conflict` under DB row locks (`SELECT ... FOR UPDATE`) and exclusion/unique guards.
2. **Dual-driver flexible trip acceptance race:** Two eligible drivers accepting the same `TripRequest` simultaneously must allow only the first atomic `UPDATE ... WHERE status = 'OPEN'` to succeed and reject the second cleanly without creating duplicate trips.
3. **Stale/offline GPS masquerading as live fleet availability:** Vehicles whose `recordedAt` exceeds freshness threshold or whose coordinates are invalid `(0,0)` / future-skewed must immediately transition to `STALE`/`OFFLINE`, display clear timestamp badges, and never appear as live bookable options.
4. **Online payment webhook replay, tampering, or frontend-spoofed confirmation:** Replayed webhooks, invalid HMAC signatures, mismatched amount/currency, or client redirect query params (`?status=paid`) must never mark a `Payment` as `PAID`.
5. **RTL & Mobile viewport overflow / map-sheet trap:** On `320px`–`390px` viewports with Arabic RTL text, soft keyboards, bottom sheets, and driver bottom navs must never cause horizontal overflow (`scrollWidth <= clientWidth`) or cover primary sticky CTAs.

---

## Phase Roadmap & Task Decomposition

### Phase 0: Discovery & Architecture (Current Phase — Completed Pending Review)
- [x] **Task 0.1:** Full machine/repo/toolchain/skills inspection -> `PROJECT_DISCOVERY.md`
- [x] **Task 0.2:** iTrack GPS Integration Contract & missing vendor spec matrix -> `docs/ITRACK_INTEGRATION_CONTRACT.md`
- [x] **Task 0.3:** System & database architecture specification -> `ARCHITECTURE.md`
- [x] **Task 0.4:** Master phased implementation plan -> `IMPLEMENTATION_PLAN.md`

---

### Phase 1: Design System, Tokens & Mobile-First UX Spec
- **Files:** `docs/DESIGN_SYSTEM.md`, `packages/config/tailwind/`, `apps/web/src/styles/tokens.css`, `apps/web/src/components/ui/`
- **Interfaces:** Produces RTL design tokens, typography (`IBM Plex Sans Arabic` + `IBM Plex Sans` + `IBM Plex Mono`), semantic freshness/status colors, mobile bottom-sheet & bottom-nav primitives, responsive table-to-card component.
- [ ] **Task 1.1:** Consult `ui_ux_pro_max`, `unslop` (`rtl.md`, `tokens.md`), `impeccable` (`mode-operate.md`, `craft-floor.md`), and `modern-web-guidance` (modals/dialogs, drawers, tables, forms, geolocation) to produce `docs/DESIGN_SYSTEM.md`.
- [ ] **Task 1.2:** Scaffold `packages/shared` (enums, Zod schemas, shared types) and `packages/config` (TSConfig, ESLint, Tailwind RTL theme tokens).
- [ ] **Task 1.3:** Build reusable RTL mobile-first UI primitives in `apps/web` (`BottomSheet`, `DriverBottomNav`, `AdminDrawerShell`, `DataCardTable`, `FreshnessBadge`, `ConnectionBanner`, `SkeletonStates`).

---

### Phase 2: Core Backend, Database Schema, Auth & Fleet Management
- **Files:** `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/`, `apps/api/src/modules/{auth,rbac,users,drivers,vehicles,routes,trips,audit,settings,health}/`, `docs/DATABASE_SCHEMA.md`, `docs/PERMISSIONS_MATRIX.md`
- **Interfaces:** Consumes `@smart-fleet/shared`; produces Prisma client, REST `/api/v1/*`, JWT+cookie auth, RBAC guards, Fixed Route & Trip APIs, `VehicleAssignment` history APIs.
- [ ] **Task 2.1:** Initialize NestJS `apps/api` and Prisma schema with all 24+ tables, UUID PKs, `Decimal(12,2)`, UTC `TIMESTAMPTZ`, PostGIS extensions (`geography(Point/LineString, 4326)`), GIST/unique indexes.
- [ ] **Task 2.2:** Create and verify initial SQL/Prisma migrations (`prisma migrate dev` / `deploy` compatible) and document `docs/DATABASE_SCHEMA.md`.
- [ ] **Task 2.3:** Implement `AuthModule` + `RbacModule` (Argon2id, JWT + refresh token sessions, CSRF protection, `CUSTOMER`/`DRIVER`/`ADMIN` permissions & ownership guards) + TDD permission tests + `docs/PERMISSIONS_MATRIX.md`.
- [ ] **Task 2.4:** Implement `DriversModule`, `VehiclesModule`, `VehicleAssignment` (transactional driver swap preserving history), `SettingsModule`, and `AuditModule`.
- [ ] **Task 2.5:** Implement `RoutesModule` (`Route` + ordered `RouteStop` + geometry) and `TripsModule` (Fixed trip scheduler + `Trip` lifecycle transitions with role checks) + unit/integration tests.
- [ ] **Task 2.6:** Implement `/health` and `/ready` endpoints verifying Postgres, PostGIS, Redis, and GPS status.

---

### Phase 3: GPS Integration (`GpsProviderAdapter`), Worker & Real-time Maps
- **Files:** `apps/api/src/modules/gps/`, `apps/api/src/modules/matching/`, `apps/worker/src/`, `apps/web/src/components/map/`, `docs/GPS_INTEGRATION.md`
- **Interfaces:** Implements `GpsProviderAdapter`, `MockGpsProvider`, `ITrackGpsAdapter` (gated by verified vendor contract/creds), `MatchingEngine`, Socket.IO fleet gateway, Google Maps wrapper.
- [ ] **Task 3.1:** Implement `GpsModule`: `GpsProviderAdapter` registry, coordinate/timestamp normalization, `LocationFreshness` state machine (`LIVE`/`STALE`/`OFFLINE`/`UNKNOWN`), outage logging, `MockGpsProvider` for dev/test.
- [ ] **Task 3.2:** Implement `ITrackGpsAdapter` shell + fixture-driven contract test suite (complete live HTTP/webhook binding once official iTrack API docs & sandbox creds arrive).
- [ ] **Task 3.3:** Implement `apps/worker` (`BullMQ` + Redis): GPS poll scheduler with rate-limiter & circuit breaker, staleness sweep, fixed-route trip generator, GPS retention pruner, hold expiry sweeper.
- [ ] **Task 3.4:** Implement Socket.IO Gateway (`apps/api`) with Redis adapter, role-scoped rooms, and reconnect snapshot sync without full-page reload.
- [ ] **Task 3.5:** Implement `MatchingEngine` (`apps/api/src/modules/matching/`) using PostGIS spatial queries + Google Maps Routes/Distance Matrix (with graceful offline/no-key degraded flag) + admin-configurable ranking weights + unit tests for exclusion reasons & ranking.
- [ ] **Task 3.6:** Document `docs/GPS_INTEGRATION.md`.

---

### Phase 4: Booking Engine, Flexible Requests & Payment Engine
- **Files:** `apps/api/src/modules/bookings/`, `apps/api/src/modules/payments/`, `apps/api/src/modules/notifications/`, `docs/BOOKING_RULES.md`, `docs/PAYMENT_FLOW.md`, `docs/API_DOCUMENTATION.md`
- **Interfaces:** Produces atomic Seat / Multi-Seat / Full-Vehicle booking endpoints, Flexible `TripRequest` approval endpoints, `PaymentProvider` abstraction (`CASH` + pluggable `ONLINE`), `NotificationModule`.
- [ ] **Task 4.1:** Implement `BookingsModule` with `Idempotency-Key` middleware, `PENDING` temporary holds (`holdExpiresAt`), `SELECT ... FOR UPDATE` row locks, Seat vs Full-Vehicle mutual exclusion, Fixed auto-confirm vs Flexible approval flow, cancellation policy engine, and `BookingStatusHistory`.
- [ ] **Task 4.2:** Implement `TripRequest` workflow: creation, eligible driver/admin broadcast, atomic single-winner driver acceptance (`WHERE status = 'OPEN'`), manager override/assignment, expiry.
- [ ] **Task 4.3:** Implement `PaymentsModule`: `PaymentProvider` interface, `CashPaymentProvider` (authorized driver/admin collection logging), `OnlinePaymentProvider` interface + `WebhookVerifier` (HMAC signature check, amount/currency/booking check, replay prevention, refund state machine).
- [ ] **Task 4.4:** Implement `NotificationsModule` (In-App + Socket.IO + pluggable channel adapters for Email/WhatsApp/Push) for all 11 lifecycle events.
- [ ] **Task 4.5:** Write and run critical concurrency & security tests (simultaneous last-seat contention, seat vs full-vehicle conflict, dual-driver request race, webhook replay/tamper, frontend confirmation block) + document `BOOKING_RULES.md`, `PAYMENT_FLOW.md`, `API_DOCUMENTATION.md`.

---

### Phase 5: Customer, Driver & Admin Mobile-First Interfaces (`apps/web`)
- **Files:** `apps/web/src/app/(public)/`, `apps/web/src/app/(customer)/`, `apps/web/src/app/driver/`, `apps/web/src/app/admin/`
- **Interfaces:** Consumes REST APIs + Socket.IO; adheres strictly to Mobile-First Arabic RTL and Unslop/Impeccable passes.
- [ ] **Task 5.1:** Public & Customer Mobile-First Experience: concise landing hero (measured GSAP/Lenis motion on public hero only, never obstructing booking), interactive map + draggable bottom sheet, manual + optional geolocation pickup, fixed & flexible search, vehicle comparison cards with explicit GPS freshness timestamps, seat/full-vehicle selector, payment choice, live booking tracker, history & cancellation, offline draft persistence.
- [ ] **Task 5.2:** Driver Mobile Portal (`/driver/*`): Login, Current Trip dashboard (primary screen with large touch actions), Assigned Vehicle, Flexible Trip Requests queue, Passenger List, Booking Details, Cash Payment Collection, Trip History, Notifications, Profile, Bottom Navigation.
- [ ] **Task 5.3:** Admin Responsive Operations Dashboard (`/admin/*`): All 19 sections (`Overview`, `Live Fleet Map`, `Vehicles`, `Drivers`, `Customers`, `Routes`, `Route Stops`, `Trips`, `Booking Management`, `Flexible Trip Requests`, `Payments`, `Pricing`, `Notifications`, `Reports`, `GPS Integration`, `Payment Gateway Settings`, `Roles & Permissions`, `System Settings`, `Audit Logs`), collapsible sidebar -> mobile drawer, searchable/filterable tables -> mobile cards.
- [ ] **Task 5.4:** Visual Polish & RTL Audit (`unslop` 9-pass check, `impeccable` mode audit, `modern-web-guidance` check).

---

### Phase 6: Testing, Security & Responsive QA
- **Files:** `tests/e2e/`, `docs/TEST_REPORT.md`
- **Interfaces:** Automated Unit + Integration + Playwright Responsive E2E suites.
- [ ] **Task 6.1:** Verify 100% unit & integration suite pass across Matching, Pricing, Booking concurrency, Payment state machine, RBAC/Ownership, GPS normalization, Socket.IO.
- [ ] **Task 6.2:** Run Playwright E2E across all critical customer/driver/admin flows AND responsive matrix (`320`, `360`, `375`, `390`, `414`, `430`, `768`, `1024`, `1280`, `1440`) in Arabic RTL, checking zero horizontal overflow, touch targets, bottom sheets, virtual keyboard layout, and maps.
- [ ] **Task 6.3:** Security verification pass (headers, rate limiting, CSRF, JWT/refresh rotation, secret leak grep, backend authorization negative tests).
- [ ] **Task 6.4:** Produce documented `docs/TEST_REPORT.md` with exact observed commands, counts, and any external blocker status.

---

### Phase 7: Production Deployment (Docker + VPS + Coolify + Backups)
- **Files:** `infra/docker/*`, `docker-compose.prod.yml`, `infra/scripts/*`, `docs/{DEPLOYMENT_GUIDE,PRODUCTION_CHECKLIST,VPS_DEPLOYMENT_GUIDE,COOLIFY_SETUP,DOCKER_ARCHITECTURE,ENVIRONMENT_VARIABLES,DATABASE_BACKUP_RESTORE,PRODUCTION_OPERATIONS,DEPLOYMENT_ROLLBACK}.md`
- [ ] **Task 7.1:** Finalize multi-stage non-root Dockerfiles (`web`, `api`, `worker`), healthchecks, and Coolify-compatible `docker-compose.prod.yml` with persistent volumes (`postgres_data`, `uploads_data`, `redis_data`).
- [ ] **Task 7.2:** Write and test Backup (`pg_dump -Fc` + uploads + offsite sync hook) & Restore verification scripts.
- [ ] **Task 7.3:** Author all 9 required Production & Coolify runbooks and checklists.
- [ ] **Task 7.4:** Perform staging deployment verification (build, `prisma migrate deploy`, `/ready`, Socket.IO, worker, redeploy without data loss, backup & restore drill).

---

## Required Documentation Matrix (Deliverables Checklist)

| File | Target Location | Phase |
|---|---|---|
| `PROJECT_DISCOVERY.md` | `./PROJECT_DISCOVERY.md` | Phase 0 (Done) |
| `ITRACK_INTEGRATION_CONTRACT.md` | `./docs/ITRACK_INTEGRATION_CONTRACT.md` | Phase 0 (Done) |
| `ARCHITECTURE.md` | `./ARCHITECTURE.md` | Phase 0 (Done) |
| `IMPLEMENTATION_PLAN.md` | `./IMPLEMENTATION_PLAN.md` | Phase 0 (Done) |
| `DESIGN_SYSTEM.md` | `./docs/DESIGN_SYSTEM.md` | Phase 1 |
| `DATABASE_SCHEMA.md` | `./docs/DATABASE_SCHEMA.md` | Phase 2 |
| `PERMISSIONS_MATRIX.md` | `./docs/PERMISSIONS_MATRIX.md` | Phase 2 |
| `GPS_INTEGRATION.md` | `./docs/GPS_INTEGRATION.md` | Phase 3 |
| `BOOKING_RULES.md` | `./docs/BOOKING_RULES.md` | Phase 4 |
| `PAYMENT_FLOW.md` | `./docs/PAYMENT_FLOW.md` | Phase 4 |
| `API_DOCUMENTATION.md` | `./docs/API_DOCUMENTATION.md` | Phase 4 |
| `TEST_REPORT.md` | `./docs/TEST_REPORT.md` | Phase 6 |
| `DEPLOYMENT_GUIDE.md` | `./docs/DEPLOYMENT_GUIDE.md` | Phase 7 |
| `PRODUCTION_CHECKLIST.md` | `./docs/PRODUCTION_CHECKLIST.md` | Phase 7 |
| `VPS_DEPLOYMENT_GUIDE.md` | `./docs/VPS_DEPLOYMENT_GUIDE.md` | Phase 7 |
| `COOLIFY_SETUP.md` | `./docs/COOLIFY_SETUP.md` | Phase 7 |
| `DOCKER_ARCHITECTURE.md` | `./docs/DOCKER_ARCHITECTURE.md` | Phase 7 |
| `ENVIRONMENT_VARIABLES.md` | `./docs/ENVIRONMENT_VARIABLES.md` | Phase 7 |
| `DATABASE_BACKUP_RESTORE.md` | `./docs/DATABASE_BACKUP_RESTORE.md` | Phase 7 |
| `PRODUCTION_OPERATIONS.md` | `./docs/PRODUCTION_OPERATIONS.md` | Phase 7 |
| `DEPLOYMENT_ROLLBACK.md` | `./docs/DEPLOYMENT_ROLLBACK.md` | Phase 7 |
