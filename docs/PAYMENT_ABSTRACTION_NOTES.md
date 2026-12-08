# Payment Abstraction Notes & Reusable Gateway Patterns

**Document Purpose:** Define the provider-agnostic `PaymentProvider` (`CashPaymentProvider` + pluggable `OnlinePaymentProvider`) architecture for `packages/shared` (Task 1.2) and `apps/api/src/modules/payments/` (Phase 4), cleanly extracting verified architectural patterns from inspected Egyptian gateway documentation without coupling to or adopting Sha7nawy (or any single gateway).

---

## 1. Source Audit & Non-Coupling Rule

- **Inspected Local References:**
  - `C:/Users/w.i/Downloads/Sha7nawy-Gate-Payment-API.postman_collection.json`
  - `C:/Users/w.i/Downloads/Sha7nawy-Gate-Payment-API-v2.postman_collection.json`
- **What Was Observed in Those Collections:**
  - Two distinct checkout modalities in the same gateway: direct mobile-wallet initiation + explicit confirmation (`POST /api/v2/payment/create` + `POST /api/v2/payment/confirm` for `vf_cash`, `or_cash`, `et_cash` with USSD/app instructions) and hosted payment link / invoice creation + cancellation (`POST /api/v2/payment-link/create`, `GET /api/v2/payment-link/info/{token|order_id}`, `POST /api/v2/payment-link/cancel`).
  - Mandatory merchant `order_id` idempotency requirement in v2 (`SH-4010` when omitted).
  - Split credentials: an initiation key (`public_key`) vs a server-only inquiry & signing key (`secret_key`).
  - Security webhook headers: event name (`X-*-Event`), raw-payload `HMAC-SHA256` signature (`X-*-Signature-256`), unique delivery UUID (`X-*-Delivery`), ISO timestamp (`X-*-Timestamp`), `currency: "EGP"`, `amount`, `order_id`, `reference`, `transaction_id`, `provider_transaction_id`.
  - Structured error codes (`SH-4001/4002` auth, `SH-4010` validation, `SH-4021` invalid phone, `SH-4022` invalid amount).
- **Non-Coupling Rule:**
  - Neither `Sha7nawy` names, `SH-*` error codes, `X-Sha7nawy-*` headers, nor Sha7nawy endpoints appear in `packages/shared`, `apps/api` domain entities, Prisma schema, or `apps/web` components.
  - All gateway-specific details stay inside a dedicated future adapter (`Sha7nawyAdapter`, `PaymobAdapter`, `FawryAdapter`, `TapAdapter`, `StripeAdapter`) implementing `OnlinePaymentProvider`.
  - **Security Correction vs Collection Sample:** Even when a gateway documents an initiation key as a "Public Key", all `createIntent` and `confirmIntent` requests in this platform MUST originate from `apps/api` (never directly from browser JavaScript), keeping merchant credentials, `order_id` generation, and `EGP` amount calculation strictly server-controlled.

---

## 2. Canonical Payment Intent Discriminated Union

Every `PaymentProvider.createIntent(...)` returns a normalized discriminated union consumed uniformly by the API and Mobile Checkout UI:

```ts
export type PaymentChannel = 'CASH' | 'ONLINE';

export type PaymentNextAction =
  | {
      type: 'CASH_COLLECTION_PENDING';
      expectedAmount: string; // Decimal string in EGP, e.g. "150.00"
      currency: 'EGP';
      collectorRoles: Array<'DRIVER' | 'ADMIN'>;
    }
  | {
      type: 'HOSTED_LINK';
      paymentUrl: string;
      providerToken: string;
      expiresAtUtc: string; // ISO-8601 UTC
      allowedMethods: string[]; // Provider-neutral labels or normalized method keys
      supportsCancel: boolean;
    }
  | {
      type: 'DIRECT_WALLET_CONFIRM';
      providerReference: string;
      walletMsisdnMasked: string; // e.g. "010****5678"
      walletNetwork: 'VODAFONE_CASH' | 'ORANGE_CASH' | 'ETISALAT_CASH' | 'INSTAPAY' | 'OTHER';
      requiresExplicitConfirm: boolean;
      confirmMethod: 'SERVER_CONFIRM_CALL' | 'WEBHOOK_ASYNC';
      instructionsAr: string;
      instructionsEn: string;
      ttlSeconds: number;
      expiresAtUtc: string;
    }
  | {
      type: 'REDIRECT';
      redirectUrl: string;
      httpMethod: 'GET' | 'POST';
      formFields?: Record<string, string>;
      expiresAtUtc: string;
    };

export interface NormalizedPaymentIntent {
  paymentId: string;
  bookingId: string;
  merchantOrderId: string; // External idempotency order reference
  providerKey: string;     // 'cash' | 'paymob' | 'fawry' | 'mock_online' | etc.
  providerReference?: string | null;
  amount: string;          // Exact Decimal(12, 2) string, e.g. "250.00"
  currency: 'EGP';
  status: 'PENDING' | 'PAID' | 'FAILED'; // Intent attempt outcome (maps into PaymentStatus: UNPAID | PENDING | PAID | FAILED | PARTIALLY_REFUNDED | REFUNDED)
  nextAction: PaymentNextAction;
}
```

