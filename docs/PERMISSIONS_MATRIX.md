# Permissions & Authorization Matrix — Smart Transportation & Fleet Booking Platform

**Scope:** Authoritative Backend RBAC (`RbacModule`), Authentication (`AuthModule`), Resource Ownership (`OwnershipService`), and Endpoint Access Control for `CUSTOMER`, `DRIVER`, and `ADMIN`.  
**Source of Truth in Code:** `apps/api/src/modules/rbac/rbac.constants.ts`, `apps/api/src/modules/rbac/guards/`, `apps/api/src/modules/rbac/ownership.service.ts`, `apps/api/src/app.module.ts`.

---

## 1. Security Invariants & Guard Execution Chain

1. **Global Guard Pipeline (`AppModule` `APP_GUARD` order):**
   `ThrottlerGuard` → `JwtAuthGuard` → `RolesGuard` → `PermissionsGuard`
2. **Deny-by-Default Policy:** Every route without `@Public()` requires a valid `HS256` Bearer access JWT (`type: 'access'`) belonging to an `ACTIVE` `User`. Suspended (`SUSPENDED`) or archived (`ARCHIVED`) accounts are denied (`401`) immediately even if a previously signed access token has not expired yet.
3. **Least-Privilege Public Registration:** `POST /api/v1/auth/register` unconditionally assigns `primaryRole = 'CUSTOMER'` and `status = 'ACTIVE'`, ignoring any client-supplied `role`, `primaryRole`, or `status`.
4. **Driver vs User vs Vehicle Separation:** `User` stores authentication identity; `Driver` stores operational driver data linked 1:1 via `Driver.userId`; `Vehicle` and `VehicleAssignment` remain separate entities. `JwtAuthGuard` attaches `driverId` (`Driver.id | null`) onto `req.user` from the database so ownership checks (`assertDriverOwns`) cannot be forged by client payloads.
5. **UI Links Are Never Security:** Frontend route hiding or disabled buttons in `apps/web` are strictly UX conveniences; every authorization and ownership check runs on the NestJS backend (and Socket.IO gateways).

---

## 2. Canonical Roles (`UserRole`)

| Role Key | Arabic Label | English Label | Operational Scope |
|---|---|---|---|
| `CUSTOMER` | عميل | Customer | Search routes/vehicles, create/cancel own flexible requests & bookings, initiate own payments, track own active trips, read own notifications. |
| `DRIVER` | سائق | Driver | Execute assigned `Trip` status transitions, read assigned trip passenger manifest, inspect assigned `Vehicle`, view/accept `OPEN` flexible `TripRequest` items, record `CASH` payment collection **only** for assigned trips. |
| `ADMIN` | مدير النظام | System Administrator | Full operational control across fleet, drivers, vehicles, GPS devices/outages, routes, trips, bookings, payments/refunds, pricing, users, roles/permissions, system settings, reports, and immutable audit logs. |

---

## 3. Granular Permission Matrix (`Permission` Catalog)

Legend: `Yes` = granted by default in `DEFAULT_ROLE_PERMISSIONS`; `No` = denied by default.

