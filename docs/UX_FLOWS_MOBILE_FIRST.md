# Mobile-First RTL UX Architecture & Flows

**Date:** 2026-12-08  
**Phase:** Phase 1 (Screen-by-Screen & Component State Specification)  
**Design Target:** Mobile-first (`320px`–`430px` primary, `dir="rtl"`, `lang="ar"`) expanding seamlessly across `768px`, `1024px`, `1280px`, and `1440px`.

---

## 1. Responsive Breakpoint & Viewport Discipline

| Viewport Tier | Tested Widths | Primary Use | Layout Contract |
|---|---|---|---|
| **Compact Mobile** | `320px`, `360px`, `375px` | Small Android & iPhone SE | Single-column flow, `16px` inline gutters, `scrollWidth <= clientWidth` strictly enforced, `>= 44px` tap targets (`gap >= 8px`), stacked card actions. |
| **Standard/Large Mobile** | `390px`, `414px`, `430px` | Primary Customer & Driver target | Full-bleed `100dvh` map + 3-snap `BottomSheet` (Customer), 4-tab `DriverBottomNav` (Driver). |
| **Tablet / Foldable** | `768px` | Dispatch tablet / split mobile | Side-by-side map + anchored `400px` inline-start panel (Customer); mobile drawer remains toggleable (Admin). |
| **Desktop Operations** | `1024px`, `1280px`, `1440px` | Admin control room & desktop booking | Persistent collapsible RTL sidebar (`256px`/`72px`) + fluid workspace capped at `1440px–1600px` with multi-column `@container` tables. |

### Mobile System-UI & Keyboard Safety Rules
- Use `dvh`/`svh` rather than brittle `100vh` so mobile browser URL bars never clip sticky CTAs or bottom navs.
- Fixed bottom bars apply `padding-block-end: max(12px, env(safe-area-inset-bottom))`; scroll containers apply matching `scroll-padding-bottom` (`WCAG 2.4.11`).
- Virtual keyboard focus: inputs use `font-size: max(1rem, 1em)` (`>= 16px`) to avoid iOS zoom; when virtual keyboard opens (`visualViewport` height drops), non-essential bottom sticky chrome hides or yields cleanly so the focused input and submit button stay visible.

---

## 2. Customer Mobile-First Journey (10-Step End-to-End Flow)

```
[1. Public Entry & Search] ──▶ [2. Pickup (Manual/Map/Geo)] ──▶ [3. Destination + Seat/Full-Vehicle]
         │
         ▼
[4. Map + 3-Snap BottomSheet / List Toggle] ──▶ [5. Vehicle Comparison + GPS Freshness]
         │
         ▼
[6. Capacity Summary & 10-Min Hold Notice] ──▶ [7. Fixed Confirm OR Flexible Approval Request]
         │
         ▼
[8. Payment Choice (Cash / Online Intent)] ──▶ [9. Live Tracking + Offline Drafts] ──▶ [10. History & Cancellation]
```

### Step 1: Public Concise Entry & Fast Search (`/`)
- **Top Bar (`56px`):** Admin-configured Company Logo + Name (`SystemSetting`), quiet `تسجيل الدخول` text link (`حجوزاتي` when signed in), zero cluttered marketing menus.
- **Restrained Hero Intro Band:** Brief 1-sentence value statement + primary transit map/corridor visual. Optional GSAP + Lenis entrance runs **only** here under `prefers-reduced-motion: no-preference` and **never** delays or overlays the booking search card, which sits immediately usable above/within the first mobile viewport (`320px–430px`).
- **Quick Search Trigger (`<search>`):** Opens or focuses Pickup -> Destination -> Mode (`مقعد` / `مركبة كاملة`) -> `بحث عن الرحلات`.