### Canonical `PaymentStatus` vs Provider Intent States
- **Domain `PaymentStatus` (`packages/shared` & Prisma):** Strictly `UNPAID | PENDING | PAID | FAILED | PARTIALLY_REFUNDED | REFUNDED` (`ARCHITECTURE.md` & `DECISIONS_APPROVED.md`).
- **Gateway State Mapping:** `NormalizedPaymentIntent.status` (`'PENDING' | 'PAID' | 'FAILED'`) represents a single initiation/confirm attempt's immediate result. External gateway link/order cancellation (`'CANCELLED'` at the gateway or `cancelIntent()`) maps to domain `PaymentStatus = 'FAILED'` (recording `'CANCELLED'` as the `PaymentTransaction` audit reason), never adding `'CANCELLED'` to `PaymentStatus`.

### UI Rendering Contract by `nextAction.type`
- `CASH_COLLECTION_PENDING`: Shows exact `EGP` amount due to the assigned Driver at pickup/boarding; Driver records collection in Driver Portal (`Payment Collection` screen).
- `HOSTED_LINK` / `REDIRECT`: Opens external gateway checkout (or submits POST form) with `success_url` / `fail_url` pointing back to `/bookings/[id]/payment-return`. Upon return, the frontend shows a verification spinner and polls `GET /api/v1/bookings/:id/payment-status`—never treating URL params as proof of payment.
- `DIRECT_WALLET_CONFIRM`: Shows localized USSD/wallet-app approval instructions (`instructionsAr`) and countdown (`ttlSeconds`). If `requiresExplicitConfirm === true` and `confirmMethod === 'SERVER_CONFIRM_CALL'`, displays a `"تأكيد الدفع بعد الموافقة"` action button triggering `POST /api/v1/payments/:id/confirm` on the backend; otherwise relies on webhook + background inquiry polling.

---

## 3. Mandatory External `order_id` Idempotency & Deduplication

Mobile networks on highways drop packets and users double-tap pay buttons. The abstraction enforces three nested idempotency layers:

1. **Client-to-API Request Idempotency (`Idempotency-Key` Header):**
   - `POST /api/v1/bookings/:id/payments` requires an `Idempotency-Key` UUID header persisted in `IdempotencyRecord` scoped to `(userId, endpoint, key, payloadHash)`.
   - Retrying the same key with the same payload returns the already-created `NormalizedPaymentIntent` without invoking the external gateway a second time.
   - Reusing the same key with a different payload/amount fails with `422` / `409`.
2. **Platform-to-Gateway External `merchantOrderId` (`order_id`):**
   - Generated deterministically by the backend per payment attempt (e.g., `SFP-${bookingShortCode}-${attemptSeq}`, stored uniquely on `Payment.merchantOrderId`) and passed to the adapter as mandatory `merchantOrderId`.
   - Gateways that enforce `order_id` uniqueness reject duplicate external creation cleanly rather than double-charging.
   - Server **never** accepts `amount` or `currency` from the client when initiating payment; `PaymentsModule` reads the locked `Booking.totalAmount` (`Decimal(12, 2)`) and `SystemSetting.currency` (`EGP`) directly from PostgreSQL.
3. **Transaction & Delivery Uniqueness in PostgreSQL:**
   - Unique index on `(providerKey, providerTransactionId)` (where non-null) in `PaymentTransaction` prevents a gateway transaction from crediting a booking twice.
   - Unique index on `(providerKey, deliveryId)` in `PaymentWebhookDelivery` (or equivalent dedupe table) guarantees repeated webhook deliveries are safely ignored idempotently.

---

## 4. Webhook Verification, Anti-Replay & Server Inquiry Fallback