| Permission Code | Resource | Action | `CUSTOMER` | `DRIVER` | `ADMIN` | Purpose / Constraint |
|---|---|---|---|---|---|---|
| `profile:read` | `profile` | `read` | Yes | Yes | Yes | Read own authenticated profile (`GET /api/v1/auth/me`) |
| `profile:update` | `profile` | `update` | Yes | Yes | Yes | Update own locale & profile preferences |
| `users:read` | `users` | `read` | No | No | Yes | List/search user accounts (never returns `passwordHash`) |
| `users:manage` | `users` | `manage` | No | No | Yes | Change user status (`ACTIVE` / `SUSPENDED` / `ARCHIVED`) & revoke active sessions |
| `roles:manage` | `roles` | `manage` | No | No | Yes | List roles/permissions & update role permission grants (`ADMIN` retains `roles:manage` lockout protection) |
| `drivers:read` | `drivers` | `read` | No | No | Yes | View driver directory and license metadata |
| `drivers:manage` | `drivers` | `manage` | No | No | Yes | Create, update, suspend, archive driver records |
| `driver:self:read` | `driver` | `self:read` | No | Yes | Yes | Read own driver operational profile (`GET /api/v1/driver/me`) |
| `driver:self:vehicle:read` | `driver` | `self:vehicle:read` | No | Yes | Yes | Read own currently assigned vehicle (`GET /api/v1/driver/me/vehicle`) |
| `driver:self:vehicle:update` | `driver` | `self:vehicle:update` | No | Yes | Yes | Submit manual 1-tap hub or device GPS location check-in for own active vehicle (`PATCH /api/v1/driver/me/vehicle/location`) |
| `vehicles:read` | `vehicles` | `read` | No | Yes | Yes | View fleet vehicles (`DRIVER` scoped to own active `VehicleAssignment` via ownership check) |
| `vehicles:manage` | `vehicles` | `manage` | No | No | Yes | Manage vehicles & transactional driver-to-vehicle assignments |
| `gps:read` | `gps` | `read` | No | No | Yes | View live/historical GPS telemetry and device freshness diagnostics |
| `gps:manage` | `gps` | `manage` | No | No | Yes | Configure GPS devices, provider mode, and outage logs |
| `routes:read` | `routes` | `read` | Yes | Yes | Yes | View active fixed routes and ordered stops |
| `routes:manage` | `routes` | `manage` | No | No | Yes | Create, edit, and deactivate fixed route templates and stops |
| `trips:read` | `trips` | `read` | Yes | Yes | Yes | View scheduled/active trips (`DRIVER` scoped to assigned/eligible trips) |
| `trips:manage` | `trips` | `manage` | No | No | Yes | Schedule, reassign, override, and cancel trips |
| `trips:execute` | `trips` | `execute` | No | Yes | Yes | Driver execution transitions (`READY -> IN_PROGRESS -> COMPLETED`) on assigned trips |
| `trip_requests:create` | `trip_requests` | `create` | Yes | No | Yes | Create/cancel own flexible trip requests |
| `trip_requests:read_own` | `trip_requests` | `read_own` | Yes | No | Yes | View own flexible trip requests (enforced via `assertCustomerOwns`) |
| `trip_requests:read_open` | `trip_requests` | `read_open` | No | Yes | Yes | View eligible `OPEN` flexible trip requests |
| `trip_requests:accept` | `trip_requests` | `accept` | No | Yes | Yes | Atomically accept an `OPEN` flexible trip request (`WHERE status = 'OPEN'`) |
| `trip_requests:manage` | `trip_requests` | `manage` | No | No | Yes | Admin dispatch, manual driver assignment, or rejection of trip requests |
| `bookings:create` | `bookings` | `create` | Yes | No | Yes | Create `SEAT` or `FULL_VEHICLE` bookings |
| `bookings:read_own` | `bookings` | `read_own` | Yes | No | Yes | Read and cancel own bookings (enforced via `assertCustomerOwns`) |
| `bookings:read_assigned` | `bookings` | `read_assigned` | No | Yes | Yes | View passenger manifest for trips assigned to the driver (enforced via `assertDriverOwns`) |
| `bookings:manage` | `bookings` | `manage` | No | No | Yes | Admin view, force-confirm, reject, or cancel any booking |
| `payments:initiate` | `payments` | `initiate` | Yes | No | Yes | Initiate online checkout intent for own booking (server computes `EGP` amount) |
| `payments:read_own` | `payments` | `read_own` | Yes | No | Yes | Read payment status/receipt for own booking |
| `payments:collect_cash` | `payments` | `collect_cash` | No | Yes | Yes | Record `CASH` collection (`DRIVER` restricted to assigned trip via `assertDriverOwns`; immutable once recorded) |
| `payments:manage` | `payments` | `manage` | No | No | Yes | Reconcile transactions, view all ledgers, and issue refunds |
| `pricing:read` | `pricing` | `read` | Yes | No | Yes | View fare quotes and applicable pricing tiers |
| `pricing:manage` | `pricing` | `manage` | No | No | Yes | Create, edit, and deactivate `PricingRule` records |
| `notifications:read_own` | `notifications` | `read_own` | Yes | Yes | Yes | Read and mark own notifications as read |
| `notifications:manage` | `notifications` | `manage` | No | No | Yes | Manage system/operational notifications |
| `settings:read` | `settings` | `read` | No | No | Yes | Read full admin system configuration (`SystemSetting`) |
| `settings:manage` | `settings` | `manage` | No | No | Yes | Update company identity, currency, timezone, hold TTL, matching weights |
| `audit:read` | `audit` | `read` | No | No | Yes | Read immutable `AuditLog` stream |
| `reports:read` | `reports` | `read` | No | No | Yes | View operational and financial analytics reports |

> **Strict Driver Isolation Verification:** `DRIVER` never receives `settings:manage`, `settings:read`, `users:read`, `users:manage`, `roles:manage`, `routes:manage`, `pricing:manage`, `gps:manage`, `audit:read`, `drivers:manage`, `vehicles:manage`, `trips:manage`, `bookings:manage`, or `payments:manage`.

---

## 4. Endpoint Authorization Matrix (`/api/v1/*`)

### 4.1 Implemented in Phase 2 (Tasks 2.3–2.6)