### Step 2: Pickup Location Selection (Manual + Map Pin + Optional Geolocation)
- **Three Equal Paths (No Forced GPS Prompt):**
  1. **Manual Text Search:** Autocomplete over Egyptian districts, stops, and addresses (with Google Places when key present, or local `RouteStop` + city stop fallback).
  2. **Map Pin Crosshair:** Interactive pan-and-drop pin on the full-screen map (`2d-panning`, center pin snaps coordinates and reverse-geocodes).
  3. **Optional Geolocation Button (`تحديد موقعي الحالي`):** Triggered **strictly** on explicit user tap. Handles `PERMISSION_DENIED`, `TIMEOUT`, and `POSITION_UNAVAILABLE` with calm inline guidance directing back to manual search or map pin—never blocking booking.

### Step 3: Destination, Schedule & Booking Mode (`SEAT` vs `FULL_VEHICLE`)
- **Destination Selector:** Stop list (filtered smoothly for Fixed Routes) or custom point (for Flexible Trips).
- **Schedule Selector:** `الآن / اليوم` or scheduled date/time formatted in `Africa/Cairo` with Western digits.
- **Booking Type Radio (`<fieldset>`):**
  - `حجز مقعد / مقاعد` (`SEAT`): reveals accessible `-` / `+` stepper (`44x44px` buttons, `1`..vehicle max seats).
  - `حجز مركبة كاملة` (`FULL_VEHICLE`): hides seat count, explains exclusive vehicle occupancy, disables incompatible partial-seat trips automatically.

### Step 4: Interactive Map, Map/List Toggle & Draggable 3-Snap `BottomSheet`
- **Mobile Layout (`< 768px`):**
  - Full-bleed interactive map (`100dvh`) displaying pickup/destination markers, Fixed Route polylines, and `LIVE` (and `STALE` if configured) vehicle markers.
  - Floating top pill bar: concise route summary (`المعادي ← التجمع الخامس`) + `تعديل` button + **one-tap `القائمة` / `الخريطة` toggle button**.
  - Draggable `BottomSheet` anchored to bottom with 3 snaps:
    - `peek` (~28% height): shows match count + top recommended vehicle summary.
    - `half` (~55% height, default after search): shows scrollable comparison cards while keeping map corridor visible.
    - `full` (~90dvh): expanded list view (same state when user taps `القائمة`).
  - Accessible drag handle `<button>` supports drag, single-tap snap cycling, and ArrowUp/ArrowDown keyboard control.
- **Tablet/Desktop (`>= 768px`):** Anchored `400px`–`440px` `inline-start` (right-hand) scrollable results rail next to the live map.

### Step 5: Vehicle & Trip Comparison Cards with Mandatory GPS Freshness Honesty
Each match card shows **only** scannable operational facts (zero filler text):
1. **Trip Mode Tag:** `خط ثابت` (`FIXED_ROUTE`) or `رحلة مرنة` (`FLEXIBLE_TRIP`).
2. **Route / Vehicle Summary:** Route name or vehicle model + masked/short plate in `<bdi>` (`IBM Plex Mono`).
3. **ETA & Detour:** Road ETA in minutes (`خلال 12 دقيقة`); explicitly tagged `تقديري` whenever `etaSource === 'ESTIMATED_FALLBACK'` (Google Maps server key absent/degraded).
4. **Capacity:** `متاح 4 مقاعد` (for `SEAT`) or `مركبة كاملة متاحة` (for `FULL_VEHICLE`).
5. **Fare (`Decimal(12, 2)`):** Clear `EGP` amount (`145.00 ج.م` in `tabular-nums`).
6. **Mandatory GPS Freshness & Timestamp (`FreshnessBadge`):**
   - `LIVE`: Green dot + `مباشر` + `آخر تحديث منذ 14 ثانية`.
   - `STALE` (only if Admin `SystemSetting` permits display with penalty): Amber badge + `تحديث متأخر` + `آخر تحديث منذ 4 دقائق` + clear caution note.
   - **Hard Exclusion Rule:** Vehicles with `OFFLINE`, `UNKNOWN`, `CAPACITY_FULL`, or `VEHICLE_FULL_BOOKED` are **never** rendered as bookable options. If a vehicle transitions to `OFFLINE` or `FULL` via Socket.IO while the user views results, its card immediately marks `غير متاح الآن` and disables its action button with a one-tap `"عرض البدائل"` refresh.