### 4.1 Raw-Body HMAC-SHA256 Signature Verification
- The webhook controller (`/api/v1/webhooks/payments/:providerKey`) MUST mount with raw request buffer capture enabled (NestJS `rawBody: true`, preserving exact wire bytes before JSON parsing or key-reordering).
- Signature verification inside `OnlinePaymentProvider.verifyAndParseWebhook(...)`:
  1. Extract signature header (normalized lowercase) and strip any optional algorithm prefix (`sha256=`) if the adapter specifies one.
  2. Compute `crypto.createHmac('sha256', serverSecret).update(rawBodyBuffer).digest()` (or exact hex/base64 buffer matching provider spec).
  3. Reject immediately if header is missing, non-hex/malformed, or byte length differs from computed digest.
  4. Compare digests solely with `crypto.timingSafeEqual(expectedBuf, receivedBuf)` to prevent timing side-channels.
  5. Reject unauthenticated or failed-signature requests with `401 Unauthorized` and log a sanitized security audit event (never log raw secrets or full sensitive customer PII).

### 4.2 Anti-Replay Guards (Delivery UUID + Timestamp Window)
- **Delivery ID Deduplication:** Extract provider delivery ID (`deliveryId`, e.g., UUID header or deterministic event+tx hash if provider lacks delivery header). Attempt insert into `PaymentWebhookDelivery` inside DB transaction; if unique violation occurs, return `200 OK` (`status: 'ALREADY_PROCESSED'`) without mutating `Payment` or `Booking`.
- **Timestamp Skew Window:** Parse webhook event timestamp (`timestamp` header or body timestamp, normalized to UTC). Reject events older than configurable max skew (`WEBHOOK_MAX_AGE_SECONDS`, default `300s`) or unreasonably in the future (`> nowUtc + 120s`)—triggering an asynchronous server-side status inquiry instead of blindly trusting a stale replayed webhook.

### 4.3 Authoritative Verification Checklist & Server Status Inquiry Fallback
Before `PaymentsModule` transitions any `Payment` from `UNPAID` / `PENDING` to `PAID` (and optionally confirms an awaiting `Booking`):

1. **Source Trust:** Verified via valid HMAC webhook OR authenticated server-to-server `adapter.fetchPaymentStatus(...)` using the server-only secret key.
2. **Row Lock:** Lock target `Payment` and `Booking` rows inside `prisma.$transaction` (`SELECT ... FOR UPDATE`).
3. **Reference Match:** `merchantOrderId` (or `providerReference`) matches the locked `Payment` record.
4. **Currency Check:** Normalized uppercase `currency === payment.currency` (`EGP`). Mismatch marks transaction as flagged anomaly, alerts Admin, and refuses `PAID` transition.
5. **Exact Decimal Amount Check:** `new Decimal(receivedAmount).equals(payment.expectedAmount)`. Rejects any discrepancy (partial/tampered amount) without floating-point rounding drift.
6. **Valid Transition Guard:** Only `UNPAID` or `PENDING` (or a failed retry re-initiated into `PENDING`) may transition to `PAID`; terminal/settled `PaymentStatus` states (`PAID`, `PARTIALLY_REFUNDED`, `REFUNDED`) remain immutable for payment settlement (unexpected late gateway capture on an already `EXPIRED`/`CANCELLED` booking logs a `LATE_PAYMENT_NEEDS_RECONCILIATION` Admin alert rather than silently overbooking released seats!).

**Fallback Reconciliation:**
- When a customer returns to `success_url` / `fail_url`, when a `PENDING` online payment nears `holdExpiresAt`, or when a webhook timestamp fails skew validation, `PaymentsModule` calls `adapter.fetchPaymentStatus({ merchantOrderId, providerReference })` using the server-only secret credential and applies the identical 6-step verification checklist.

---

## 5. Unified Error-Code Normalization