| Method & Path | Auth / Public | `@Roles` | `@RequirePermissions` | Ownership / Extra Security Controls |
|---|---|---|---|---|
| `GET /api/v1/health` | `@Public()` | — | — | `@SkipThrottle()`, process liveness |
| `GET /api/v1/ready` | `@Public()` | — | — | `@SkipThrottle()`, Postgres/PostGIS/Redis/GPS config + `checks.gps` adapter health & circuit-state telemetry |
| `GET /api/v1/settings/public` | `@Public()` | — | — | Whitelisted non-secret company identity & policy defaults only |
| `GET /api/v1/routes` | `@Public()` | — | — | Active, non-archived fixed routes with ordered stops; excludes internal default driver/vehicle IDs |
| `GET /api/v1/routes/:id` | `@Public()` | — | — | Active, non-archived fixed route detail with ordered stops; UUID param validated |
| `GET /api/v1/trips` | `@Public()` | — | — | Bookable `FIXED_ROUTE` trips (`SCHEDULED`/`ACCEPTING_REQUESTS`/`DRIVER_ASSIGNED`/`READY`, future departure, active route, `availableSeats >= seats`); excludes driver/vehicle IDs and PII |
| `POST /api/v1/auth/register` | `@Public()` | — | — | Always forces `primaryRole = CUSTOMER` and `status = ACTIVE` |
| `POST /api/v1/auth/login` | `@Public()` | — | — | Egypt phone or email, blocks `SUSPENDED`/`ARCHIVED`, sets `sf_refresh_token` (`HttpOnly`) + `sf_csrf_token` |
| `POST /api/v1/auth/refresh` | `@Public()` | — | — | Cookie flow: requires `Origin` allowlist + timing-safe `x-csrf-token` == `sf_csrf_token`; detects refresh reuse and revokes entire `tokenFamilyId` |
| `POST /api/v1/auth/logout` | `@Public()` | — | — | Cookie flow: requires `Origin` allowlist + timing-safe `x-csrf-token` == `sf_csrf_token`; revokes active `UserSession` and clears cookies |
| `GET /api/v1/auth/me` | JWT Required | `CUSTOMER`, `DRIVER`, `ADMIN` | `profile:read` | Returns sanitized `AuthenticatedUser` + effective `permissions` |
| `GET /api/v1/admin/settings` | JWT Required | `ADMIN` | `settings:manage` | Full `CompanyBrandAndPolicySettings` |
| `PATCH /api/v1/admin/settings` | JWT Required | `ADMIN` | `settings:manage` | `systemSettingsPatchSchema`, logs `SYSTEM_SETTINGS_UPDATED` in `AuditLog` |
| `GET /api/v1/admin/users` | JWT Required | `ADMIN` | `users:read` | Paginated search/filter; never selects or returns `passwordHash` |
| `PATCH /api/v1/admin/users/:id/status` | JWT Required | `ADMIN` | `users:manage` | Blocks self-deactivation; revokes active `UserSession` rows on `SUSPENDED`/`ARCHIVED`; logs `USER_STATUS_UPDATED` |
| `GET /api/v1/admin/roles` | JWT Required | `ADMIN` | `roles:manage` | Lists system/custom roles with effective permission codes |
| `GET /api/v1/admin/permissions` | JWT Required | `ADMIN` | `roles:manage` | Lists canonical `Permission` catalog |
| `PUT /api/v1/admin/roles/:roleId/permissions` | JWT Required | `ADMIN` | `roles:manage` | Validates canonical permission codes; prevents removing `roles:manage` from `ADMIN`; logs `ROLE_PERMISSIONS_UPDATED` |
| `GET /api/v1/admin/audit-logs` | JWT Required | `ADMIN` | `audit:read` | Filterable by `action`, `entityType`, `actorUserId`, `entityId`; read-only immutable view |
| `GET /api/v1/admin/drivers` | JWT Required | `ADMIN` | `drivers:read` | Paginated driver search/filter without `passwordHash` |
| `POST /api/v1/admin/drivers` | JWT Required | `ADMIN` | `drivers:manage` | Atomic `User(DRIVER)` + `Driver` creation or non-`ADMIN` user promotion inside `$transaction`; validates Egyptian phone via `normalizeEgyptPhone` |
| `GET /api/v1/admin/drivers/:id` | JWT Required | `ADMIN` | `drivers:read` | UUID param validation; includes current vehicle assignment summary |
| `PATCH /api/v1/admin/drivers/:id` | JWT Required | `ADMIN` | `drivers:manage` | Soft archival (`ARCHIVED`) closes active `VehicleAssignment` and revokes `UserSession`s when user is archived/suspended |
| `GET /api/v1/driver/me` | JWT Required | `DRIVER` | `driver:self:read` | Self-scoped via `@CurrentUser()` (`OwnershipService.assertDriverOwns`) |
| `GET /api/v1/driver/me/vehicle` | JWT Required | `DRIVER` | `driver:self:vehicle:read` | Self-scoped via `@CurrentUser()`; ignores client ID params, returns `vehicle: null` when unassigned |
| `PATCH /api/v1/driver/me/vehicle/location` | JWT Required | `DRIVER` | `driver:self:vehicle:update` | Self-scoped via active `Trip` then standing `VehicleAssignment`; ignores forged client `vehicleId`; sets `MANUAL_DRIVER` position (`deviceId: null`) |
| `GET /api/v1/driver/trips` | JWT Required | `DRIVER` | `trips:read` | Self-scoped to `@CurrentUser().driverId` (`OwnershipService.assertDriverOwns(..., { allowAdmin: false })`); paginated & filterable |
| `GET /api/v1/driver/trips/:id` | JWT Required | `DRIVER` | `trips:read` | Enforced via `OwnershipService.assertDriverOwns(user, trip.driverId, { allowAdmin: false })`; denies unowned trips (`403`) |
| `POST /api/v1/driver/trips/:id/status` | JWT Required | `DRIVER` | `trips:execute` | Enforced via `assertDriverOwns(..., { allowAdmin: false })` + row lock; restricted strictly to `DRIVER_ASSIGNED -> READY`, `READY -> IN_PROGRESS`, `IN_PROGRESS -> COMPLETED`; strict schema blocks extra fields (`400`) |
| `GET /api/v1/admin/vehicles` | JWT Required | `ADMIN` | `vehicles:read` | Paginated fleet search/filter; excludes GPS vendor credentials |
| `POST /api/v1/admin/vehicles` | JWT Required | `ADMIN` | `vehicles:manage` | Strict separation from `User` (zero user accounts); validates `1 <= seatCapacity <= 100` |
| `GET /api/v1/admin/vehicles/:id` | JWT Required | `ADMIN` | `vehicles:read` | UUID param validation; includes current assignment summary |
| `PATCH /api/v1/admin/vehicles/:id` | JWT Required | `ADMIN` | `vehicles:manage` | Soft archival (`ARCHIVED`) sets `archivedAt` and closes active `VehicleAssignment` |
| `PATCH /api/v1/admin/vehicles/:id/manual-location` | JWT Required | `ADMIN` | `vehicles:manage` | Row-locked manual coordinate pinning (`MANUAL_ADMIN`), hub zone tag, `isManualDispatchEnabled` toggle, or `{ clearLocation: true }` reset with `AuditLog` + post-commit realtime emit |
| `POST /api/v1/admin/vehicles/:id/assign-driver` | JWT Required | `ADMIN` | `vehicles:manage` | Transactional driver swap; rejects `ARCHIVED` vehicle or `SUSPENDED`/`ARCHIVED`/inactive driver; idempotent on identical active pair; logs `VEHICLE_DRIVER_ASSIGNED` |
| `POST /api/v1/admin/vehicles/:id/unassign-driver` | JWT Required | `ADMIN` | `vehicles:manage` | Closes active `VehicleAssignment` (`isCurrent = false`, `unassignedAt`) and logs `VEHICLE_DRIVER_UNASSIGNED` |
| `GET /api/v1/admin/vehicles/:id/assignments` | JWT Required | `ADMIN` | `vehicles:read` | Paginated immutable `VehicleAssignment` history (current + historical swaps) |
| `GET /api/v1/admin/routes` | JWT Required | `ADMIN` | `routes:read` | Paginated fixed route list with ordered stops; deterministic ordering |
| `POST /api/v1/admin/routes` | JWT Required | `ADMIN` | `routes:manage` | Parameterized PostGIS point/line insertion (`Decimal(12,2)` prices, unique `code`, optional ordered stops, default vehicle/driver validation) |
| `GET /api/v1/admin/routes/:id` | JWT Required | `ADMIN` | `routes:read` | UUID param validation; includes ordered `RouteStop`s |
| `PATCH /api/v1/admin/routes/:id` | JWT Required | `ADMIN` | `routes:manage` | Row-locked partial update + PostGIS point update; template edits never mutate existing materialized `Trip`s |
| `PUT /api/v1/admin/routes/:id/stops` | JWT Required | `ADMIN` | `routes:manage` | Atomic stop replacement + `routeGeometry` recomputation; blocks (`409`) if any `Booking` references existing stops (`pickupStopId`/`dropoffStopId`) |
| `POST /api/v1/admin/routes/:id/archive` | JWT Required | `ADMIN` | `routes:manage` | Soft-archives route (`archivedAt`, `isActive = false`) without deleting historical trips/bookings |
| `POST /api/v1/admin/routes/:id/generate-trips` | JWT Required | `ADMIN` | `trips:manage` | Idempotent Cairo-local (`Africa/Cairo` DST-safe) trip materializer; skips past/existing departures; rejects inactive/archived routes (`409`) |
| `GET /api/v1/admin/trips` | JWT Required | `ADMIN` | `trips:read` | Paginated trips filterable by `status`, `tripKind`, `routeId`, `driverId`, `vehicleId`, `from`/`to` |
| `GET /api/v1/admin/trips/:id` | JWT Required | `ADMIN` | `trips:read` | UUID param validation; includes route, vehicle, and sanitized driver summary |
| `PATCH /api/v1/admin/trips/:id` | JWT Required | `ADMIN` | `trips:manage` | Row-locked assignment & pricing/capacity adjustment (only in `SCHEDULED`/`ACCEPTING_REQUESTS`, capacity >= `bookedSeatsCount`) |
| `POST /api/v1/admin/trips/:id/status` | JWT Required | `ADMIN` | `trips:manage` | Row-locked state-machine transition via `assertTripTransition`; `CANCELLED` requires `reason`; `DRIVER_ASSIGNED`/`READY`/`IN_PROGRESS` require driver+vehicle |