### Step 6: Booking Summary & Temporary Hold Confirmation (`/book/confirm`)
- Displays exact pickup, destination, departure time (`Africa/Cairo`), booking type (`SEAT` x `N` or `FULL_VEHICLE`), breakdown of fare in `EGP`, cancellation policy cutoff, and optional pickup note `<textarea>`.
- Explicit Hold Notice: `يتم حجز المقاعد مؤقتاً لمدة 10 دقائق لإتمام الدفع أو الموافقة` (reflecting `SystemSetting.holdTtlSeconds`).
- Sticky Bottom Bar (`BookingStickyCta`): Total in `EGP` + primary `48px` submit button (sends `Idempotency-Key` UUID header).

### Step 7: Fixed Auto-Confirmation vs Flexible Approval Request + Race Recovery
- **Path A — Fixed Route (`FIXED_ROUTE`):**
  - Backend acquires `SELECT ... FOR UPDATE` trip lock, checks seat/full-vehicle mutual exclusion, creates `PENDING` hold (`holdExpiresAt`), and advances to **Step 8 (Payment)**.
  - **Concurrency `409 Conflict` Handling:** If the final seat or vehicle was claimed milliseconds earlier, shows clear inline alert (`عذراً، تم حجز آخر مقعد متاح للتو`) with a single `تحديث المركبات المتاحة` button returning to Step 4 preserving search inputs.
- **Path B — Flexible Trip (`FLEXIBLE_TRIP`):**
  - Customer optionally pre-selects preferred payment channel (`CASH` or `ONLINE`) or defers choice until approval, and submits the request. Backend creates `Booking` (`BookingStatus = AWAITING_APPROVAL`, `PaymentStatus = UNPAID`) + `TripRequest` (`OPEN`, `expiresAt`).
  - Customer sees **Live Request Waiting Screen** (`/bookings/[id]/pending-approval`) with countdown timer (`tabular-nums`), Socket.IO status updates (plus polling fallback), and safe `إلغاء الطلب` button (`<dialog>` confirm).
  - Upon Driver or Admin atomic acceptance (`UPDATE ... WHERE status = 'OPEN'`):
    - If `CASH` was pre-selected (or confirmed), `BookingStatus` transitions directly to `CONFIRMED` with `PaymentStatus = UNPAID` (due to assigned Driver on boarding / Step 8 `Payment Collection`), advancing to Step 9 tracking.
    - Otherwise (for `ONLINE` or deferred payment selection), `BookingStatus` transitions to `PENDING` with a temporary payment hold (`holdExpiresAt`, default `10 minutes` / `600s`) and routes to **Step 8 (Payment)** (`PaymentStatus`: `UNPAID -> PENDING -> PAID`, then `BookingStatus -> CONFIRMED`).
  - If expired/rejected (`EXPIRED` / `REJECTED`), displays clear status + one-tap `البحث عن مركبة أخرى`.

### Step 8: Payment Selection & Verification (`/bookings/[id]/pay`)
- Radio group (`<fieldset>`, active when `BookingStatus = PENDING` and `PaymentStatus` is `UNPAID`/`FAILED`):
  - **Cash (`CASH`):** `الدفع نقداً للسائق` — explains exact amount (`EGP`) collected upon boarding; confirming transitions `BookingStatus = CONFIRMED` with `PaymentStatus = UNPAID` (due on trip).
  - **Online (`ONLINE`, shown when active `OnlinePaymentProvider` configured):** Dynamically renders based on `NormalizedPaymentIntent.nextAction.type`:
    - `DIRECT_WALLET_CONFIRM`: Egyptian MSISDN input (`dir="ltr"`, `text-align: end`, validated `01[0125]xxxxxxxx`), clear Arabic USSD/app instructions (`instructionsAr`), countdown timer (`ttlSeconds`), and `تأكيد الدفع` trigger when `requiresExplicitConfirm === true`.
    - `HOSTED_LINK` / `REDIRECT`: Opens gateway URL cleanly; return route `/bookings/[id]/payment-return` displays verification spinner and polls `GET /api/v1/bookings/:id/payment-status`—**never** trusting query params (`?status=paid`) as confirmation.
    - Error recovery: Failed/expired online attempt preserves remaining booking hold TTL so customer can retry or switch to `CASH`.

