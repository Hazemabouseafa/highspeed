# Payment Engine Architecture, Webhook Security & Refund Flow

**Phase:** Phase 4 (Authoritative Implementation Reference)  
**Source of Truth in Code:** `packages/shared/src/contracts/payment.ts`, `apps/api/src/modules/payments/`, `apps/api/src/bootstrap.ts`.

---

## 1. Provider-Agnostic Architecture (`PaymentProvider` Abstraction)

The payment engine decouples domain ledgers and checkout UX from any specific gateway:
- **`CashPaymentProvider`** (`apps/api/src/modules/payments/cash-payment.provider.ts`): Operational from day one with zero external keys (`providerKey = 'cash'`, `channel = 'CASH'`). Returns `CASH_COLLECTION_PENDING` intent instructions.
- **`OnlinePaymentProvider`** (`packages/shared/src/contracts/payment.ts`): Interface implemented by pluggable adapters injected via `ONLINE_PAYMENT_PROVIDERS` and resolved by `OnlinePaymentProviderRegistry`.
- **`ConfiguredOnlinePaymentProvider`** (`apps/api/src/modules/payments/configured-online-payment.provider.ts`): Vendor-neutral shell bound to `ONLINE_PAYMENT_PROVIDER` and `PAYMENT_WEBHOOK_SECRET`. Defaults to `ONLINE_PAYMENT_PROVIDER=none`, causing `ONLINE` payment initiation to fail cleanly with `503 PAYMENT_PROVIDER_UNCONFIGURED` while `CASH` continues operating normally.
- **Zero Vendor Lock-In:** Core domain models (`Payment`, `PaymentTransaction`, `Refund`), error codes (`PaymentErrorCode`), and frontend checkout states contain zero vendor-specific fields, headers, or credentials.

---

## 2. Canonical Intent Union (`NormalizedPaymentIntent`)

`POST /api/v1/bookings/:bookingId/payments` returns a normalized `NormalizedPaymentIntent` containing `paymentId`, `bookingId`, `merchantOrderId`, `providerKey`, `providerReference`, decimal `amount`, `currency: 'EGP'`, `status: 'PENDING' | 'PAID' | 'FAILED'`, and `nextAction`:

| `nextAction.type` | Channel | Required Fields | Client & Backend Flow |
|---|---|---|---|
| `CASH_COLLECTION_PENDING` | `CASH` | `expectedAmount`, `currency: 'EGP'`, `collectorRoles: ['DRIVER', 'ADMIN']` | Displays exact `EGP` cash amount due to assigned Driver or Admin at boarding/collection. |
| `HOSTED_LINK` | `ONLINE` | `paymentUrl`, `providerToken`, `expiresAtUtc`, `allowedMethods`, `supportsCancel` | Redirects/opens gateway hosted page; return URL (`PAYMENT_SUCCESS_URL` / `PAYMENT_FAIL_URL`) triggers status polling, never confirmation. |
| `DIRECT_WALLET_CONFIRM` | `ONLINE` | `providerReference`, `walletMsisdnMasked` (`010****5678`), `walletNetwork`, `requiresExplicitConfirm`, `confirmMethod` (`SERVER_CONFIRM_CALL` \| `WEBHOOK_ASYNC`), `instructionsAr`, `instructionsEn`, `ttlSeconds`, `expiresAtUtc` | Displays localized USSD/wallet approval prompt; if `requiresExplicitConfirm`, customer triggers `POST /api/v1/payments/:id/confirm`. |
| `REDIRECT` | `ONLINE` | `redirectUrl`, `httpMethod` (`GET` \| `POST`), `formFields?`, `expiresAtUtc` | Submits browser GET redirect or auto-POST form to external gateway; return triggers server polling. |

---

## 3. Three-Layer Idempotency & Replay Suppression

1. **Client-to-API Request Layer (`Idempotency-Key`):**
   - `POST /api/v1/bookings/:bookingId/payments` requires `Idempotency-Key` (`IdempotencyRecord` scoped to `(userId, endpoint, idempotencyKey)` with SHA-256 canonical payload hash of `{ bookingId, method, preferredMethod, walletPhone }`).
   - Retrying an identical request replays the stored `NormalizedPaymentIntent` without creating duplicate `Payment` rows or re-invoking `provider.createIntent`. Payload mismatch returns `409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`.
2. **Platform-to-Gateway Order Layer (`merchantOrderId`):**
   - Server generates `SFP-<bookingCode>-<attemptSeq>` (unique index `payments_merchant_order_id_key`).
   - Server **never** accepts `amount` or `currency` from client bodies (`.strict()` Zod validation); `PaymentsService` reads locked `Booking.totalAmount` (`Decimal(12, 2)`) and `currency` (`EGP`) directly from PostgreSQL.