### 4.2 Implemented in Phase 3 (Tasks 3.1, 3.3 & 3.4 — GPS Telemetry, Realtime Gateway & Matching Engine)

| Method & Path | Auth / Public | `@Roles` | `@RequirePermissions` | Ownership / Extra Security Controls |
|---|---|---|---|---|
| `GET /api/v1/admin/gps/health` | JWT Required | `ADMIN` | `gps:read` | Sanitized GPS provider health, circuit state, open/recent `GpsProviderOutage` log, and device freshness counts (zero `ITRACK_*` secret exposure) |
| `GET /api/v1/admin/gps/devices` | JWT Required | `ADMIN` | `gps:read` | Paginated `GPSDevice` listing (`providerKey`, `isActive`, `freshness`, `linked`, `search`), metadata redacted |
| `POST /api/v1/admin/gps/devices` | JWT Required | `ADMIN` | `gps:manage` | Transactional `GPSDevice` registration + optional `Vehicle` link; rejects `ARCHIVED` vehicle (`409`) and duplicate IMEI/unit/vehicle links (`409`); logs `GPS_DEVICE_CREATED` |
| `PATCH /api/v1/admin/gps/devices/:id` | JWT Required | `ADMIN` | `gps:manage` | Row-locked update (`label`, `imei`, `isActive`, `vehicleId` bind/unbind); rejects `ARCHIVED` vehicle (`409`) and empty/reason-only payloads (`400`); logs `GPS_DEVICE_UPDATED` |
| `GET /api/v1/admin/gps/positions/live` | JWT Required | `ADMIN` | `gps:read` | Active non-archived vehicles with latest position, real-time `LocationFreshness` classification (`LIVE`/`STALE`/`OFFLINE`/`UNKNOWN`), speed, heading, and `lastGpsRecordedAt` |
| `GET /api/v1/admin/gps/vehicles/:vehicleId/history` | JWT Required | `ADMIN` | `gps:read` | Paginated `GPSPosition` history (`from`, `to`, `page`, `limit <= 100`, `includeSpikes`) with UUID & date-range validation |
| `POST /api/v1/admin/gps/poll-now` | JWT Required | `ADMIN` | `gps:manage` | Executes one `GpsProviderAdapter` poll + `GpsIngestionService` + staleness sweep; blocks `GPS_PROVIDER=mock` in production without override (`403`); records/resolves `GpsProviderOutage` and logs `GPS_POLL_EXECUTED`/`GPS_POLL_FAILED` |
| `GET /api/v1/realtime/snapshot` | JWT Required | `CUSTOMER`, `DRIVER`, `ADMIN` | `profile:read` | Role-scoped reconnect state snapshot (`ADMIN`: active fleet + freshness + open outages; `DRIVER`: active `VehicleAssignment` + assigned trips; `CUSTOMER`: own `PENDING`/`CONFIRMED` bookings + sanitized trip markers without `vehicleId`/`driverId`/`phone`/audit fields) |
| `POST /api/v1/matching/search` | `@Public()` + `@OptionalAuth()` | — | — | Role-aware projection: unauthenticated callers, `CUSTOMER`, `DRIVER`, or `ADMIN` without `gps:read` omit `driverId`, driver PII (`fullName`, `phone`, `status`), `plateNumber`, `fleetCode`, and `lastPosition`; authenticated `ADMIN` with `gps:read` receives full admin diagnostics. Enforces Null Island `(0,0)` & WGS84 bounds + `evaluateCandidateHardExclusions`. |
| `GET /api/v1/admin/matching/weights` | JWT Required | `ADMIN` | `settings:read` | Returns persisted `SystemSetting` (`'matching.weights'`) or `DEFAULT_MATCHING_WEIGHTS` |
| `PUT /api/v1/admin/matching/weights` | JWT Required | `ADMIN` | `settings:manage` | Validates non-negative weights summing to `1.0 +/- 0.001` and `stalePenalty` in `[0,1]`; persists `'matching.weights'` and logs `MATCHING_WEIGHTS_UPDATED` in `AuditLog` inside `$transaction` |

