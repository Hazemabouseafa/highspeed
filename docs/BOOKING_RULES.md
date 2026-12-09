# Booking Engine Rules, Concurrency Locks & Lifecycle Policies

**Phase:** Phase 4 (Authoritative Implementation Reference)  
**Source of Truth in Code:** `apps/api/src/modules/bookings/`, `apps/api/src/modules/trip-requests/`, `apps/api/src/modules/trips/trips.service.ts`, `apps/api/src/common/utils/booking-cancellation-tx.ts`, `apps/worker/src/jobs/expiry-sweep.processor.ts`, `packages/shared/src/state-machines.ts`.

---

## 1. Fixed-Route Bookings vs Flexible Trip Requests

The platform separates scheduled fixed-corridor travel from on-demand flexible charters:

| Aspect | Fixed-Route Booking (`FIXED_ROUTE`) | Flexible Trip Request (`FLEXIBLE_TRIP`) |
|---|---|---|
| **Creation Endpoint** | `POST /api/v1/bookings` (`Idempotency-Key` required) | `POST /api/v1/trip-requests` |
| **Target Trip** | Pre-materialized `Trip` (`tripKind = FIXED_ROUTE`) in `SCHEDULED`, `ACCEPTING_REQUESTS`, `DRIVER_ASSIGNED`, or `READY` with `scheduledDepartureAt > nowUtc` and active non-archived `Route`. Direct booking on `FLEXIBLE_TRIP` is rejected (`409 DIRECT_BOOKING_FIXED_ONLY`). | Customer submits pickup/destination WGS84 coordinates (`Null Island` `(0,0)` rejected), `bookingType` (`SEAT` \| `FULL_VEHICLE`), `seatCount`, and `requestedPickupAt >= nowUtc - 60s` (`400 PAST_PICKUP_TIME`). |
| **Pricing Authority** | Server reads locked `Trip.seatPrice` (multiplied by `seatCount` in integer piasters) or `Trip.fullVehiclePrice`. Client price/status fields are rejected (`400 VALIDATION_ERROR` via `.strict()` Zod schema). | Server computes road distance via `GoogleMapsService.computeRouteMatrix` (with `ESTIMATED_FALLBACK` Haversine * `1.35` @ `35 km/h` when unconfigured/unavailable) and evaluates active `PricingRule` rows (`PricingService.quoteFlexibleTrip`) in integer piasters. |
| **Stops Validation** | Optional `pickupStopId` / `dropoffStopId` must belong to `trip.routeId`, have `pickupAllowed` / `dropoffAllowed = true`, and satisfy `pickupStop.stopOrder < dropoffStop.stopOrder`. | Point-to-point pickup & destination addresses (`pickupPoint`, `destinationPoint` PostGIS `geography(Point, 4326)`). |
| **Initial Booking Status** | `CASH` -> auto-`CONFIRMED` (`PENDING -> CONFIRMED` history recorded immediately).<br>`ONLINE` -> `PENDING` hold with `holdExpiresAt`. | Request starts `OPEN` (`expiresAt = nowUtc + ttlMinutes`, default `15` min). Claiming via Driver `accept` or Admin `assign` creates a `FLEXIBLE_TRIP` `Trip` (`DRIVER_ASSIGNED`) + `Booking` (`AWAITING_APPROVAL -> CONFIRMED` if `CASH`, or `AWAITING_APPROVAL -> PENDING` with `holdExpiresAt` if `ONLINE`). |

---

## 2. `SEAT` vs `FULL_VEHICLE` Mutual Exclusion & Concurrency Locks

