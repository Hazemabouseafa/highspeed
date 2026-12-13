# Smart Fleet Platform — REST & Realtime API Documentation

**API Prefix:** `/api/v1` (all REST routes below are relative to `http(s)://<host>/api/v1` unless explicitly noted)  
**Realtime Endpoint:** `/socket.io` (Socket.IO v4, WebSocket + HTTP long-polling fallback, EIO3 disabled)  
**Source of Truth:** Inspected directly from all controllers under `apps/api/src/modules/` and `apps/api/src/modules/realtime/realtime.gateway.ts`.

---

## 1. Global Transport, Auth, Headers & Error Envelope

### 1.1 Guard Execution Order & Headers
Every HTTP route runs through: `ThrottlerGuard -> JwtAuthGuard -> RolesGuard -> PermissionsGuard`.
- **Bearer Access JWT:** `Authorization: Bearer <accessToken>` (`HS256`, default TTL `15m`). Required on all routes unless decorated with `@Public()`.
- **Refresh & CSRF Double-Submit Cookies (`/auth/*`):**
  - `sf_refresh_token`: `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`
  - `sf_csrf_token`: `HttpOnly=false`, `SameSite=Lax`, `Path=/`
  - `POST /api/v1/auth/refresh` and `POST /api/v1/auth/logout` require matching `X-CSRF-Token: <sf_csrf_token>` header and an `Origin` matching `CORS_ORIGINS`.
- **Idempotency Header:** `Idempotency-Key` (`1..128` printable chars, UUID recommended) is **mandatory** on `POST /api/v1/bookings` and `POST /api/v1/bookings/:bookingId/payments`.
- **Correlation Header:** Optional `X-Request-Id` (`^[A-Za-z0-9._:-]{1,128}$`), echoed as `traceId` in error payloads and `AuditLog`.
- **Currency & Timezone Convention:** Monetary values are serialized as two-decimal `EGP` strings (`"150.00"`). Timestamps are UTC ISO-8601 (`Z`) on wire; `YYYY-MM-DD` date filters evaluate in `Africa/Cairo`.

### 1.2 Standard Error Response Envelope (`AllExceptionsFilter`)
```json
{
  "statusCode": 409,
  "errorCode": "INSUFFICIENT_SEAT_CAPACITY",
  "message": "عذراً، لا تتوفر مقاعد كافية على هذه الرحلة",
  "traceId": "c1f3c6a8-9b7a-4b10-9a7d-112233445566",
  "timestamp": "2026-12-08T12:00:00.000Z",
  "details": []
}
```
`details` is included only on `< 500` errors (e.g., Zod field validation issues on `400 VALIDATION_ERROR`). Secrets/tokens/passwords are scrubbed before logging or returning.

---

## 2. Health, Settings & Auth Endpoints

### 2.1 Health & Public Settings
| Method | Path | Auth / Role | Permissions | Notes & Params |
|---|---|---|---|---|
| `GET` | `/api/v1/health` | `@Public()` (`@SkipThrottle()`) | — | Process liveness `{ status: "ok", service: "api", timestampUtc }`. |
| `GET` | `/api/v1/ready` | `@Public()` (`@SkipThrottle()`) | — | Readiness (`200` / `503`): `checks.database`, `checks.postgis`, `checks.redis`, `checks.gpsConfig`, `checks.gps`. |
| `GET` | `/api/v1/settings/public` | `@Public()` | — | Non-secret brand identity, `currency`, `timezone`, `defaultLocale`, `holdTtlSeconds`, `cancellationCutoffMinutes`. |
| `GET` | `/api/v1/admin/settings` | `ADMIN` | `settings:manage` | Full `CompanyBrandAndPolicySettings`. |
| `PATCH` | `/api/v1/admin/settings` | `ADMIN` | `settings:manage` | Partial update (`systemSettingsPatchSchema`), logs `SYSTEM_SETTINGS_UPDATED`. |