#### Socket.IO Gateway Authorization (`/socket.io`, `RealtimeGateway`)

- **Handshake Authentication (`handleConnection`):** Verifies `HS256` access JWT from `handshake.auth.token` or `Authorization: Bearer <token>`, requires `User.status === 'ACTIVE'` (`archivedAt === null`), resolves effective permissions via `RbacService.getUserAuthorization`, and checks linked `Driver.status` (`SUSPENDED`/`ARCHIVED` driver profiles disconnect immediately and never join `driver:*` operational rooms). Unauthenticated, invalid, or suspended clients disconnect cleanly (`client.disconnect(true)`) without joining any room. Client-supplied `userId`, `role`, or `driverId` values are ignored.
- **Auto-Joined Verified Rooms:** `user:<userId>` (authenticated `user.id`), `admin:fleet` (`ADMIN` with `gps:read` or `bookings:manage`), `driver:<driverId>` (`DRIVER` with active non-suspended/non-archived `driverId`), `customer:<userId>` (`CUSTOMER`).
- **Explicit Dynamic Room Subscriptions (`AUTH_FORBIDDEN` Audited):**
  - `subscribe:trip` (`trip:<tripId>`): UUID validated; `ADMIN` allowed; `DRIVER` allowed only if `trip.driverId === user.driverId`; `CUSTOMER` allowed only if holding an active `PENDING`/`CONFIRMED` booking on `tripId`. Unauthorized requests return `{ ok: false, errorCode: 'AUTH_FORBIDDEN' }` and record `AUTH_FORBIDDEN` in `AuditLog`.
  - `subscribe:booking` (`booking:<bookingId>`): UUID validated; `ADMIN` allowed; `CUSTOMER` allowed only if `booking.customerId === user.id`; `DRIVER` allowed only if assigned to `booking.tripId`. Unauthorized requests return `{ ok: false, errorCode: 'AUTH_FORBIDDEN' }` and record `AUTH_FORBIDDEN` in `AuditLog`.
  - `sync:snapshot`: Emits role-scoped `realtime:snapshot` and returns `{ ok: true, data }` matching `GET /api/v1/realtime/snapshot`.

### 4.3 Implemented in Phase 4 (Task 4.1 — Bookings & Pricing Engine)

| Method & Path | Auth / Public | `@Roles` | `@RequirePermissions` | Ownership / Extra Security Controls |
|---|---|---|---|---|
| `POST /api/v1/bookings/quote` | `@Public()` + `@OptionalAuth()` | — | — | Server-authoritative quote preview (`Trip.seatPrice`/`fullVehiclePrice` or `PricingRule` in integer piasters); validates fixed route stop ordering & excludes driver PII |
| `POST /api/v1/bookings` | JWT Required | `CUSTOMER`, `ADMIN` | `bookings:create` | Requires `Idempotency-Key` (`1..128` chars, SHA-256 payload check), `.strict()` Zod schema rejecting client `unitPrice`/`totalAmount`/`status`/`paymentStatus`, `SELECT ... FOR UPDATE` on `trips`, strict `SEAT` vs `FULL_VEHICLE` mutual exclusion, fixed `CASH` auto-`CONFIRMED` vs `ONLINE` `PENDING` hold |
| `GET /api/v1/bookings/me` | JWT Required | `CUSTOMER`, `ADMIN` | `bookings:read_own` | Paginated own bookings (`customerId = user.id`), optional `status`/`bookingType` filters, omits driver PII |
| `GET /api/v1/bookings/:id` | JWT Required | `CUSTOMER`, `ADMIN` | `bookings:read_own` | Enforced via `OwnershipService.assertCustomerOwns(user, booking.customerId)`; includes `statusHistory`, stop details, seat/vehicle locks, cancellation policy quote, omits driver PII |
| `POST /api/v1/bookings/:id/cancel` | JWT Required | `CUSTOMER`, `ADMIN` | `bookings:read_own` | Enforced via `OwnershipService.assertCustomerOwns` + `bookings`/`trips` row locks + `assertBookingTransition(..., 'CANCELLED')` + `booking.cancellation_policy` tiers + seat/vehicle release + post-commit `publishBookingUpdated` |
| `GET /api/v1/driver/trips/:tripId/bookings` (and `/passengers`) | JWT Required | `DRIVER` | `bookings:read_assigned` | Enforced via `OwnershipService.assertDriverOwns(user, trip.driverId, { allowAdmin: false })`; returns passenger manifest (`fullName`, `phone`, stops, payment status) without `passwordHash`/`email`/internal admin fields |
| `GET /api/v1/admin/bookings` | JWT Required | `ADMIN` | `bookings:manage` | Paginated & filterable (`status`, `paymentStatus`, `bookingType`, `tripId`, `customerId`, `search`, `from`/`to`) without `passwordHash` |
| `GET /api/v1/admin/bookings/:id` | JWT Required | `ADMIN` | `bookings:manage` | Full operational booking detail (`customer`, `trip`, `statusHistory`, allocations, cancellation quote) |
| `POST /api/v1/admin/bookings/:id/cancel` | JWT Required | `ADMIN` | `bookings:manage` | Row-locked admin cancellation with mandatory `reason`, optional `waivePenalty`, full release & `AuditLog` |
| `GET /api/v1/admin/pricing-rules` | JWT Required | `ADMIN` | `pricing:read` | Paginated `PricingRule` list filterable by `tripKind`, `isActive`, `routeId`, `vehicleType` |
| `GET /api/v1/admin/pricing-rules/:id` | JWT Required | `ADMIN` | `pricing:read` | Single `PricingRule` detail by UUID |
| `POST /api/v1/admin/pricing-rules` | JWT Required | `ADMIN` | `pricing:manage` | Creates `PricingRule` (`Decimal(12,2)` fares, positive multipliers) + logs `PRICING_RULE_CREATED` |
| `PATCH /api/v1/admin/pricing-rules/:id` | JWT Required | `ADMIN` | `pricing:manage` | Updates `PricingRule` inside `$transaction` + logs `PRICING_RULE_UPDATED` |

