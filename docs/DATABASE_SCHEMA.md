# Database Schema — Smart Transportation & Fleet Booking Platform

**Engine:** PostgreSQL 16 + PostGIS 3.4 (`prisma/schema.prisma`, initial migration `0001_init_postgis`)  
**Scope:** Complete relational, spatial, concurrency, and immutability specification for all **28 domain tables** and **17 PostgreSQL enum types**.

---

## 1. Foundational Conventions & Extensions

- **PostgreSQL Extensions:**
  - `postgis` — WGS84 geographic coordinates (`geography(Point, 4326)`, `geography(LineString, 4326)`), `ST_DWithin`, `ST_Distance`, `ST_LineLocatePoint`, and `GIST` spatial indexing.
  - `pgcrypto` — `gen_random_uuid()` default UUIDv4 primary keys across all 28 tables.
  - `"uuid-ossp"` — provisioned for extension parity (`infra/docker/init-postgis.sql`).
  - `btree_gist` — enables scalar `UUID` equality (`=`) inside `GIST` exclusion constraints alongside `tstzrange` (`&&`).
- **Primary Keys:** Every table uses a `UUID` primary key (`@id @default(dbgenerated("gen_random_uuid()")) @db.Uuid`).
- **Naming Convention:** Lowercase `snake_case` for all PostgreSQL enum types, tables (`@@map`), columns (`@map`), indexes, and constraints.
- **Financial Precision:** Every monetary column (`seat_price`, `full_vehicle_price`, `unit_price`, `total_amount`, `amount`, `refunded_amount`, `quoted_price`, `base_fare`, `per_km_rate`, `minimum_fare`) uses `DECIMAL(12, 2)` — never floating-point types. Rate multipliers use `DECIMAL(6, 4)` and `DECIMAL(5, 2)`. Default currency is `EGP` (`CHAR(3)`), configurable via `system_settings`.
- **UTC Timestamps:** Every timestamp column uses `TIMESTAMPTZ(6)` stored in UTC and formatted in the company timezone (`Africa/Cairo` default) at the presentation layer.

---

## 2. Domain Enums (17 Types — 1:1 Parity with `@smart-fleet/shared`)

The core operational state machines remain strictly decoupled and never share or conflate states:

| Enum (`schema.prisma` / PG Type) | Values | Source / Purpose |
|---|---|---|
| `UserRole` (`user_role`) | `CUSTOMER`, `DRIVER`, `ADMIN` | Primary account & audit actor role |
| `UserAccountStatus` (`user_account_status`) | `ACTIVE`, `SUSPENDED`, `ARCHIVED` | Soft account lifecycle |
| `DriverStatus` (`driver_status`) | `ACTIVE`, `OFF_DUTY`, `SUSPENDED`, `ARCHIVED` | Driver operational availability |
| `VehicleStatus` (`vehicle_status`) | `ACTIVE`, `MAINTENANCE`, `ARCHIVED` | Physical vehicle lifecycle |
| `BookingType` (`booking_type`) | `SEAT`, `FULL_VEHICLE` | Seat-level vs exclusive vehicle reservation |
| `TripKind` (`trip_kind`) | `FIXED_ROUTE`, `FLEXIBLE_TRIP` | Scheduled corridor vs demand-dispatched trip |
| `BookingStatus` (`booking_status`) | `PENDING`, `AWAITING_APPROVAL`, `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `EXPIRED`, `REJECTED` | Booking lifecycle state machine |
| `PaymentMethod` (`payment_method`) | `CASH`, `ONLINE` | Payment channel |
| `PaymentStatus` (`payment_status`) | `UNPAID`, `PENDING`, `PAID`, `FAILED`, `PARTIALLY_REFUNDED`, `REFUNDED` | Settlement state machine (gateway cancellations map to `FAILED`) |
| `TripStatus` (`trip_status`) | `SCHEDULED`, `ACCEPTING_REQUESTS`, `DRIVER_ASSIGNED`, `READY`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED` | Physical trip execution lifecycle |
| `TripRequestStatus` (`trip_request_status`) | `OPEN`, `ACCEPTED`, `REJECTED`, `EXPIRED`, `CANCELLED` | Flexible trip dispatch request state |
| `LocationFreshness` (`location_freshness`) | `LIVE`, `STALE`, `OFFLINE`, `UNKNOWN` | Telemetry honesty classification |
| `GpsSource` (`gps_source`) | `ITRACK_WEBHOOK`, `ITRACK_POLL`, `MOCK_DEV` | GPS ingestion provenance |
| `NotificationType` (`notification_type`) | `BOOKING_REQUESTED`, `BOOKING_CONFIRMED`, `BOOKING_REJECTED`, `DRIVER_ACCEPTED`, `TRIP_RESCHEDULED`, `TRIP_STARTED`, `TRIP_APPROACHING`, `BOOKING_CANCELLED`, `PAYMENT_SUCCEEDED`, `PAYMENT_FAILED`, `PAYMENT_EXPIRED` | Canonical 11 platform lifecycle events |
| `NotificationChannel` (`notification_channel`) | `IN_APP`, `EMAIL`, `WHATSAPP`, `PUSH` | Dispatch delivery channel |
| `NotificationDeliveryStatus` (`notification_delivery_status`) | `PENDING`, `SENT`, `FAILED` | Outbound delivery state |
| `RefundStatus` (`refund_status`) | `PENDING`, `PROCESSING`, `SUCCEEDED`, `FAILED` | Refund execution lifecycle |