### 2.2 Authentication (`/api/v1/auth`)
| Method | Path | Auth / Role | Permissions | Request / Response Summary |
|---|---|---|---|---|
| `POST` | `/api/v1/auth/register` | `@Public()` | — | Body: `{ fullName, phone (Egypt), email?, password (min 8), preferredLocale? }`. Always creates `CUSTOMER` (`ACTIVE`). Sets refresh + CSRF cookies, returns `201 { user, accessToken, expiresInSeconds, permissions }`. |
| `POST` | `/api/v1/auth/login` | `@Public()` | — | Body: `{ identifier (phone or email), password }`. Sets cookies, returns `200 { user, accessToken, expiresInSeconds, permissions }`. |
| `POST` | `/api/v1/auth/refresh` | `@Public()` + Cookie + CSRF | — | Requires `sf_refresh_token` cookie + `X-CSRF-Token` + allowed `Origin`. Rotates session family; reuse revokes entire family (`401`). |
| `POST` | `/api/v1/auth/logout` | `@Public()` + Cookie + CSRF | — | Revokes session and clears auth cookies (`200 { loggedOut: true }`). |
| `GET` | `/api/v1/auth/me` | `CUSTOMER` \| `DRIVER` \| `ADMIN` | `profile:read` | Returns `{ user: AuthenticatedUser }`. |

---

## 3. Admin Users, RBAC & Audit Endpoints

| Method | Path | Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `GET` | `/api/v1/admin/users` | `ADMIN` | `users:read` | Query: `search?`, `role?`, `status?` (`ACTIVE`\|`SUSPENDED`\|`ARCHIVED`), `page`, `limit`. Omits `passwordHash`. |
| `PATCH` | `/api/v1/admin/users/:id/status` | `ADMIN` | `users:manage` | Body: `{ status, reason? }`. Blocks self-deactivation; revokes sessions on suspend/archive. |
| `GET` | `/api/v1/admin/roles` | `ADMIN` | `roles:manage` | Lists system/custom roles with assigned permission codes. |
| `GET` | `/api/v1/admin/permissions` | `ADMIN` | `roles:manage` | Lists canonical `Permission` catalog. |
| `PUT` | `/api/v1/admin/roles/:roleId/permissions` | `ADMIN` | `roles:manage` | Body: `{ permissions: string[] }`. Blocks removing `roles:manage` from `ADMIN`. |
| `GET` | `/api/v1/admin/audit-logs` | `ADMIN` | `audit:read` | Query: `action?`, `entityType?`, `actorUserId?`, `entityId?`, `page`, `limit`. |

---

## 4. Drivers, Vehicles & GPS Endpoints

### 4.1 Drivers
| Method | Path | Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `GET` | `/api/v1/admin/drivers` | `ADMIN` | `drivers:read` | Query: `search?`, `status?`, `isAvailableForFlexible?`, `page`, `limit`. |
| `POST` | `/api/v1/admin/drivers` | `ADMIN` | `drivers:manage` | Body: `{ userId \| user: {...}, licenseNumber, licenseExpiryAt, nationalIdLast4?, status?, isAvailableForFlexible?, notes? }`. |
| `GET` | `/api/v1/admin/drivers/:id` | `ADMIN` | `drivers:read` | Single driver profile + current vehicle assignment. |
| `PATCH` | `/api/v1/admin/drivers/:id` | `ADMIN` | `drivers:manage` | Updates driver/user status; `ARCHIVED` closes active vehicle assignment & revokes sessions. |
| `GET` | `/api/v1/driver/me` | `DRIVER` | `driver:self:read` | Authenticated driver's own profile (`OwnershipService` self-scoped). |
| `GET` | `/api/v1/driver/me/vehicle` | `DRIVER` | `driver:self:vehicle:read` | Currently assigned `Vehicle` (`vehicle: null` if unassigned). |
| `PATCH` | `/api/v1/driver/me/vehicle/location` | `DRIVER` | `driver:self:vehicle:update` | Body: `{ hubCode }` OR `{ useDeviceGps: true, latitude, longitude, accuracyMeters? }`. Updates own active `Trip` or standing `VehicleAssignment` vehicle (`MANUAL_DRIVER`). |