Adapters translate raw HTTP errors and provider codes (such as Sha7nawy's `SH-4001/4002`, `SH-4010`, `SH-4021`, `SH-4022`) into canonical `PaymentErrorCode` values in `@smart-fleet/shared`:

| Canonical `PaymentErrorCode` | Example Gateway Causes | HTTP Status | Customer / Operator UX Behavior |
|---|---|---|---|
| `PAYMENT_AUTH_FAILED` | Invalid/expired merchant key (`SH-4001`, `SH-4002`) | `502` | Generic Arabic error to customer (`تعذر بدء الدفع الإلكتروني حالياً`); critical alert to Admin & `AuditLog` (never leak key data). |
| `PAYMENT_VALIDATION_ERROR` | Missing `order_id` or malformed payload (`SH-4010`) | `400` / `422` | Field-level Arabic guidance if user-fixable; internal error log if server payload bug. |
| `PAYMENT_INVALID_WALLET_NUMBER` | Wallet phone invalid (`SH-4021`) | `422` | Inline field error on Egyptian MSISDN input (`يرجى إدخال رقم محفظة مصري صحيح يبدأ بـ 010 أو 011 أو 012 أو 015`). |
| `PAYMENT_AMOUNT_OUT_OF_RANGE` | Below gateway minimum or above limit (`SH-4022`) | `422` | Display exact `EGP` bounds or suggest Cash / alternate method. |
| `PAYMENT_DUPLICATE_ORDER` | Reused `merchantOrderId` | `409` | Reconcile existing intent via `fetchPaymentStatus` or issue new attempt ID cleanly. |
| `PAYMENT_DECLINED` | Customer rejected push / insufficient wallet balance | `402` / `422` | Transition attempt to `FAILED`, keep booking hold open while TTL remains, offer retry or switch to Cash. |
| `PAYMENT_EXPIRED` | Hosted link or wallet prompt TTL elapsed | `410` / `408` | Mark attempt `FAILED`; allow new intent if booking hold hasn't expired. |
| `PAYMENT_CANCELLED` | Admin/system cancelled payment link | `409` | Mark attempt `FAILED`; reflect state cleanly. |
| `PAYMENT_WEBHOOK_INVALID` | Bad HMAC signature, malformed timestamp, amount/currency mismatch | `401` / `400` | Reject webhook, keep `Payment` untouched, write `AuditLog` security event. |
| `PAYMENT_PROVIDER_UNAVAILABLE` | Timeout / `5xx` / circuit open | `503` | Retry-safe prompt (`خدمة الدفع غير متاحة مؤقتاً، يمكنك المحاولة مجدداً أو اختيار الدفع نقداً`). |

---

## 6. Adapter Contract Summary (For `@smart-fleet/shared` & `PaymentsModule`)

```ts
export interface CreateOnlinePaymentInput {
  paymentId: string;
  bookingId: string;
  merchantOrderId: string;
  amount: string; // Decimal(12, 2) string
  currency: 'EGP';
  preferredMethod?: string; // e.g. 'wallet' | 'card' | 'hosted'
  walletPhone?: string;     // Validated 01[0125]xxxxxxxx when wallet direct flow
  customerName: string;
  customerEmail?: string | null;
  customerPhone?: string | null;
  descriptionAr: string;
  successReturnUrl: string;
  failReturnUrl: string;
  webhookCallbackUrl: string;
  expiresAtUtc: Date;
  metadata?: Record<string, string>;
}

export interface VerifiedWebhookResult {
  deliveryId: string;
  eventType: 'PAYMENT_SUCCEEDED' | 'PAYMENT_FAILED' | 'PAYMENT_CANCELLED' | 'REFUND_SUCCEEDED' | 'IGNORED';
  eventTimestampUtc: Date;
  merchantOrderId: string;
  providerReference?: string | null;
  providerTransactionId?: string | null;
  amount: string; // Decimal string
  currency: string;
  rawStatus: string;
}

export interface OnlinePaymentProvider {
  readonly providerKey: string;
  readonly supportedIntentTypes: Array<Exclude<PaymentNextAction['type'], 'CASH_COLLECTION_PENDING'>>;
  createIntent(input: CreateOnlinePaymentInput): Promise<NormalizedPaymentIntent>;
  confirmIntent?(input: { merchantOrderId: string; providerReference: string }): Promise<NormalizedPaymentIntent>;
  cancelIntent?(input: { merchantOrderId: string; providerReference?: string }): Promise<{ cancelled: boolean }>;
  fetchPaymentStatus(input: { merchantOrderId: string; providerReference?: string }): Promise<{
    providerStatus: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED'; // PaymentsModule maps 'CANCELLED' -> domain PaymentStatus 'FAILED'
    amount: string;
    currency: string;
    providerTransactionId?: string | null;
    providerReference?: string | null;
  }>;
  verifyAndParseWebhook(input: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer;
  }): Promise<VerifiedWebhookResult>;
  refundPayment?(input: {
    providerTransactionId: string;
    merchantOrderId: string;
    amount: string;
    currency: 'EGP';
    reason: string;
  }): Promise<{ refundReference: string; status: 'PENDING' | 'SUCCEEDED' | 'FAILED' }>;
}
```

### Normalization Rules for Dates & Numbers at Adapter Edge
- Adapter implementations MUST convert any naive local datetime strings (e.g., `"YYYY-MM-DD HH:mm:ss"` in Cairo time) explicitly from `Africa/Cairo` to UTC `Date` upon ingress, and format outbound gateway expiry strings in the gateway's documented timezone.
- All monetary amounts returned by adapters MUST be normalized to two-decimal strings (`"150.00"`) via `Decimal` rather than JavaScript `number` arithmetic.