---

## 3. Domain Tables (28 Entities)

### 3.1 Auth & RBAC (`users`, `user_sessions`, `roles`, `permissions`, `role_permissions`, `user_roles`)

- `users`: Auth identity (`email` nullable unique, `phone` required unique E.164 `+20`, `password_hash` Argon2id, `primary_role`, `status`, `preferred_locale`, `archived_at`). Strictly separated from `drivers`.
- `user_sessions`: Refresh token rotation ledger (`refresh_token_hash` unique, `token_family_id`, `expires_at`, `revoked_at`, `replaced_by_session_id`) enabling reuse detection and family revocation.
- `roles`: Named RBAC roles (`key` unique, `base_role`, `name_ar`, `name_en`, `is_system`).
- `permissions`: Granular capability registry (`code` unique, `resource`, `action`).
- `role_permissions`: Role-to-permission join (`role_id`, `permission_id` unique pair).
- `user_roles` (`UserRoleAssignment`): User-to-role grants with `assigned_by_user_id` and `assigned_at` audit metadata (`(user_id, role_id)` unique).

### 3.2 Fleet & GPS Telemetry (`drivers`, `vehicles`, `vehicle_assignments`, `gps_devices`, `gps_positions`, `gps_provider_outages`)

- `drivers`: Operational driver profile (`user_id` unique 1:1 with `users`, `license_number` unique, `license_expiry_at`, `national_id_last4`, `status`, `is_available_for_flexible`, `archived_at`). Does not embed mutable `vehicle_id`.
- `vehicles`: Physical fleet unit (`plate_number` unique, `fleet_code` unique, `vehicle_type`, `seat_capacity > 0`, `status`) plus latest telemetry snapshot (`last_latitude`, `last_longitude`, `last_point` `geography(Point, 4326)`, `last_speed_kmh`, `last_heading_deg`, `last_gps_recorded_at`, `last_gps_received_at`, `location_freshness`).
- `vehicle_assignments`: Historical driver-to-vehicle assignments (`vehicle_id`, `driver_id`, `assigned_by_user_id`, `assigned_at`, `unassigned_at`, `is_current`). Enforces at most one active assignment per vehicle and per driver via partial unique indexes while retaining full swap history.
- `gps_devices`: Vendor tracking units (`(provider_key, external_device_id)` unique, `imei` unique, `vehicle_id` unique optional 1:1, `is_active`, `last_seen_at`, `last_freshness`).
- `gps_positions`: Time-series GPS ingestion log (`vehicle_id`, `device_id`, `latitude`, `longitude`, `point` `geography(Point, 4326)`, `speed_kmh`, `heading_deg`, `source`, `freshness_at_ingest`, `is_spike_flagged`, `raw_payload_hash`, `recorded_at`, `received_at`). Rejects out-of-bounds and `(0, 0)` Null Island coordinates via `CHECK` constraints.
- `gps_provider_outages`: Operational outage & circuit-breaker log (`provider_key`, `error_code`, `circuit_state`, `consecutive_failures`, sanitized `message`, `started_at`, `resolved_at`).