### 4.2 Vehicles & Assignments (`/api/v1/admin/vehicles`)
| Method | Path | Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `GET` | `/api/v1/admin/vehicles` | `ADMIN` | `vehicles:read` | Query: `search?`, `status?` (`ACTIVE`\|`MAINTENANCE`\|`ARCHIVED`), `vehicleType?`, `page`, `limit`. |
| `POST` | `/api/v1/admin/vehicles` | `ADMIN` | `vehicles:manage` | Body: `{ plateNumber, fleetCode, make, model, modelYear?, color?, vehicleType, seatCapacity (1..100), status? }`. |
| `GET` | `/api/v1/admin/vehicles/:id` | `ADMIN` | `vehicles:read` | Vehicle detail with `currentAssignment`. |
| `PATCH` | `/api/v1/admin/vehicles/:id` | `ADMIN` | `vehicles:manage` | Updates vehicle or soft-archives (`status: 'ARCHIVED'`, closing active assignment). |
| `PATCH` | `/api/v1/admin/vehicles/:id/manual-location` | `ADMIN` | `vehicles:manage` | Body: `{ latitude, longitude, zoneNameAr?, markActive?, isManualDispatchEnabled?, notes? }` OR `{ clearLocation: true, notes? }`. Persists `MANUAL_ADMIN` fix + `AuditLog` (`200`). |
| `POST` | `/api/v1/admin/vehicles/:id/assign-driver` | `ADMIN` | `vehicles:manage` | Body: `{ driverId, notes? }`. Transactional swap (`200`). |
| `POST` | `/api/v1/admin/vehicles/:id/unassign-driver` | `ADMIN` | `vehicles:manage` | Body: `{ reason? }`. Closes current `VehicleAssignment` (`200`). |
| `GET` | `/api/v1/admin/vehicles/:id/assignments` | `ADMIN` | `vehicles:read` | Query: `page`, `limit`. Historical & current assignments. |

### 4.3 GPS Telemetry (`/api/v1/admin/gps`)
| Method | Path | Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `GET` | `/api/v1/admin/gps/health` | `ADMIN` | `gps:read` | Provider config metadata, circuit state, open/recent outages, freshness summary. |
| `GET` | `/api/v1/admin/gps/devices` | `ADMIN` | `gps:read` | Query: `providerKey?`, `isActive?`, `freshness?`, `linked?`, `search?`, `page`, `limit`. |
| `POST` | `/api/v1/admin/gps/devices` | `ADMIN` | `gps:manage` | Body: `{ providerKey?, externalDeviceId, imei?, label?, vehicleId?, isActive?, metadata? }`. |
| `PATCH` | `/api/v1/admin/gps/devices/:id` | `ADMIN` | `gps:manage` | Body: `{ imei?, label?, isActive?, vehicleId?, metadata?, reason? }`. |
| `GET` | `/api/v1/admin/gps/positions/live` | `ADMIN` | `gps:read` | Query: `freshness?`, `search?`, `page`, `limit`. Recomputes live freshness at read time. |
| `GET` | `/api/v1/admin/gps/vehicles/:vehicleId/history` | `ADMIN` | `gps:read` | Query: `from?`, `to?`, `includeSpikes?`, `page`, `limit`. |
| `POST` | `/api/v1/admin/gps/poll-now` | `ADMIN` | `gps:manage` | Body: `{ externalDeviceIds? }`. Polls active GPS provider once (`200`). |

---

## 5. Fixed Routes, Trips & Vehicle Matching Endpoints

### 5.1 Routes (`/api/v1/routes` & `/api/v1/admin/routes`)
| Method | Path | Auth / Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `GET` | `/api/v1/routes` | `@Public()` | — | Query: `search?`, `page`, `limit`. Active non-archived fixed routes + ordered stops. |
| `GET` | `/api/v1/routes/:id` | `@Public()` | — | Public fixed route detail + ordered stops. |
| `GET` | `/api/v1/admin/routes` | `ADMIN` | `routes:read` | Query: `search?`, `isActive?`, `page`, `limit`. |
| `POST` | `/api/v1/admin/routes` | `ADMIN` | `routes:manage` | Body: route coordinates, `seatPrice`, `fullVehiclePrice`, `defaultSeatCapacity`, `scheduleDays`, `departureTimes`, `stops?`. |
| `GET` | `/api/v1/admin/routes/:id` | `ADMIN` | `routes:read` | Full admin route detail. |
| `PATCH` | `/api/v1/admin/routes/:id` | `ADMIN` | `routes:manage` | Row-locked partial route update. |
| `PUT` | `/api/v1/admin/routes/:id/stops` | `ADMIN` | `routes:manage` | Body: `{ stops: RouteStopInput[] }`. Blocks (`409`) if referenced by existing bookings. |
| `POST` | `/api/v1/admin/routes/:id/archive` | `ADMIN` | `routes:manage` | Body: `{ reason? }`. Soft-archives route (`200`). |

