# Approved Project Decisions — Smart Transportation & Fleet Booking Platform

**Date:** 2026-12-08  
**Phase:** Phase 1 (Locked Baseline Before Implementation)  
**Scope:** Operational defaults, localization, brand configurability, maps/GPS boundaries, and payment architecture invariants consumed by Phases 1–7.

---

## 1. Operating Geography, Currency & Timezone

| Parameter | Locked Default | Implementation Rule |
|---|---|---|
| **Country** | Egypt (`EG`) | Egyptian phone validation (`^01[0125]\d{8}$` / normalized `+20`), Cairo/Egyptian transit UX copy, WGS84 spatial queries (`SRID 4326`). |
| **Currency** | `EGP` (Egyptian Pound / `ج.م`) | Stored in PostgreSQL as `Decimal(12, 2)` (never `Float`). Formatted via `Intl.NumberFormat('ar-EG', { style: 'currency', currency: 'EGP', numberingSystem: 'latn' })` (or explicit `Decimal` string + `ج.م`). |
| **Timezone** | `Africa/Cairo` | All timestamps stored in UTC (`TIMESTAMPTZ` in PostgreSQL, ISO-8601 UTC on wire/JSON) and rendered in `SystemSetting.timezone` (default `Africa/Cairo`) via `Intl.DateTimeFormat`. |
| **Primary Locale & Direction** | Arabic (`ar`, `dir="rtl"`) | `<html lang="ar" dir="rtl">` at root. Western digits (`0-9`, `numberingSystem: 'latn'`) with `tabular-nums` everywhere; zero mixing with Arabic-Indic (`٠-٩`). |
| **Future English Readiness** | `en` (`dir="ltr"`) ready | All styling uses CSS logical properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`, `rounded-s-*`, `rounded-e-*`), `Intl` formatters, and dictionary-backed labels—never hardcoded `left`/`right` or RTL assumptions in layout CSS. |

---

## 2. Admin-Editable Brand & Company Identity (`SystemSetting`)

- **No Hardcoded Brand Lock:** Company name, logo asset (light/dark mark), support phone, support email, WhatsApp link, operational copy overrides, and currency/timezone defaults MUST NOT be hardcoded into domain logic or static UI constants.
- **Single Source of Truth:** All tenant/company metadata is stored in `SystemSetting` and editable at runtime from the Admin Dashboard (`/admin/settings`, Section 18).
- **Safe Initial Bootstrap:** Initial dev/bootstrap creates default `SystemSetting` rows **only if missing** (`createMany` / `upsert` only when key does not exist), never overwriting operator-edited production values on restart or deploy.

---

## 3. Payment Architecture (`Cash` + `PaymentProvider` Abstraction)

1. **Cash Operational From Day One (`CASH`):**
   - `CashPaymentProvider` requires zero external credentials.
   - Tracks expected `Decimal(12, 2)` amount per booking.
   - Collection recording is restricted on the backend to either an `ADMIN` or the `DRIVER` currently assigned to that booking's `Trip` (`OwnershipGuard` + `RolesGuard`).
   - Every cash collection records collector user ID, UTC timestamp, optional receipt reference, and immutable `AuditLog` + `PaymentTransaction` entry. Drivers cannot edit or void an already-recorded cash payment.
2. **Online Payment Strictly Abstracted (`ONLINE`):**
   - Integrated via `PaymentProvider` (`CashPaymentProvider` / pluggable `OnlinePaymentProvider` implementations) in `PaymentsModule` (detailed in [PAYMENT_ABSTRACTION_NOTES.md](./PAYMENT_ABSTRACTION_NOTES.md)).
   - **No vendor is coupled into core domain schemas or frontend flows.** Any future Egyptian/regional gateway (Paymob, Fawry, Tap, Moyasar, Sha7nawy, Stripe) plugs in as an isolated adapter.
   - Local Postman collections (`Sha7nawy-Gate-Payment-API.postman_collection.json` and `Sha7nawy-Gate-Payment-API-v2.postman_collection.json` in Downloads) were audited **strictly for pattern extraction** (`HOSTED_LINK` vs `DIRECT_WALLET_CONFIRM` vs `REDIRECT` intent types, external `order_id` idempotency, raw-body HMAC-SHA256 webhook verification + delivery UUID / timestamp anti-replay, server status inquiry fallback, unified error codes). Zero Sha7nawy keys, endpoints, or vendor coupling exist in platform interfaces.
3. **Authoritative Payment State Rule:**
   - Frontend return URLs (`success_url`, `fail_url`, `?status=paid`) are **strictly non-authoritative** UX triggers.
   - `PaymentStatus` transitions to `PAID` **only** from a verified backend webhook (`HMAC-SHA256` + amount + currency + `order_id` match inside a locked DB transaction), an authenticated server-to-server gateway status inquiry, or an authorized Driver/Admin Cash collection call.

---

## 4. Google Maps Platform (Environment-Injected Keys & Graceful Fallback)

- **Environment Variable Boundary:**
  - Client browser key: `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (restricted in Google Cloud Console by HTTP referrer).
  - Server routing/distance key: `GOOGLE_MAPS_SERVER_API_KEY` (restricted by server IP and Routes / Distance Matrix / Geocoding APIs; never sent to browser).