### 3.3 Fixed Routes, Trips & Flexible Requests (`routes`, `route_stops`, `trips`, `trip_requests`)

- `routes`: Reusable fixed-corridor template (`code` unique, `origin_point`, `destination_point`, `route_geometry` `geography(LineString, 4326)`, `encoded_polyline`, `seat_price`, `full_vehicle_price`, `default_seat_capacity > 0`, `schedule_days`, `departure_times`, optional `default_vehicle_id` / `default_driver_id`). Template edits never mutate already materialized trips.
- `route_stops`: Ordered stops along a `route` (`(route_id, stop_order)` unique, `stop_order > 0`, `point` `geography(Point, 4326)`, `estimated_offset_minutes`, `pickup_allowed`, `dropoff_allowed`).
- `trips`: Concrete fixed or flexible trip execution (`trip_kind`, `status`, `route_id`, `vehicle_id`, `driver_id`, `origin_point`, `destination_point`, `scheduled_departure_at`, `total_seat_capacity > 0`, `booked_seats_count`, `seat_price`, `full_vehicle_price`, `allow_seat_booking`, `allow_full_vehicle_booking`). Idempotent fixed-route materialization is enforced by `@@unique([route_id, scheduled_departure_at])`.
- `trip_requests`: Customer demand for flexible trips (`customer_id`, `booking_type`, `seat_count > 0`, `status`, `pickup_point`, `destination_point`, `requested_pickup_at`, `quoted_price >= 0`, `expires_at`, `accepted_by_driver_id`, `reviewed_by_user_id`, `trip_id` unique, `version`).

### 3.4 Bookings, Concurrency Locks & Pricing (`bookings`, `booking_status_history`, `booking_seats`, `booking_vehicles`, `pricing_rules`)

- `bookings`: Customer reservation (`booking_code` unique, `customer_id`, `trip_id`, `trip_request_id` unique optional, `booking_type`, `status`, `payment_method`, `payment_status`, `seat_count > 0`, `unit_price`, `total_amount`, `currency`, `hold_expires_at`, `confirmed_at`, `cancelled_at`, `cancelled_by_user_id`).
- `booking_status_history`: Append-only audit trail of every booking status transition (`from_status`, `to_status`, `changed_by_user_id`, `actor_role`, `reason`).
- `booking_seats`: Seat-level occupancy locks (`booking_id`, `trip_id`, `seat_number > 0`, `is_active`, `released_at`).
- `booking_vehicles`: Exclusive vehicle occupancy locks (`booking_id` unique, `trip_id`, `vehicle_id`, `reserved_from`, `reserved_to > reserved_from`, `is_active`, `released_at`).
- `pricing_rules`: Dynamic/corridor fare rules (`trip_kind`, `route_id`, `vehicle_type`, `base_fare`, `per_km_rate`, `minimum_fare`, `full_vehicle_multiplier`, `peak_multiplier`, `effective_from`, `effective_to`, `is_active`).

### 3.5 Payments, Transactions & Refunds (`payments`, `payment_transactions`, `refunds`)

- `payments`: Authoritative payment record (`booking_id`, `merchant_order_id` unique, `method`, `provider_key`, `provider_reference`, `status`, `amount`, `refunded_amount`, `currency`, `collected_by_user_id`, `collected_at`, `receipt_reference`, `expires_at`, `paid_at`).
- `payment_transactions`: Immutable ledger of gateway webhooks, status inquiries, and cash collections (`payment_id`, `provider_key`, `event_type`, `provider_transaction_id`, `delivery_id`, `status`, `raw_provider_status`, `amount`, `signature_verified`, `event_timestamp`, `raw_payload`).
- `refunds`: Full/partial refund workflow ledger (`payment_id`, `requested_by_user_id`, `refund_reference` unique, `amount > 0`, `currency`, `status`, `reason`, `failure_reason`, `processed_at`).