### 5.2 Trips (`/api/v1/trips`, `/api/v1/driver/trips`, `/api/v1/admin/*`)
| Method | Path | Auth / Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `GET` | `/api/v1/trips` | `@Public()` | — | Query: `routeId?`, `date?` (`YYYY-MM-DD` Cairo), `seats` (`1..100`), `page`, `limit`. Bookable `FIXED_ROUTE` trips only; omits driver/vehicle PII. |
| `POST` | `/api/v1/admin/routes/:id/generate-trips` | `ADMIN` | `trips:manage` | Body: `{ fromDate (YYYY-MM-DD), days (1..31) }`. Idempotent Cairo-DST materialization (`200`). |
| `GET` | `/api/v1/admin/trips` | `ADMIN` | `trips:read` | Query: `status?`, `tripKind?`, `routeId?`, `driverId?`, `vehicleId?`, `from?`, `to?`, `page`, `limit`. |
| `GET` | `/api/v1/admin/trips/:id` | `ADMIN` | `trips:read` | Full admin trip detail. |
| `PATCH` | `/api/v1/admin/trips/:id` | `ADMIN` | `trips:manage` | Body: `{ vehicleId?, driverId?, seatPrice?, fullVehiclePrice?, totalSeatCapacity?, allowSeatBooking?, allowFullVehicleBooking?, reason? }`. |
| `POST` | `/api/v1/admin/trips/:id/status` | `ADMIN` | `trips:manage` | Body: `{ status, reason? }`. `CANCELLED` requires `reason` and cascades cancellations to all active bookings (`200`). |
| `GET` | `/api/v1/driver/trips` | `DRIVER` | `trips:read` | Query: `status?`, `from?`, `to?`, `page`, `limit`. Scoped to `user.driverId`. |
| `GET` | `/api/v1/driver/trips/:id` | `DRIVER` | `trips:read` | Assigned trip detail (`OwnershipService.assertDriverOwns`). |
| `POST` | `/api/v1/driver/trips/:id/status` | `DRIVER` | `trips:execute` | Body: `{ status: 'READY' \| 'IN_PROGRESS' \| 'COMPLETED' }` (`200`). |

### 5.3 Vehicle & Corridor Matching
| Method | Path | Auth / Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `POST` | `/api/v1/matching/search` | `@Public()` + `@OptionalAuth()` | — | Body: `{ pickup, destination?, bookingType?, passengerCount?, tripKind?, routeId?, departureDate?, includeExcluded?, limit? }`. Returns `{ etaSource, degradedMode, degradedReason, generatedAtUtc, totalCandidates, eligibleCount, excludedCount, results }`. Redacts driver/vehicle PII unless caller is `ADMIN` with `gps:read`. |
| `GET` | `/api/v1/admin/matching/weights` | `ADMIN` | `settings:read` | Returns current `MatchingWeights`. |
| `PUT` | `/api/v1/admin/matching/weights` | `ADMIN` | `settings:manage` | Validates 5 non-negative weights summing to `1.0 +/- 0.001` and `stalePenalty` in `[0, 1]`. |

---

## 6. Bookings, Pricing Rules & Flexible Trip Requests