### 4.4 Implemented in Phase 4 (Task 4.2 — Flexible Trip Requests & Atomic Dispatch)

| Method & Path | Auth / Public | `@Roles` | `@RequirePermissions` | Ownership / Extra Security Controls |
|---|---|---|---|---|
| `POST /api/v1/trip-requests` | JWT Required | `CUSTOMER`, `ADMIN` | `trip_requests:create` | Validates `createTripRequestSchema` (Null Island `(0,0)` & `SEAT`/`FULL_VEHICLE` checks), rejects past pickup time (`< now - 60s`), server-computes distance/ETA via `GoogleMapsService` and `quotedPrice` via `PricingService.quoteFlexibleTrip` (`Decimal(12,2)`), inserts PostGIS `pickup_point`/`destination_point`, omits `acceptedByDriverId` in customer payload, logs `TRIP_REQUEST_CREATED`, emits post-commit `trip_request.updated` |
| `GET /api/v1/trip-requests/me` | JWT Required | `CUSTOMER`, `ADMIN` | `trip_requests:read_own` | Paginated own requests (`customerId = user.id`), optional `status`/`bookingType` filters, omits `acceptedByDriverId` & driver PII |
| `GET /api/v1/trip-requests/:id` | JWT Required | `CUSTOMER`, `ADMIN` | `trip_requests:read_own` | Enforced via `OwnershipService.assertCustomerOwns(user, req.customerId)`; omits `acceptedByDriverId` & driver PII |
| `POST /api/v1/trip-requests/:id/cancel` | JWT Required | `CUSTOMER`, `ADMIN` | `trip_requests:create` | Enforced via `OwnershipService.assertCustomerOwns` + `trip_requests` row lock + `assertTripRequestTransition(..., 'CANCELLED')` (`OPEN -> CANCELLED` only, rejects expired/claimed with `409`), logs `TRIP_REQUEST_CANCELLED`, emits post-commit `trip_request.updated` |
| `GET /api/v1/driver/trip-requests/open` | JWT Required | `DRIVER` | `trip_requests:read_open` | Live `Driver` + `User` status check (`403 DRIVER_ACCOUNT_NOT_ACTIVE` when `SUSPENDED`/`ARCHIVED`/inactive user); returns `eligible: false` empty list for `OFF_DUTY`, `!isAvailableForFlexible`, or missing/inactive vehicle; filters `OPEN` unexpired requests matching active vehicle capacity without customer phone/email PII |
| `POST /api/v1/driver/trip-requests/:id/accept` | JWT Required | `DRIVER` | `trip_requests:accept` | Live `Driver` check (`403 DRIVER_ACCOUNT_NOT_ACTIVE` when `SUSPENDED`/`ARCHIVED`), deterministic lock order `vehicles -> drivers -> trip_requests`, validates `ACTIVE` driver/vehicle + `isAvailableForFlexible` + capacity + zero overlapping `BookingVehicle`/active `Trip` in `[pickup - 30m, pickup + 2h]`, creates `Trip` (`FLEXIBLE_TRIP`, `DRIVER_ASSIGNED`) + conditional atomic `trip_requests` claim (`WHERE status = 'OPEN' AND version = ... AND expires_at > NOW()`) + `Booking` + `BookingStatusHistory` + `BookingSeat`s/`BookingVehicle` + `AuditLog` (`TRIP_REQUEST_ACCEPTED`), emits post-commit events |
| `POST /api/v1/driver/trip-requests/:id/reject` | JWT Required | `DRIVER` | `trip_requests:accept` | Live `Driver` check (`403 DRIVER_ACCOUNT_NOT_ACTIVE` when `SUSPENDED`/`ARCHIVED`); records `TRIP_REQUEST_DRIVER_DECLINED` in `AuditLog` without closing `OPEN` request for other drivers |
| `GET /api/v1/admin/trip-requests` | JWT Required | `ADMIN` | `trip_requests:manage` | Paginated & filterable (`status`, `bookingType`, `customerId`, `acceptedByDriverId`, `search`, `from`/`to`) operational dispatch view |
| `GET /api/v1/admin/trip-requests/:id` | JWT Required | `ADMIN` | `trip_requests:manage` | Single flexible trip request detail with customer, driver, trip, and booking summaries |
| `POST /api/v1/admin/trip-requests/:id/assign` | JWT Required | `ADMIN` | `trip_requests:manage` | Admin supplies `{ driverId, vehicleId }`, locks `vehicles -> drivers -> trip_requests`, validates active driver (`isAvailableForFlexible = true`), active vehicle, capacity & schedule window, executes atomic claim + `Trip` + `Booking` creation, logs `TRIP_REQUEST_ADMIN_ASSIGNED`, emits post-commit events |
| `POST /api/v1/admin/trip-requests/:id/reject` | JWT Required | `ADMIN` | `trip_requests:manage` | Requires non-empty `reason`, row-locked `OPEN -> REJECTED` transition (`409` on expired/non-`OPEN`), logs `TRIP_REQUEST_REJECTED`, emits post-commit `trip_request.updated` |