### 3.6 Notifications, Audit, Settings & Idempotency (`notifications`, `audit_logs`, `system_settings`, `idempotency_records`)

- `notifications`: Persisted in-app & multi-channel notification queue (`user_id`, `type`, `channel`, `delivery_status`, `title_ar`, `body_ar`, `entity_type`, `entity_id`, `payload`, `read_at`, `sent_at`, `retry_count`).
- `audit_logs`: Tamper-evident operational & security audit log (`actor_user_id`, `actor_role`, `action`, `entity_type`, `entity_id`, `before_state`, `after_state`, `ip_address`, `user_agent`, `trace_id`).
- `system_settings`: Admin-editable runtime configuration (`key` unique, `value` JSONB, `category`, `updated_by_user_id`) for company identity, localization, hold TTL, cancellation cutoffs, matching weights, and GPS freshness thresholds.
- `idempotency_records`: Request deduplication store (`(user_id, endpoint, idempotency_key)` unique, `request_hash`, `response_status`, `response_body`, `expires_at`).

---

## 4. PostGIS Spatial Design & GIST Indexes

Every geospatial coordinate pair (`latitude`/`longitude` `DOUBLE PRECISION`) is paired with an indexed PostGIS `geography(..., 4326)` column for accurate meter-scale spherical queries (`ST_DWithin`, `ST_Distance`, `ST_LineLocatePoint`):

| Index Name | Table | Column | PostGIS Type |
|---|---|---|---|
| `vehicles_last_point_gist` | `vehicles` | `last_point` | `geography(Point, 4326)` |
| `gps_positions_point_gist` | `gps_positions` | `point` | `geography(Point, 4326)` |
| `routes_origin_point_gist` | `routes` | `origin_point` | `geography(Point, 4326)` |
| `routes_destination_point_gist` | `routes` | `destination_point` | `geography(Point, 4326)` |
| `routes_geometry_gist` | `routes` | `route_geometry` | `geography(LineString, 4326)` |
| `route_stops_point_gist` | `route_stops` | `point` | `geography(Point, 4326)` |
| `trips_origin_point_gist` | `trips` | `origin_point` | `geography(Point, 4326)` |
| `trips_destination_point_gist` | `trips` | `destination_point` | `geography(Point, 4326)` |
| `trip_requests_pickup_point_gist` | `trip_requests` | `pickup_point` | `geography(Point, 4326)` |
| `trip_requests_destination_point_gist` | `trip_requests` | `destination_point` | `geography(Point, 4326)` |

---

## 5. Concurrency, Race-Prevention & Replay Guarantees

Database-level constraints reinforce application-level transactions (`prisma.$transaction` + pessimistic `SELECT ... FOR UPDATE` row locks):

1. **Zero Seat Double-Booking (`booking_seats_active_trip_seat_uniq`):**
   - `CREATE UNIQUE INDEX "booking_seats_active_trip_seat_uniq" ON "booking_seats"("trip_id", "seat_number") WHERE "is_active" = true;`
   - Guarantees two concurrent transactions can never actively hold or confirm the same seat on the same trip, while allowing cancelled/expired seats (`is_active = false`) to be re-booked cleanly.
2. **Seat vs. Full-Vehicle Mutual Exclusion & Overlap Prevention:**
   - `booking_vehicles_active_trip_uniq`: `ON "booking_vehicles"("trip_id") WHERE "is_active" = true` permits at most one active full-vehicle reservation per trip.
   - `booking_vehicles_active_vehicle_range_excl`:
     ```sql
     CONSTRAINT "booking_vehicles_active_vehicle_range_excl"
     EXCLUDE USING gist ("vehicle_id" WITH =, tstzrange("reserved_from", "reserved_to", '[)') WITH &&)
     WHERE ("is_active" = true)
     ```
     Prevents overlapping `[reserved_from, reserved_to)` full-vehicle time windows on the same physical vehicle even across separate trips.
   - Booking creation locks the target `trips` row via `SELECT ... FOR UPDATE` inside `prisma.$transaction`, checks both `booking_vehicles` and `booking_seats` before inserting occupancy rows, and transitions `PENDING` holds to `EXPIRED` when `hold_expires_at` elapses (`is_active = false`, `released_at = NOW()`).