### 6.1 Bookings & Pricing Rules
| Method | Path | Auth / Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `POST` | `/api/v1/bookings/quote` | `@Public()` + `@OptionalAuth()` | — | Body: fixed-trip `{ tripId, bookingType, seatCount?, pickupStopId?, dropoffStopId? }` OR flexible `{ tripKind: 'FLEXIBLE_TRIP', bookingType, seatCount?, distanceMeters?, pickup?, destination?, vehicleType? }`. Returns `{ pricingSource, pricingRuleId, tripId, tripKind, bookingType, seatCount, unitPrice, totalAmount, currency, availableSeats, distanceKm }` (`200`). |
| `POST` | `/api/v1/bookings` | `CUSTOMER` \| `ADMIN` | `bookings:create` | Header `Idempotency-Key` required. Body: `{ tripId, bookingType ('SEAT'\|'FULL_VEHICLE'), seatCount? (if SEAT), paymentMethod? \| preferredPaymentMethod?, pickupStopId?, dropoffStopId?, notes? }` (`.strict()`). Returns `201 CustomerBookingDetailDto`. |
| `GET` | `/api/v1/bookings/me` | `CUSTOMER` \| `ADMIN` | `bookings:read_own` | Query: `status?`, `bookingType?`, `page`, `limit`. Paginated own bookings. |
| `GET` | `/api/v1/bookings/:id` | `CUSTOMER` \| `ADMIN` | `bookings:read_own` | Ownership-checked detail with `statusHistory`, `seatNumbers`, `vehicleAllocation`, and `cancellationQuote`. |
| `POST` | `/api/v1/bookings/:id/cancel` | `CUSTOMER` \| `ADMIN` | `bookings:read_own` | Body: `{ reason? }`. Releases seat/vehicle locks and evaluates cancellation penalty (`200 { booking, cancellation }`). |
| `GET` | `/api/v1/driver/trips/:tripId/bookings` | `DRIVER` | `bookings:read_assigned` | Query: `status?`, `page`, `limit`. Assigned trip passenger manifest. |
| `GET` | `/api/v1/driver/trips/:tripId/passengers` | `DRIVER` | `bookings:read_assigned` | Alias for assigned trip passenger manifest. |
| `GET` | `/api/v1/admin/bookings` | `ADMIN` | `bookings:manage` | Query: `status?`, `paymentStatus?`, `bookingType?`, `tripId?`, `customerId?`, `search?`, `from?`, `to?`, `page`, `limit`. |
| `GET` | `/api/v1/admin/bookings/:id` | `ADMIN` | `bookings:manage` | Full `AdminBookingDetailDto`. |
| `POST` | `/api/v1/admin/bookings/:id/cancel` | `ADMIN` | `bookings:manage` | Body: `{ reason (required), waivePenalty? (boolean) }` (`200`). |
| `GET` | `/api/v1/admin/pricing-rules` | `ADMIN` | `pricing:read` | Query: `tripKind?`, `isActive?`, `routeId?`, `vehicleType?`, `page`, `limit`. |
| `GET` | `/api/v1/admin/pricing-rules/:id` | `ADMIN` | `pricing:read` | Single `PricingRuleDto`. |
| `POST` | `/api/v1/admin/pricing-rules` | `ADMIN` | `pricing:manage` | Creates `PricingRule` (`201`). |
| `PATCH` | `/api/v1/admin/pricing-rules/:id` | `ADMIN` | `pricing:manage` | Updates `PricingRule` (`200`). |

### 6.2 Flexible Trip Requests
| Method | Path | Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `POST` | `/api/v1/trip-requests` | `CUSTOMER` \| `ADMIN` | `trip_requests:create` | Body: `{ pickup, pickupAddress, destination, destinationAddress, bookingType, seatCount? (if SEAT), preferredPaymentMethod?, scheduledAt? \| requestedPickupAt?, notes? }`. Returns `201 CustomerTripRequestDto` (omits `acceptedByDriverId`). |
| `GET` | `/api/v1/trip-requests/me` | `CUSTOMER` \| `ADMIN` | `trip_requests:read_own` | Query: `status?`, `bookingType?`, `page`, `limit`. |
| `GET` | `/api/v1/trip-requests/:id` | `CUSTOMER` \| `ADMIN` | `trip_requests:read_own` | Ownership-checked detail (`driverAssigned` boolean, omits `acceptedByDriverId`). |
| `POST` | `/api/v1/trip-requests/:id/cancel` | `CUSTOMER` \| `ADMIN` | `trip_requests:create` | Body: `{ reason? }`. Cancels `OPEN` unexpired request (`200`). |
| `GET` | `/api/v1/driver/trip-requests/open` | `DRIVER` | `trip_requests:read_open` | Query: `page`, `limit`. Returns `{ eligible, ineligibilityReason, items, total, page, limit, totalPages }`. |
| `POST` | `/api/v1/driver/trip-requests/:id/accept` | `DRIVER` | `trip_requests:accept` | Body: `{}` (`.strict()`). Atomic single-winner claim -> `200 { tripRequest, trip, booking }` or `409 TRIP_REQUEST_ALREADY_CLAIMED`. |
| `POST` | `/api/v1/driver/trip-requests/:id/reject` | `DRIVER` | `trip_requests:accept` | Body: `{ reason? }`. Records driver decline audit (`200 { id, status, declined: true }`); keeps request `OPEN`. |
| `GET` | `/api/v1/admin/trip-requests` | `ADMIN` | `trip_requests:manage` | Query: `status?`, `bookingType?`, `customerId?`, `acceptedByDriverId?`, `search?`, `from?`, `to?`, `page`, `limit`. |
| `GET` | `/api/v1/admin/trip-requests/:id` | `ADMIN` | `trip_requests:manage` | Full `AdminTripRequestDto`. |
| `POST` | `/api/v1/admin/trip-requests/:id/assign` | `ADMIN` | `trip_requests:manage` | Body: `{ driverId, vehicleId }`. Manual atomic dispatch (`200 { tripRequest, trip, booking }`). |
| `POST` | `/api/v1/admin/trip-requests/:id/reject` | `ADMIN` | `trip_requests:manage` | Body: `{ reason (required) }` (`200`). |