### 4.5 Implemented in Phase 4 (Task 4.3 — Payments Engine & Notifications)

| Method & Path | Auth / Public | `@Roles` | `@RequirePermissions` | Ownership / Extra Security Controls |
|---|---|---|---|---|
| `POST /api/v1/bookings/:bookingId/payments` | JWT Required | `CUSTOMER`, `ADMIN` | `payments:initiate` | Enforced via `OwnershipService.assertCustomerOwns`; requires `Idempotency-Key` header; `.strict()` Zod rejects client `amount`/`currency`; server computes `EGP` total & `SFP-<bookingCode>-<seq>` `merchantOrderId`; defaults online to `503 PAYMENT_PROVIDER_UNCONFIGURED` when `ONLINE_PAYMENT_PROVIDER=none`, while `CASH` creates `UNPAID` `CASH_COLLECTION_PENDING` intent |
| `GET /api/v1/bookings/:bookingId/payment-status` | JWT Required | `CUSTOMER`, `ADMIN` | `payments:read_own` | Enforced via `OwnershipService.assertCustomerOwns`; returns authoritative PostgreSQL payment status (optional `?refresh=true` server-to-server `fetchPaymentStatus` reconciliation with `EGP` + piaster validation); ignores all URL confirmation query parameters |
| `POST /api/v1/payments/:id/confirm` | JWT Required | `CUSTOMER`, `ADMIN` | `payments:initiate` | Enforced via `OwnershipService.assertCustomerOwns`; executes `DIRECT_WALLET_CONFIRM` (`confirmIntent`) with `EGP` + piaster validation, `bookings -> payments` lock order, `assertPaymentTransition`, and post-commit realtime + notification |
| `POST /api/v1/webhooks/payments/:providerKey` | `@Public()` | — | — | Requires non-empty raw `Buffer` (`req.rawBody` from `rawBody: true`, `400` if absent); looks up `providerKey` in `OnlinePaymentProviderRegistry` (`404` if unknown); constant-time `HMAC-SHA256` (`crypto.timingSafeEqual`) + timestamp skew (`401` + `PAYMENT_WEBHOOK_INVALID`); verifies `currency === 'EGP'` & exact integer piasters (`409` + `PAYMENT_AMOUNT_MISMATCH`); idempotent replay suppression on `(providerKey, deliveryId)` & `(providerKey, providerTransactionId)` (`200 { status: 'duplicate_ignored' }`) |
| `POST /api/v1/driver/payments/:bookingId/collect-cash` | JWT Required | `DRIVER` | `payments:collect_cash` | Live active `Driver` + `User` status check (`403 DRIVER_ACCOUNT_NOT_ACTIVE`), `OwnershipService.assertDriverOwns(user, trip.driverId, { allowAdmin: false })`, strict `trips -> bookings -> payments` lock order, exact integer-piaster equality check, atomic `PAID` + awaiting booking `CONFIRMED` + `PAYMENT_CASH_COLLECTED` audit |
| `POST /api/v1/admin/payments/:bookingId/collect-cash` | JWT Required | `ADMIN` | `payments:manage` | Strict `trips -> bookings -> payments` lock order, exact integer-piaster equality check, atomic `PAID` + awaiting booking `CONFIRMED` + `PAYMENT_CASH_COLLECTED` audit |
| `GET /api/v1/admin/payments` | JWT Required | `ADMIN` | `payments:manage` | Paginated & filterable (`status`, `method`, `providerKey`, `bookingId`, `search`, `from`/`to`) without credential leakage |
| `GET /api/v1/admin/payments/:id` | JWT Required | `ADMIN` | `payments:manage` | Full payment detail with `booking`, `collectedByUser`, ordered `transactions`, and `refunds` |
| `POST /api/v1/admin/payments/:paymentId/refund` | JWT Required | `ADMIN` | `payments:manage` | Row-locked `bookings -> payments`, validates `0 < amount <= (amount - refundedAmount)` in integer piasters, invokes `provider.refundPayment` (or offline cash refund), creates `Refund` + `PaymentTransaction`, transitions `PARTIALLY_REFUNDED` \| `REFUNDED`, updates `Booking.paymentStatus` + `PAYMENT_REFUNDED` audit |
| `GET /api/v1/notifications/me` | JWT Required | `CUSTOMER`, `DRIVER`, `ADMIN` | `notifications:read_own` | Strictly scoped to `@CurrentUser().id` (`unreadOnly`, `channel`, `type`, `page`, `limit`), includes `unreadCount` |
| `PATCH /api/v1/notifications/:id/read` | JWT Required | `CUSTOMER`, `DRIVER`, `ADMIN` | `notifications:read_own` | Strictly enforced via `OwnershipService.assertCustomerOwns(user, notification.userId, { allowAdmin: false })` |
| `POST /api/v1/notifications/read-all` | JWT Required | `CUSTOMER`, `DRIVER`, `ADMIN` | `notifications:read_own` | Marks all unread notifications belonging strictly to `@CurrentUser().id` as read |
| `GET /api/v1/admin/notifications` | JWT Required | `ADMIN` | `notifications:manage` | Paginated operational notification inspection across users/channels/delivery statuses (omits `passwordHash`) |
| `POST /api/v1/admin/notifications/:id/retry` | JWT Required | `ADMIN` | `notifications:manage` | Re-attempts delivery via `NotificationDispatcherService` with sanitized error & `retryCount` tracking |