### Step 9: Live Trip Tracking & Offline Draft Preservation (`/bookings/[id]/track`)
- **Live Tracking View:** Real-time Socket.IO map showing assigned vehicle marker, route corridor, `FreshnessBadge`, trip milestone stepper (`تم تعيين السائق ← جاهز للانطلاق ← في الطريق ← وصلت` filling from right in RTL), vehicle plate (`<bdi>`), driver name & masked/operational contact action (`tel:`).
- **Reconnect Resilience:** On network drop, displays `ConnectionBanner` (`انقطع الاتصال اللحظي — جارٍ إعادة المزامنة`) and fetches full snapshot upon Socket.IO reconnect without full-page reload.
- **Offline Draft Preservation:** Unsubmitted booking form state (pickup, destination, bookingType, passengerCount, notes, timestamp) persists in `localStorage` (scoped and expired cleanly after 30 minutes) so transient cellular drops never erase customer input.

### Step 10: Booking History & Policy-Based Cancellation (`/bookings`)
- Mobile-first vertical card list grouped by tabs (`القادمة`, `السابقة`, `الملغاة`).
- Each card explicitly separates `BookingStatus` pill and `PaymentStatus` pill (e.g., `مؤكد` + `بانتظار الدفع النقدي`).
- Cancellation opens native `<dialog>` showing exact policy eligibility (`إلغاء مجاني` vs `رسوم إلغاء حسب التوقيت` vs `تعذر الإلغاء بعد بدء الرحلة`) with safe `تراجع` button (`autofocus`) and destructive `تأكيد الإلغاء`.

---

## 3. Driver Portal — Mobile-Primary Architecture (`/driver/*`, All 11 Screens)

Designed strictly for `320px`–`430px` mobile screens with one-handed thumb reach (`>= 44px` bottom nav targets, `48px–56px` primary action buttons, **zero desktop data tables**).

### Driver Shell & 4-Tab Fixed Bottom Navigation (`DriverBottomNav`)
- **Top Compact Header (`56px`):** Current screen title (`h1`), live GPS/Socket signal indicator dot, quick-access Bell icon linking to **Notifications** (`/driver/notifications`) with unread badge, and canonical `ArrowLeft` back button carrying `.icon-directional` (mirrored right via CSS `[dir="rtl"] .icon-directional { transform: scaleX(-1); }`, never manually swapped to `ArrowRight`) on drill-down screens.
- **4 Fixed Bottom Tabs (`min-block-size: 44px`, `safe-area-inset-bottom`):**
  1. `الرحلة` -> `/driver` (**Dashboard / Current Trip**)
  2. `الطلبات` -> `/driver/requests` (**Trip Requests**, live unread/open badge)
  3. `التحصيل` -> `/driver/payments` (**Payment Collection**)
  4. `حسابي` -> `/driver/profile` (**Profile** hub linking to **Assigned Vehicle**, **Trip History**, **Notifications**)

### Complete Matrix of All 11 Driver Screens