---

## 7. Payments & Notifications Endpoints

### 7.1 Payments & Webhooks
| Method | Path | Auth / Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `POST` | `/api/v1/bookings/:bookingId/payments` | `CUSTOMER` \| `ADMIN` | `payments:initiate` | Header `Idempotency-Key` required. Body: `{ method? ('CASH'\|'ONLINE'), preferredMethod?, walletPhone? }`. Returns `201 NormalizedPaymentIntent`. |
| `GET` | `/api/v1/bookings/:bookingId/payment-status` | `CUSTOMER` \| `ADMIN` | `payments:read_own` | Query: `refresh?` (`boolean`, triggers server `fetchPaymentStatus` reconciliation). Returns `BookingPaymentStatusDto`. |
| `POST` | `/api/v1/payments/:id/confirm` | `CUSTOMER` \| `ADMIN` | `payments:initiate` | Body: `{ providerReference? }`. Explicit wallet confirmation (`200 { payment, bookingStatus, bookingPaymentStatus }`). Keeps `PENDING` if provider returns async `PENDING`. |
| `POST` | `/api/v1/webhooks/payments/:providerKey` | `@Public()` | — | Raw-body HMAC-SHA256 webhook receiver (`200 { status: 'processed' \| 'ignored' \| 'duplicate_ignored' \| 'reconciliation_required', paymentId?, deliveryId?, merchantOrderId? }`). |
| `POST` | `/api/v1/driver/payments/:bookingId/collect-cash` | `DRIVER` | `payments:collect_cash` | Body: `{ collectedAmount, receiptReference?, notes? }`. Assigned active driver only (`200`). |
| `GET` | `/api/v1/admin/payments` | `ADMIN` | `payments:manage` | Query: `status?`, `method?`, `providerKey?`, `bookingId?`, `search?`, `from?`, `to?`, `page`, `limit`. |
| `GET` | `/api/v1/admin/payments/:id` | `ADMIN` | `payments:manage` | Full `AdminPaymentDetailDto` including `transactions` and `refunds`. |
| `POST` | `/api/v1/admin/payments/:bookingId/collect-cash` | `ADMIN` | `payments:manage` | Body: `{ collectedAmount, receiptReference?, notes? }` (`200`). |
| `POST` | `/api/v1/admin/payments/:paymentId/refund` | `ADMIN` | `payments:manage` | Body: `{ amount, reason (min 2 chars) }`. Partial/full refund (`200 { payment, refund, bookingPaymentStatus }`). |