### 4.6 Planned Phase 3–4 Domain Endpoints (Locked Authorization Contract)

| Domain Module | Planned Endpoints | Required Roles | Required Permissions | Ownership Enforcement |
|---|---|---|---|---|
| **GPS Telemetry (Webhooks)** | `/api/v1/webhooks/gps/:provider` | HMAC/token-verified provider | — | Provider webhooks verify shared secret/signature before ingestion (gated on `docs/ITRACK_INTEGRATION_CONTRACT.md` §5) |
| **Fixed Routes & Trips (Worker & Extensions)** | Phase 3 rolling trip-generator worker job (`TripGeneratorService`) | Background Worker (internal) | — | Reuses `TripGeneratorService.generateTripsForRoute` idempotently (`@@unique([routeId, scheduledDepartureAt])`) |

---

## 5. Ownership Enforcement & Security Audit Events

`OwnershipService` (`apps/api/src/modules/rbac/ownership.service.ts`) exposes:
- `assertCustomerOwns(user, ownerUserId, options?)`: allows `ADMIN` (unless `allowAdmin: false`) or exact `user.id === ownerUserId`.
- `assertDriverOwns(user, driverId, options?)`: allows `ADMIN` (unless `allowAdmin: false`) or `user.primaryRole === 'DRIVER' && user.driverId === driverId`.

Every authorization failure in `RolesGuard`, `PermissionsGuard`, or `OwnershipService` throws `403 ForbiddenException` and records an `AUTH_FORBIDDEN` entry in `AuditLog` with sanitized context (`actorUserId`, `actorRole`, `ipAddress`, `userAgent`, `traceId`).

### Security Audit Actions Recorded Across Auth & RBAC
- `AUTH_REGISTERED`
- `AUTH_LOGIN_SUCCEEDED`
- `AUTH_LOGIN_BLOCKED_INACTIVE`
- `AUTH_SESSION_ROTATED`
- `AUTH_REFRESH_REUSE_DETECTED`
- `AUTH_LOGOUT`
- `AUTH_FORBIDDEN`
- `USER_STATUS_UPDATED`
- `ROLE_PERMISSIONS_UPDATED`
- `SYSTEM_SETTINGS_UPDATED`
- `DRIVER_CREATED`
- `DRIVER_UPDATED`
- `DRIVER_ARCHIVED`
- `VEHICLE_CREATED`
- `VEHICLE_UPDATED`
- `VEHICLE_ARCHIVED`
- `VEHICLE_DRIVER_ASSIGNED`
- `VEHICLE_DRIVER_UNASSIGNED`
- `ROUTE_CREATED`
- `ROUTE_UPDATED`
- `ROUTE_STOPS_REPLACED`
- `ROUTE_ARCHIVED`
- `TRIPS_GENERATED`
- `TRIP_UPDATED`
- `TRIP_STATUS_UPDATED`
- `TRIP_CANCELLED`
- `GPS_DEVICE_CREATED`
- `GPS_DEVICE_UPDATED`
- `GPS_POLL_EXECUTED`
- `GPS_POLL_FAILED`
- `MATCHING_WEIGHTS_UPDATED`
- `BOOKING_CREATED`
- `BOOKING_CANCELLED`
- `PRICING_RULE_CREATED`
- `PRICING_RULE_UPDATED`
- `TRIP_REQUEST_CREATED`
- `TRIP_REQUEST_CANCELLED`
- `TRIP_REQUEST_ACCEPTED`
- `TRIP_REQUEST_DRIVER_DECLINED`
- `TRIP_REQUEST_ADMIN_ASSIGNED`
- `TRIP_REQUEST_REJECTED`
- `PAYMENT_INITIATED`
- `PAYMENT_SUCCEEDED`
- `PAYMENT_FAILED`
- `PAYMENT_CASH_COLLECTED`
- `PAYMENT_REFUNDED`
- `PAYMENT_WEBHOOK_INVALID`
- `PAYMENT_WEBHOOK_ORDER_NOT_FOUND`
- `PAYMENT_AMOUNT_MISMATCH`
- `LATE_PAYMENT_NEEDS_RECONCILIATION`

---

## 6. Cookie, CSRF & Refresh Rotation Contract

- **Password Storage:** `node:crypto` `scrypt` (`N=16384`, `r=8`, `p=1`, `keylen=64`, 16-byte random salt) formatted as `scrypt$v=1$N=16384$r=8$p=1$<saltB64>$<hashB64>`, verified with `crypto.timingSafeEqual`.
- **Access Token:** Short-lived `HS256` JWT (`JWT_ACCESS_TTL` default `15m`) sent in `Authorization: Bearer <token>`, carrying `{ sub: userId, role: primaryRole, type: 'access' }`.
- **Refresh Token Cookie (`sf_refresh_token`):** 48-byte random opaque token stored as SHA-256 hash in `user_sessions.refresh_token_hash`, grouped by `token_family_id`. Cookie flags: `HttpOnly`, `SameSite=Lax`, `Secure` (`COOKIE_SECURE`, `true` in production), `Path=/api/v1/auth`.
- **CSRF Cookie (`sf_csrf_token`):** Readable double-submit token (`HttpOnly: false`, `SameSite=Lax`, `Secure` via `COOKIE_SECURE`, `Path=/`). All cookie-authenticated mutations (`/auth/refresh`, `/auth/logout`) require matching `x-csrf-token` header (timing-safe SHA-256 digest comparison) AND reject any `Origin` header not listed in `CORS_ORIGINS`.
- **Reuse Detection:** Presenting an already-revoked refresh token immediately revokes every active session sharing that `token_family_id`, clears auth cookies, logs `AUTH_REFRESH_REUSE_DETECTED`, and returns `401 Unauthorized`.