3. **Ledger Transaction & Webhook Deduplication Layer:**
   - Partial unique index `payment_transactions_provider_delivery_uniq` on `("provider_key", "delivery_id") WHERE "delivery_id" IS NOT NULL`.
   - Partial unique index `payment_transactions_provider_tx_uniq` on `("provider_key", "provider_transaction_id") WHERE "provider_transaction_id" IS NOT NULL`.
   - Repeated or concurrent webhooks matching either `deliveryId` or `providerTransactionId` return HTTP `200 { status: 'duplicate_ignored' }` with zero double-crediting.

---

## 4. Webhook Verification, Anti-Replay & Authoritative Resolution

### 4.1 Raw-Body HMAC-SHA256 & Timestamp Window
- `configureApp()` (`apps/api/src/bootstrap.ts`) enforces `useBodyParser('json', true)` so `req.rawBody` holds the exact unparsed wire `Buffer` on every HTTP request.
- `POST /api/v1/webhooks/payments/:providerKey`:
  - Rejects missing/empty `req.rawBody` with `400 PAYMENT_WEBHOOK_INVALID` + `AuditLog`.
  - Resolves `providerKey` via `OnlinePaymentProviderRegistry` (`404 PAYMENT_PROVIDER_NOT_FOUND` if unregistered).
  - Extracts signature header (`x-payment-signature`, `x-signature-256`, `x-webhook-signature`), strips optional `sha256=` prefix, verifies `HMAC-SHA256` using `crypto.timingSafeEqual` (`HmacWebhookVerifier`), and validates event timestamp within `[-300s, +120s]` of `nowUtc`. Failures return `401 PAYMENT_WEBHOOK_INVALID` and record a redacted `AuditLog` (`PAYMENT_WEBHOOK_INVALID`).

### 4.2 Authoritative Verification Checklist (`applyAuthoritativeResolution`)
Both `processWebhook`, `confirmOnlinePayment` (`POST /api/v1/payments/:id/confirm`), and `GET /api/v1/bookings/:bookingId/payment-status?refresh=true` (`reconcilePendingPaymentWithProvider`) converge on `PaymentsService.applyAuthoritativeResolution`:
1. **Strict Row Lock Order:** Acquires `bookings -> payments` (`SELECT ... FOR UPDATE`), retrying if `payment.bookingId` changed concurrently.
2. **Idempotency Check:** Checks `payment_transactions` for matching `(providerKey, deliveryId)` or `(providerKey, providerTransactionId)` -> returns `duplicate_ignored`.
3. **Currency & Integer-Piaster Equality:** Converts both stored `payment.amount` and gateway/webhook `amount` via `parseDecimalToPiasters` (exact integer cents/piasters, zero float drift) and verifies `currency.trim().toUpperCase() === 'EGP'`. Any mismatch rejects with `409 PAYMENT_AMOUNT_MISMATCH` and writes `AuditLog` (`PAYMENT_AMOUNT_MISMATCH`) without confirming payment or booking.
4. **Target Resolution Paths:**
   - **`PAID`:**
     - If `payment.status` is already settled (`PAID`, `PARTIALLY_REFUNDED`, `REFUNDED`) -> `duplicate_ignored`.
     - If `booking.status` is already `CANCELLED`/`EXPIRED`/`REJECTED`, OR `payment.status === 'FAILED'`, OR `booking.paymentStatus` is already settled by another payment attempt -> records `PaymentTransaction` + `AuditLog` (`LATE_PAYMENT_NEEDS_RECONCILIATION`) and dispatches Admin reconciliation alert (`reconciliation_required`; `409 PAYMENT_RECONCILIATION_REQUIRED` on `confirmOnlinePayment`, `200 { status: 'reconciliation_required' }` on webhook) without ever corrupting released seats or throwing `InvalidStateTransitionError`.
     - Otherwise validates `assertPaymentTransition` (`UNPAID|PENDING -> PAID`), sets `Payment.status = PAID` + `paidAt`, updates `Booking.paymentStatus = PAID`, confirms `PENDING`/`AWAITING_APPROVAL` bookings (`Booking.status = CONFIRMED`, clears `holdExpiresAt`, inserts `BookingStatusHistory`), logs `PAYMENT_SUCCEEDED`, and emits post-commit `booking.updated` + `PAYMENT_SUCCEEDED` notification.
   - **`PENDING` (Async Gateway Confirmation):**
     - If already settled or `FAILED` -> `duplicate_ignored`.
     - Otherwise keeps `Payment.status = PENDING` (never falling through to `FAILED`!), updates `providerReference` if present, persists a `PENDING` `PaymentTransaction`, transitions `Booking.paymentStatus` from `UNPAID -> PENDING` (if not cancelled/expired/rejected) without confirming or failing the booking, logs `PAYMENT_CONFIRMATION_PENDING`, and awaits subsequent webhook or status inquiry settlement.
   - **`FAILED`:**
     - If already settled -> `duplicate_ignored`.
     - Transitions `Payment.status` -> `FAILED` and `Booking.paymentStatus` (`UNPAID|PENDING` -> `FAILED`), creates `PaymentTransaction` (`FAILED`), logs `PAYMENT_FAILED`, and emits `booking.updated` + `PAYMENT_FAILED` notification while leaving unexpired booking hold open for retry or Cash switch.
   - **`IGNORED`:**
     - Records non-mutating audit `PaymentTransaction` preserving `payment.status`.