3. **Single Active Driver/Vehicle Assignment (`vehicle_assignments`):**
   - `vehicle_assignments_active_vehicle_uniq` (`ON "vehicle_assignments"("vehicle_id") WHERE "is_current" = true`) and `vehicle_assignments_active_driver_uniq` (`ON "vehicle_assignments"("driver_id") WHERE "is_current" = true`) ensure at most one active assignment per vehicle and per driver while keeping historical swaps intact.
4. **Single-Winner Flexible Trip Request Acceptance (`trip_requests`):**
   - Driver/Admin acceptance executes an atomic conditional update (`UPDATE "trip_requests" SET "status" = 'ACCEPTED', ... WHERE "id" = $1 AND "status" = 'OPEN'`), backed by `trip_requests_accepted_trip_uniq` (`ON "trip_requests"("trip_id") WHERE "trip_id" IS NOT NULL`), ensuring concurrent drivers cannot create duplicate trips for one request.
5. **Payment Webhook Replay & Duplicate Transaction Guard (`payment_transactions` & `idempotency_records`):**
   - `payment_transactions_provider_tx_uniq` (`("provider_key", "provider_transaction_id") WHERE "provider_transaction_id" IS NOT NULL`) prevents a gateway transaction from crediting a payment twice.
   - `payment_transactions_provider_delivery_uniq` (`("provider_key", "delivery_id") WHERE "delivery_id" IS NOT NULL`) deduplicates repeated webhook deliveries idempotently.
   - `idempotency_records_user_endpoint_key_uniq` enforces HTTP `Idempotency-Key` semantics per `(user_id, endpoint, idempotency_key)`.

---

## 6. Financial & Historical Immutability Rules

- **Strict `ON DELETE RESTRICT` Policy:** All 46 foreign keys use `ON DELETE RESTRICT ON UPDATE CASCADE` — zero `ON DELETE CASCADE` or `ON DELETE SET NULL` exists anywhere in the schema or migrations.
- **Soft-Archival Only:** Users, drivers, vehicles, and routes are deactivated via `status` (`ARCHIVED` / `is_active = false`) and `archived_at` timestamps so historical trips, bookings, payments, refunds, and audit trails can never be orphaned or deleted.
- **Append-Only Ledgers:** `booking_status_history`, `payment_transactions`, and `audit_logs` record immutable point-in-time state transitions and raw verification evidence.
- **Zero-Data-Loss Migrations:** Production boots run `prisma migrate deploy` only (`infra/docker/api-entrypoint.sh`). Destructive commands (`DROP DATABASE`, `DROP TABLE`, `TRUNCATE`, `DELETE FROM` in migrations, `prisma migrate reset`) are strictly forbidden.
- **Custom Spatial & Concurrency Migration Discipline (`--create-only`):** Future schema changes MUST be authored using `prisma migrate dev --create-only` and carefully reviewed before applying — never auto-applied without inspecting generated SQL — so Prisma never auto-drops custom `GIST` spatial indexes, partial unique indexes, `EXCLUDE USING gist` constraints, or `CHECK` constraints maintained in raw SQL migrations.

---

## 7. GPS History Retention Policy

- **Hot Read Snapshot:** Latest vehicle coordinates and freshness status live directly on `vehicles` (`last_latitude`, `last_longitude`, `last_point`, `last_gps_recorded_at`, `location_freshness`) and `gps_devices` (`last_seen_at`, `last_freshness`) plus Redis cache for O(1) map reads.
- **Bounded Time-Series Pruning:** `gps_positions` retains historical breadcrumbs for `GPS_HISTORY_RETENTION_DAYS` (default `90` days in `.env.example`). The nightly worker job deletes expired rows in bounded batches using the `gps_positions_received_at_idx` index (`WHERE received_at < NOW() - make_interval(days => $retention)`), keeping disk usage predictable without locking live telemetry writes.