| # | Screen Name | Route | Primary Purpose & Key Mobile Components |
|---|---|---|---|
| **1** | **Login** | `/driver/login` | Clean operational sign-in (`dir="ltr"` phone/email field, password with `aria-pressed` unmask toggle, `48px` `تسجيل الدخول` button, inline error summary). |
| **2** | **Dashboard / Current Trip** | `/driver` | **Primary operational screen.** Shows active `Trip` card, route origin -> destination, Cairo departure time, `SEAT` / `FULL_VEHICLE` occupancy pill, RTL status stepper (`DRIVER_ASSIGNED -> READY -> IN_PROGRESS -> COMPLETED`), oversized `56px` primary thumb CTA (`تأكيد الجاهزية` -> `بدء الرحلة` -> `إنهاء الرحلة`), and 3 large quick-action tiles to open **Map Route View**, **Passenger List**, and **Assigned Vehicle**. If idle, shows calm empty state + shortcut to **Trip Requests**. |
| **3** | **Map Route View** | `/driver/trip/[id]/map` | Full-bleed route map showing next stop/pickup pin, vehicle position + `FreshnessBadge`, passenger pickup markers, next-stop summary strip, and external Google Maps navigation launch button (`فتح في خرائط جوجل`). |
| **4** | **Assigned Vehicle** | `/driver/vehicle` | Read-only card of current active `VehicleAssignment`: plate (`<bdi>` + mono), vehicle model/color, seat capacity, `GPSDevice` hardware status & last fix age (`FreshnessBadge`), assignment start timestamp. No edit rights (Admin manages assignments). |
| **5** | **Trip Requests** | `/driver/requests` | Real-time Socket.IO queue of `OPEN` Flexible `TripRequest` cards: pickup -> destination, requested `SEAT` count or `FULL_VEHICLE`, estimated `EGP` fare, live `expiresAt` countdown, oversized `48px` `قبول الطلب` + `تجاهل`. Concurrent `409 Conflict` (`تم قبول الطلب بواسطة سائق آخر`) removes the card immediately with a polite banner. |
| **6** | **Passenger List** | `/driver/trip/[id]/passengers` | Scannable vertical cards (NO tables): passenger name (`<bdi>`), `SEAT`/`FULL_VEHICLE` badge, pickup stop, tap-to-call (`tel:`), `PaymentStatus` badge (`مدفوع إلكترونياً` vs `نقدي — لم يُحصَّل`), boarding status toggle (`تم الصعود`), and drill-down to **Booking Details**. |
| **7** | **Booking Details** | `/driver/bookings/[id]` | Single-booking detail sheet/page: booking reference (`<bdi>`), passenger phone (`tel:`), pickup & dropoff addresses/pins, passenger notes, decoupled `BookingStatus` + `PaymentStatus`, and direct `تحصيل المبلغ النقدي` shortcut if `CASH` + unpaid. |
| **8** | **Payment Collection** | `/driver/payments` | Filter pills (`بانتظار التحصيل` / `تم التحصيل`) over assigned trip bookings only. Each unpaid `CASH` card shows exact `EGP` amount (`tabular-nums`) and `48px` `تأكيد استلام النقدية` button opening a confirmation `<dialog>` (`هل استلمت 150.00 ج.م نقداً من الراكب؟`). Recorded collections lock permanently to driver (immutable audit). |
| **9** | **Trip History** | `/driver/history` | Vertical list of completed/cancelled trips with Cairo date, route summary, passenger count, and total collected `EGP` cash; taps open read-only trip summary. |
| **10** | **Notifications** | `/driver/notifications` | Chronological operational alerts (`طلب رحلة جديد`, `حجز مؤكد على رحلتك`, `إلغاء راكب`, `انقطاع إشارة GPS`), `44px+` mark-read buttons, unread count synced with top bell. |
| **11** | **Profile** | `/driver/profile` | Driver name, phone, license status & expiry reminder, direct links to **Assigned Vehicle**, **Trip History**, and **Notifications**, high-contrast cabin theme toggle, live connection status, and `تسجيل الخروج` (`<dialog>` confirm if an active trip is `IN_PROGRESS`). |

---

## 4. Admin Responsive Operations Dashboard (`/admin/*`, All 19 Sections)