---

## 5. Cash Collection Flow (`Driver` & `Admin`)

- **Endpoints:**
  - `POST /api/v1/driver/payments/:bookingId/collect-cash` (`@Roles(DRIVER)`, `payments:collect_cash`)
  - `POST /api/v1/admin/payments/:bookingId/collect-cash` (`@Roles(ADMIN)`, `payments:manage`)
- **Guards & Invariants:**
  - For `DRIVER`: verifies live `Driver` (`status` not `SUSPENDED`/`ARCHIVED`, `archivedAt === null`) and `User.status === 'ACTIVE'` (`403 DRIVER_ACCOUNT_NOT_ACTIVE`), plus `OwnershipService.assertDriverOwns(user, trip.driverId, { allowAdmin: false })`.
  - Acquires strict global lock order `trips -> bookings -> payments`.
  - Rejects non-payable bookings (`CANCELLED`/`EXPIRED`/`COMPLETED`/`REJECTED` -> `409 BOOKING_NOT_PAYABLE`) and already-settled bookings (`409 PAYMENT_ALREADY_SETTLED`).
  - Enforces exact integer-piaster equality (`collectedAmount === booking.totalAmount`, else `400 PAYMENT_AMOUNT_MISMATCH`).
  - Settles existing `UNPAID`/`PENDING` cash payment (or creates a new `CASH` `PAID` payment), records `collectedByUserId`, `collectedAt`, `receiptReference`, `PaymentTransaction` (`CASH_COLLECTED`), updates `Booking.paymentStatus = PAID` (and confirms `PENDING`/`AWAITING_APPROVAL` bookings), logs `PAYMENT_CASH_COLLECTED`, and emits post-commit realtime + notification hooks.

---

## 6. Refund State Machine & Error Normalization

- **Refunds (`POST /api/v1/admin/payments/:paymentId/refund`):**
  - `@Roles(ADMIN)` + `payments:manage`.
  - Locks `bookings -> payments`. Requires `payment.status` in `['PAID', 'PARTIALLY_REFUNDED']` (`409 INVALID_STATE_TRANSITION` otherwise) and `0 < requestedPiasters <= (amountPiasters - refundedPiasters)` (`400 PAYMENT_VALIDATION_ERROR` if `<= 0`; `409 REFUND_EXCEEDS_PAID_AMOUNT` if exceeded).
  - For `ONLINE` payments where `provider.refundPayment` is implemented, invokes gateway refund and maps `PaymentDomainError` deterministically (`503`, `502`, `422`, etc.).
  - Creates `Refund` row (`PENDING` or `SUCCEEDED`), increments `Payment.refundedAmount`, transitions `Payment.status` & `Booking.paymentStatus` via `assertPaymentTransition` (`PAID -> PARTIALLY_REFUNDED -> REFUNDED` or `PAID -> REFUNDED`), writes `PaymentTransaction` (`REFUND_PROCESSED`) + `AuditLog` (`PAYMENT_REFUNDED`), and sends post-commit `booking.updated` + customer refund notification.

- **Canonical `PaymentErrorCode` Mapping (`apps/api/src/modules/payments/payments.types.ts`):**
  - `PAYMENT_PROVIDER_UNCONFIGURED` (`503`)
  - `PAYMENT_PROVIDER_UNAVAILABLE` (`503`)
  - `PAYMENT_AUTH_FAILED` (`502`)
  - `PAYMENT_VALIDATION_ERROR` (`400`)
  - `PAYMENT_INVALID_WALLET_NUMBER` (`422`)
  - `PAYMENT_AMOUNT_OUT_OF_RANGE` (`422`)
  - `PAYMENT_DECLINED` (`422`)
  - `PAYMENT_DUPLICATE_ORDER` (`409`)
  - `PAYMENT_EXPIRED` (`410`)
  - `PAYMENT_CANCELLED` (`409`)
  - `PAYMENT_AMOUNT_MISMATCH` (`409` / `400` on cash)
  - `PAYMENT_RECONCILIATION_REQUIRED` (`409`)
  - `PAYMENT_WEBHOOK_INVALID` (`401` / `400` on missing raw body)
  - `REFUND_EXCEEDS_PAID_AMOUNT` (`409`)