### 2.1 Deterministic Row-Level Lock Order (`SELECT ... FOR UPDATE`)
Every multi-table booking/claim/cancellation transaction uses `lockRowForUpdate(tx, table, id)` (`apps/api/src/common/utils/prisma-locks.ts`) in strict global order to prevent deadlocks:
- **Fixed-route booking & cancellation (`BookingsService`, `TripsService`):** `trips -> bookings -> payments`
- **Flexible claim (`TripRequestsService`):** `vehicles -> drivers -> trip_requests` (with retry loop if the driver's active `VehicleAssignment` swaps before the `vehicles` lock is acquired).

### 2.2 Seat vs Full-Vehicle Mutual Exclusion Rules
Inside the locked `trips` transaction (`BookingsService.createBooking`):
1. **Active Vehicle Lock Check:** Queries `booking_vehicles` where `tripId = trip.id AND isActive = true`. If present, **both** `SEAT` and `FULL_VEHICLE` requests fail immediately with `409 VEHICLE_FULL_BOOKED`.
2. **`FULL_VEHICLE` Booking:**
   - Requires `trip.allowFullVehicleBooking === true` (`409 FULL_VEHICLE_BOOKING_NOT_ALLOWED`).
   - Checks `booking_seats` (`isActive = true`) count `=== 0` and `trip.bookedSeatsCount === 0`; otherwise rejects with `409 TRIP_HAS_EXISTING_BOOKINGS`.
   - Inserts active `BookingVehicle` (`reservedFrom = trip.scheduledDepartureAt`, `reservedTo = trip.scheduledArrivalAt` or `+4h`) and sets `trip.bookedSeatsCount = trip.totalSeatCapacity`.
3. **`SEAT` Booking:**
   - Requires `trip.allowSeatBooking === true` (`409 SEAT_BOOKING_NOT_ALLOWED`).
   - Checks `(trip.totalSeatCapacity - trip.bookedSeatsCount) >= input.seatCount` (`409 INSUFFICIENT_SEAT_CAPACITY`).
   - Scans active `booking_seats` (`1..totalSeatCapacity`) to assign the lowest available `seatNumber`s and increments `trip.bookedSeatsCount`.

### 2.3 PostgreSQL Database Backstops (`0001_init_postgis/migration.sql`)
Even if application guards were ever bypassed, PostgreSQL enforces hard invariants:
- `trips_booked_seats_bounds_chk`: `CHECK ("booked_seats_count" >= 0 AND "booked_seats_count" <= "total_seat_capacity")`
- `booking_seats_active_trip_seat_uniq`: `CREATE UNIQUE INDEX ... ON "booking_seats"("trip_id", "seat_number") WHERE "is_active" = true`
- `booking_vehicles_active_trip_uniq`: `CREATE UNIQUE INDEX ... ON "booking_vehicles"("trip_id") WHERE "is_active" = true`
- `booking_vehicles_active_vehicle_range_excl`: `EXCLUDE USING gist ("vehicle_id" WITH =, tstzrange("reserved_from", "reserved_to", '[)') WITH &&) WHERE ("is_active" = true AND "vehicle_id" IS NOT NULL)`
- `trip_requests_accepted_trip_uniq`: `CREATE UNIQUE INDEX ... ON "trip_requests"("trip_id") WHERE "trip_id" IS NOT NULL`

Database unique (`P2002`) and exclusion (`23P01`) violations are mapped via `isBookingConcurrencyConstraintError` to `409 VEHICLE_OR_SEAT_CONFLICT` or `409 TRIP_REQUEST_ALREADY_CLAIMED`.

### 2.4 Atomic Single-Winner Flexible Acceptance
- `TripRequestsService.acceptDriverTripRequest` (and `adminAssignTripRequest`) acquires `vehicles -> drivers -> trip_requests` row locks, verifies driver/user `ACTIVE` status, `isAvailableForFlexible = true`, active vehicle capacity `>= requiredSeats`, and zero overlapping `BookingVehicle` or active `Trip` records in `[requestedPickupAt - 30m, requestedPickupAt + 2h]` (`409 VEHICLE_SCHEDULE_CONFLICT` / `409 VEHICLE_OR_DRIVER_BUSY`).
- Executes conditional `UPDATE` (`where: { id, status: 'OPEN', version, expiresAt: { gt: nowUtc } }`, incrementing `version`). Concurrent losers observe `status !== 'OPEN'` (or `count !== 1`), roll back any uncommitted trip creation cleanly (zero orphan `Trip` rows), and receive `409 TRIP_REQUEST_ALREADY_CLAIMED`.

---

## 3. Hold TTL & Worker Expiry Sweep

- **Booking Hold TTL (`PricingService.resolveHoldTtlMinutes`):**
  - Reads `SystemSetting` `'booking.hold_ttl_minutes'` (number or `{ minutes: number }`, clamped to `[1, 120]` minutes).
  - Falls back to `'company.brand_and_policy'.holdTtlSeconds / 60` (default `600s` = `10` minutes).
  - Applied to `Booking.holdExpiresAt` whenever `paymentMethod === 'ONLINE'` (both fixed bookings and accepted flexible bookings). `CASH` bookings have `holdExpiresAt = null`.
- **TripRequest TTL (`TripRequestsService.resolveTripRequestTtlMinutes`):**
  - Reads `SystemSetting` `'trip_request.ttl_minutes'` (default `15` minutes, clamped to `[1, 1440]`).
- **Background Expiry Sweep (`apps/worker/src/jobs/expiry-sweep.processor.ts`):**
  - Scheduled every `60s` on BullMQ queue `expiry-sweep`.
  - **Expired Bookings:** Locks batches (`batchSize = 100`) using `SELECT id FROM bookings WHERE status = 'PENDING' AND hold_expires_at IS NOT NULL AND hold_expires_at <= nowUtc ORDER BY hold_expires_at ASC, id ASC LIMIT $2 FOR UPDATE SKIP LOCKED`, transitions status to `EXPIRED`, sets `is_active = false, released_at = nowUtc` on `booking_seats` & `booking_vehicles`, locks affected `trips` in ascending `id` order to decrement `booked_seats_count = GREATEST(0, booked_seats_count - seatCount)`, inserts `booking_status_history`, and publishes `booking.updated` over Redis Pub/Sub.
  - **Expired TripRequests:** Locks batches of `OPEN` requests with `expires_at <= nowUtc` via `FOR UPDATE SKIP LOCKED`, updates `status = 'EXPIRED'` and `version = version + 1`, and publishes `trip_request.updated`.

---

## 4. Cancellation Policy Tiers & Admin Waiver

`PricingService.evaluateCancellationPolicy` computes penalties in exact integer piasters (`ROUND_HALF_UP`) from `SystemSetting` `'booking.cancellation_policy'` (with defaults below):

| Hours Remaining Before `trip.scheduledDepartureAt` | Default Penalty % | `refundEligibleEgp` (when `paymentStatus === 'PAID'`) | When `paymentStatus !== 'PAID'` |
|---|---|---|---|
| `>= 24h` (`freeCancellationHours = 24`) | `0%` | `100%` of `totalAmount` | `0.00` |
| `2h .. < 24h` (`midTierMinHours = 2`) | `25%` (`midTierPenaltyPercent`) | `totalAmount - penaltyEgp` | `0.00` |
| `< 2h` | `50%` (`latePenaltyPercent`) | `totalAmount - penaltyEgp` | `0.00` |
| **Admin Override (`waivePenalty: true`)** | `0%` | `100%` of `totalAmount` | `0.00` |

- **Customer Cancellation (`POST /api/v1/bookings/:id/cancel`):** Requires `OwnershipService.assertCustomerOwns`, validates `assertBookingTransition(booking.status, 'CANCELLED')` (`PENDING`, `AWAITING_APPROVAL`, `CONFIRMED`, `IN_PROGRESS` only), releases active `BookingSeat` & `BookingVehicle` locks, decrements `trip.bookedSeatsCount`, writes `BookingStatusHistory` + `AuditLog` (`BOOKING_CANCELLED`), and emits post-commit `booking.updated` + customer notification.
- **Admin Cancellation (`POST /api/v1/admin/bookings/:id/cancel`):** Requires mandatory `reason` (`1..500` chars) and supports `waivePenalty: boolean` (default `false`).

---

## 5. Trip Cancellation Cascade

When an Admin transitions a trip to `CANCELLED` (`POST /api/v1/admin/trips/:id/status` with `{ status: 'CANCELLED', reason }`):
1. Acquires `trips` row lock (`lockRowForUpdate`) and validates `assertTripTransition(existing.status, 'CANCELLED')`.
2. Calls `cascadeCancelTripBookingsInTx` (`apps/api/src/common/utils/booking-cancellation-tx.ts`) inside the same transaction:
   - Loads all bookings on `tripId` in `['PENDING', 'AWAITING_APPROVAL', 'CONFIRMED', 'IN_PROGRESS']`.
   - Validates `assertBookingTransition(b.status, 'CANCELLED')` for every booking.
   - Bulk-updates bookings to `status = 'CANCELLED'`, sets `cancelledAt`, `cancelledByUserId`, `cancellationReason`.
   - Releases all active `booking_seats` and `booking_vehicles` (`isActive = false`, `releasedAt = nowUtc`).
   - Resets `trip.bookedSeatsCount = 0` and writes `BookingStatusHistory` + `AuditLog` (`BOOKING_CANCELLED` with `cascadeFromTripId`).
   - Preserves each booking's independent `paymentStatus` (e.g., `PAID` stays `PAID` so Admin can process refunds cleanly; `UNPAID` stays `UNPAID`).
3. Emits post-commit `trip.status.updated`, `booking.updated` per cancelled booking, and awaits non-fatal `NotificationsService` dispatches.

---

## 6. Independent State Machines & `Idempotency-Key` Rules

- **Strict State Separation (`packages/shared/src/state-machines.ts`):** `BookingStatus`, `PaymentStatus`, `TripStatus`, and `TripRequestStatus` evolve strictly independently and are never collapsed into a single status enum.
- **Idempotency (`IdempotencyService`, `POST /api/v1/bookings`):**
  - Requires non-empty `Idempotency-Key` header (`1..128` chars, no control chars -> `400 IDEMPOTENCY_KEY_REQUIRED`).
  - Computes canonical JSON SHA-256 hash (`computeCanonicalPayloadHash`, recursive sorted keys) of `{ tripId, bookingType, seatCount?, paymentMethod, pickupStopId, dropoffStopId, notes }`.
  - Scoped to `(userId, endpoint, idempotencyKey)` with a `24h` (`86,400s`) TTL.
  - Identical retries (sequential or concurrent `Promise.all`) replay the exact stored response without double-allocating seats.
  - Reusing an unexpired key with a different payload fails with `409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`.