### Shell & Responsive Navigation (`AdminDrawerShell` + `ResponsiveDataView`)
- **Desktop (`>= 1024px`):** Collapsible right-hand RTL sidebar (`--bg-sidebar: #0F172A`, `256px` expanded / `72px` collapsed), grouped into 4 clear operational clusters with `24px` top spacing above group headers (`التشغيل المباشر`, `الأسطول والمسارات`, `المالية والعملاء`, `التكامل والنظام`), plus `60px` top utility bar showing current page title, live GPS health pill, and active Admin profile.
- **Mobile & Tablet (`< 1024px`):** Top bar hamburger opens the top-layer RTL swipeable `<dialog>` / `popover` drawer from the right (`inline-start`) edge (`320px–768px` clean with zero horizontal overflow).
- **Responsive Data Presentation (`ResponsiveDataView`):** Every tabular section below renders a semantic sticky-header `<table>` (`tabindex="0"`, `role="region"`) inside a `@container` (`inline-size`) wrapper that transforms automatically below `600px` container width into clean stacked mobile cards with `>= 44px` action buttons.

### Complete Matrix of All 19 Admin Sections

| # | Section | Route | Core Capabilities & Mobile Card Behavior |
|---|---|---|---|
| **1** | **Overview** | `/admin` | Varied-width dashboard: 4 compact stat cards (active trips, live vehicles vs stale/offline, open flexible requests, today's revenue in `EGP` with comparison vs yesterday—zero fake sparklines), live GPS outage alert banner, recent bookings + open requests quick triage list. |
| **2** | **Live Fleet Map** | `/admin/map` | Full-viewport dispatch map + collapsible filter panel (`LIVE` / `STALE` / `OFFLINE` / `UNKNOWN`, route overlay toggle), click vehicle -> inspector drawer/sheet showing plate, assigned driver, speed/heading, exact `recordedAt` / `receivedAt`, active trip, and outage alerts. |
| **3** | **Vehicles** | `/admin/vehicles` | Fleet table -> cards: plate (`<bdi>`), model, capacity, status (`ACTIVE` / `MAINTENANCE` / `ARCHIVED`), linked `GPSDevice`, current driver, create/edit `<dialog>` form, safe soft-archive (never hard-delete vehicles with trips). |
| **4** | **Drivers** | `/admin/drivers` | Driver registry strictly separate from `User` & `Vehicle`: license number/expiry, status, current assigned vehicle badge, transactional driver-to-vehicle swap modal preserving full `VehicleAssignment` history. |
| **5** | **Customers** | `/admin/customers` | Customer directory (`User` role `CUSTOMER`): phone/email, completed/cancelled bookings count, active holds, account active/suspended toggle (`AuditLog` recorded), drill-down to booking history. |
| **6** | **Routes** | `/admin/routes` | Fixed `Route` templates: origin -> destination, polyline preview, schedule days/times (`Africa/Cairo`), seat price & full-vehicle price (`EGP`), capacity, default vehicle/driver, active toggle, manual upcoming `Trip` generation trigger. |
| **7** | **Route Stops** | `/admin/route-stops` | Ordered `RouteStop` manager per selected Route: stop name, PostGIS lat/lng picker, sequence order with accessible Move Up / Move Down buttons (`>= 44px`), time offset minutes, pickup/dropoff flags. |
| **8** | **Trips** | `/admin/trips` | All `FIXED_ROUTE` & `FLEXIBLE_TRIP` instances (`SCHEDULED` -> `COMPLETED` / `CANCELLED`): status/date/type filters, occupancy bar (`SEAT` count vs `FULL_VEHICLE` lock), manual driver reassignment, operational cancel/override `<dialog>` with mandatory audit reason. |
| **9** | **Booking Management** | `/admin/bookings` | Searchable filterable bookings (`BookingStatus`, `PaymentStatus`, `BookingType`, date): shows decoupled booking vs payment pills, seat/vehicle allocation, `BookingStatusHistory` timeline drawer, Admin force-confirm/cancel actions (`AuditLog` tracked). |
| **10** | **Flexible Trip Requests** | `/admin/trip-requests` | Live dispatch console for `TripRequest` records (`OPEN` / `ACCEPTED` / `EXPIRED` / `REJECTED`): countdown to `expiresAt`, matching engine candidate inspection (including exclusion reasons like `GPS_OFFLINE` or `EXCESSIVE_DETOUR`), and Admin manual driver assignment (`SELECT ... FOR UPDATE`). |
| **11** | **Payments** | `/admin/payments` | Unified `CASH` + `ONLINE` ledger: `merchantOrderId`, `providerKey`, expected vs paid `Decimal(12,2)` `EGP`, collector identity (`DRIVER`/`ADMIN` for Cash), `PaymentTransaction` raw audit events, anomalous/late-webhook reconciliation queue, and Admin `Refund` initiation `<dialog>`. |
| **12** | **Pricing** | `/admin/pricing` | `PricingRule` editor (`EGP` `Decimal(12,2)`): base fare, per-km rate, full-vehicle rate/multiplier, minimum flexible fare, and cancellation fee cutoff tiers (`SystemSetting` sync). |
| **13** | **Notifications** | `/admin/notifications` | Operational alert feed (`GpsProviderOutage`, payment anomalies, expiring trip requests) + template/channel status logs (`In-App`, Socket.IO, extensible Email/WhatsApp/Push hooks). |
| **14** | **Reports** | `/admin/reports` | Date-range operational reporting (`Africa/Cairo`): 1 primary revenue/bookings trend chart (per `unslop` single-chart hierarchy) + semantic summary tables (seat vs full-vehicle share, cash vs online split, driver utilization, GPS `LIVE` uptime %) + CSV export. |
| **15** | **GPS Integration** | `/admin/gps-integration` | Active `GpsProviderAdapter` health panel (`mock` vs `itrack`), circuit breaker state (`CLOSED` / `OPEN` / `HALF_OPEN`), last successful sync & error code, `GPSDevice` IMEI-to-Vehicle mapping editor, `GpsProviderOutage` history, and freshness threshold sliders (`LIVE <= 60s`, `STALE <= 300s`). **Zero secrets exposed.** |
| **16** | **Payment Gateway Settings** | `/admin/payment-settings` | Enable/disable `CASH` & `ONLINE` checkout channels, select active `OnlinePaymentProvider`, view non-secret gateway mode (`sandbox`/`live`), copy webhook callback URL (`/api/v1/webhooks/payments/:provider`), verify env-injected key readiness status (`configured: true/false`—never rendering secret values). |
| **17** | **Roles & Permissions** | `/admin/roles` | RBAC permission matrix across `CUSTOMER`, `DRIVER`, `ADMIN` and fine-grained `Permission` capabilities (`RolesGuard` / `PermissionsGuard`), preventing lock-out edits on core Admin capabilities (`<dialog>` guard). |
| **18** | **System Settings** | `/admin/settings` | Runtime white-label & policy editor (`SystemSetting`): **Company Name**, **Logo upload/URL**, **Support Phone / Email / WhatsApp**, **Country / Currency (`EGP`) / Timezone (`Africa/Cairo`)**, **Seat Hold TTL (`600s`)**, **Cancellation Policy rules**, and **Matching Engine scoring weights**. |
| **19** | **Audit Logs** | `/admin/audit-logs` | Strictly read-only immutable `AuditLog` explorer: filter by actor, role, entity, action, date range; click row to inspect before/after JSON diff drawer, IP address, and trace ID (`<bdi>` mono). |

---

## 5. Shared Cross-Portal Empty, Loading, Error & Concurrency UX Rules

- **Loading (`SkeletonStates`):** Reserve exact card/row dimensions to eliminate CLS (`<= 0.1`), never showing spinner-only blank white screens on primary pages.
- **Empty States:** Always explain why empty (`لا توجد رحلات مطابقة لهذا المسار حالياً`) and offer one direct recovery button (`تعديل البحث` or `طلب رحلة مرنة`).
- **Concurrency & Validation Errors:** Never show raw HTTP codes (`500`, `409`, `SH-*`) or stack traces. Every recoverable conflict (`409` last seat taken / dual-driver request claimed) delivers plain Arabic explanation + immediate one-tap next action.
- **Real-Time Degraded Banner:** If Socket.IO disconnects, `ConnectionBanner` renders non-intrusively at the top of the workspace (`role="status"`), falls back gracefully to REST polling on critical waiting/tracking screens, and resynchronizes state cleanly upon reconnect.