### 7.2 Notifications
| Method | Path | Role | Permissions | Query / Body & Behavior |
|---|---|---|---|---|
| `GET` | `/api/v1/notifications/me` | `CUSTOMER` \| `DRIVER` \| `ADMIN` | `notifications:read_own` | Query: `unreadOnly?`, `channel?`, `type?`, `page`, `limit`. Includes `unreadCount`. |
| `PATCH` | `/api/v1/notifications/:id/read` | `CUSTOMER` \| `DRIVER` \| `ADMIN` | `notifications:read_own` | Marks own notification read (`OwnershipService`, `allowAdmin: false`). |
| `POST` | `/api/v1/notifications/read-all` | `CUSTOMER` \| `DRIVER` \| `ADMIN` | `notifications:read_own` | Marks all own unread notifications read (`200 { updatedCount, unreadCount }`). |
| `GET` | `/api/v1/admin/notifications` | `ADMIN` | `notifications:manage` | Query: `userId?`, `channel?`, `deliveryStatus?`, `type?`, `entityType?`, `entityId?`, `page`, `limit`. |
| `POST` | `/api/v1/admin/notifications/:id/retry` | `ADMIN` | `notifications:manage` | Retries failed channel delivery (`200 NotificationDto`). |

---

## 8. Realtime REST Snapshot & Socket.IO API (`/socket.io`)

### 8.1 Reconnect Snapshot REST Endpoint
- `GET /api/v1/realtime/snapshot` (`CUSTOMER` | `DRIVER` | `ADMIN`, `profile:read`): Returns role-scoped `AdminRealtimeSnapshotDto`, `DriverRealtimeSnapshotDto`, or `CustomerRealtimeSnapshotDto`.

### 8.2 Socket.IO Authentication & Auto-Joined Rooms
- **Handshake:** Pass Bearer JWT via `handshake.auth.token` or `Authorization: Bearer <token>`. Active `User` required; `SUSPENDED` / `ARCHIVED` users or drivers disconnect immediately with `realtime:error`.
- **Auto-Joined Rooms:**
  - `user:<userId>` (all authenticated sockets)
  - `admin:fleet` (`ADMIN` with `gps:read` or `bookings:manage`)
  - `driver:<driverId>` (active `DRIVER`)
  - `customer:<userId>` (`CUSTOMER`)

### 8.3 Client-to-Server Socket Events & Acks (`SocketAck<T>`)
Ack format: `{ ok: true, data: T }` or `{ ok: false, errorCode, message, details? }`.
- `subscribe:trip` (`{ tripId: uuid }`) -> joins `trip:<tripId>` (requires `ADMIN`, assigned `DRIVER`, or `CUSTOMER` with active `PENDING`/`CONFIRMED` booking on `tripId`; unauthorized attempts audit `AUTH_FORBIDDEN`).
- `unsubscribe:trip` (`{ tripId: uuid }`) -> leaves `trip:<tripId>`.
- `subscribe:booking` (`{ bookingId: uuid }`) -> joins `booking:<bookingId>` (requires `ADMIN`, owning `CUSTOMER`, or trip's assigned `DRIVER`).
- `unsubscribe:booking` (`{ bookingId: uuid }`) -> leaves `booking:<bookingId>`.
- `sync:snapshot` (`{}` optional) -> emits `realtime:snapshot` and returns snapshot in ack.

### 8.4 Server-to-Client Events (`REALTIME_SERVER_EVENTS`)
- `realtime:connected` (`{ userId, role, rooms, serverTimeUtc }`)
- `realtime:error` (`{ errorCode, message }`)
- `realtime:snapshot` (`RealtimeSnapshotDto`)
- `gps.position.updated` (role-scoped payloads: admin full telemetry including `isSpikeFlagged`; driver vehicle telemetry; customer sanitized `trip:<tripId>` coordinates only during `DRIVER_ASSIGNED`/`READY`/`IN_PROGRESS`)
- `gps.freshness.changed` (`Admin` / `Driver` / `Customer` scoped)
- `gps.outage.opened` / `gps.outage.updated` / `gps.outage.resolved` (`admin:fleet` only)
- `trip.status.updated` (`admin:fleet`, `driver:<driverId>`, `trip:<tripId>`)
- `trip_request.updated` (`admin:fleet`, `customer:<customerId>` with `driverAssigned` boolean and redacted `acceptedByDriverId`, plus eligible `driver:<driverId>` rooms on new `OPEN` requests)
- `booking.updated` (`admin:fleet`, `customer:<customerId>`, `booking:<bookingId>`, `driver:<driverId>`)
- `notification.created` (`user:<userId>`)