- **Degraded / Keyless Operation:**
  - Until keys are configured in `.env` (or if Google Maps API fails/throttles), the UI renders a functional fallback map surface/corridor preview and `MatchingModule` falls back to PostGIS `ST_Distance` / stored route polyline geometry with explicit `etaSource: 'ESTIMATED_FALLBACK'` metadata.
  - The UI MUST label fallback estimates clearly (`تقديري`) and never represent straight-line fallback estimates as live traffic ETA.

---

## 5. GPS Integration (`GpsProviderAdapter` & Dev-Only `MockGpsProvider`)

- **Strict Boundary Preservation:** All GPS ingestion, device discovery, and webhook/polling translation lives strictly inside `GpsModule` behind `GpsProviderAdapter` as locked in [ITRACK_INTEGRATION_CONTRACT.md](./ITRACK_INTEGRATION_CONTRACT.md).
- **Development & Test Strategy:**
  - Until official iTrack API documentation, endpoints, auth scheme, rate limits, and sandbox credentials are delivered, development and automated tests run `MockGpsProvider` (`GPS_PROVIDER=mock`), explicitly simulating `LIVE`, `STALE`, `OFFLINE`, and `UNKNOWN` vehicle telemetry along Egyptian corridors.
  - `NODE_ENV=production` startup enforces an explicit safety guard against running `GPS_PROVIDER=mock` unintentionally (failing `/ready` or boot unless an explicit non-prod test override is declared).
- **Freshness Honesty Rule:**
  - Threshold defaults (configurable via `SystemSetting`): `LIVE <= 60s`, `STALE <= 300s`, `OFFLINE > 300s` (bounded so `liveThreshold >= 1.5 * pollInterval` once iTrack polling cadence is known), `UNKNOWN` when zero valid fixes exist.
  - `OFFLINE` and `UNKNOWN` vehicles MUST NEVER appear as live moving bookable vehicles. `STALE` vehicles MUST carry explicit staleness badges and last-updated Cairo/relative timestamps (`آخر تحديث منذ 4 دقائق`) and incur matching penalties or exclusion per `SystemSetting`.

---

## 6. Domain & Concurrency Invariants

1. **Decoupled State Machines (Never Merged):**
   - `BookingStatus`: `PENDING` | `AWAITING_APPROVAL` | `CONFIRMED` | `IN_PROGRESS` | `COMPLETED` | `CANCELLED` | `EXPIRED` | `REJECTED`
   - `PaymentStatus`: `UNPAID` | `PENDING` | `PAID` | `FAILED` | `PARTIALLY_REFUNDED` | `REFUNDED`
   - `TripStatus`: `SCHEDULED` | `ACCEPTING_REQUESTS` | `DRIVER_ASSIGNED` | `READY` | `IN_PROGRESS` | `COMPLETED` | `CANCELLED`
   - `TripRequestStatus`: `OPEN` | `ACCEPTED` | `REJECTED` | `EXPIRED` | `CANCELLED`
   - `LocationFreshness`: `LIVE` | `STALE` | `OFFLINE` | `UNKNOWN`
2. **Entity Separation:** `User` (auth identity), `Driver` (operational driver record), `Vehicle` (physical fleet unit), and `VehicleAssignment` (historical driver-to-vehicle link with at most one `isCurrent = true` per vehicle) remain separate database entities.
3. **Seat vs Full-Vehicle Mutual Exclusion:** `SEAT` and `FULL_VEHICLE` occupancy on a `Trip` is mutually exclusive and enforced inside `prisma.$transaction` with `SELECT ... FOR UPDATE` row locks plus database partial unique/exclusion constraints and `Idempotency-Key` protection (`holdExpiresAt` default `600s`).
4. **Single-Winner Flexible Acceptance:** Flexible `TripRequest` acceptance executes an atomic conditional update (`WHERE id = $1 AND status = 'OPEN'`) inside a DB transaction; concurrent second acceptances fail cleanly with `409 Conflict`.
5. **Production Zero-Data-Loss Persistence:** Docker + Coolify deployment uses persistent volumes (`postgres_data`, `uploads_data`, `redis_data`), executes `prisma migrate deploy` on boot, and prohibits `migrate reset`, `down -v`, `DROP DATABASE`, or destructive seeding.

---

## 7. External Assets Deferred Pending Provisioning

| Dependency | Current Status | Unblocked Work Now vs Gated Work |
|---|---|---|
| **iTrack GPS Vendor Docs & Credentials** | Pending from company | Contract, `MockGpsProvider`, Worker, Socket.IO, Matching, and UI proceed now; live `ITrackGpsAdapter` HTTP/webhook binding waits on vendor specs (Section 5 of `ITRACK_INTEGRATION_CONTRACT.md`). |
| **Online Payment Gateway Choice & Keys** | Pending selection | `PaymentProvider` abstraction, `CashPaymentProvider`, webhook verifier, and checkout state UI proceed now; vendor adapter binds when chosen. |
| **Google Maps API Keys** | Pending env injection | Map wrapper, markers, route overlays, and degraded fallback work now; live tiles & traffic Routes/Distance Matrix activate on key injection. |
| **Docker / Postgres+PostGIS / Redis Runtime** | Not installed on local Windows host (`PROJECT_DISCOVERY.md`) | Schema, migrations, unit/contract/Playwright UI tests run locally; live PostGIS spatial tests & backup/restore drills execute once Docker Desktop or Staging VPS connects. |
