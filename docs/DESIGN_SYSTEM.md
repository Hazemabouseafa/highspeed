# Design System — Smart Transportation & Fleet Booking Platform

> [!NOTE]
> **Updated Identity (2026-12-12):** The original Navy/Steel palette (`#0B1E3B` / `#F4F7FC`) documented below was intentionally superseded by the **Honed Concrete & Transit Emerald** visual system (`#F4F5F3` / `#111413` / `#0D6B4F` light, `#0E1110` / `#22A87E` dark, `Noto Kufi Arabic` display on `/` + `IBM Plex Sans Arabic` + `IBM Plex Mono`) defined in [`docs/superpowers/specs/2026-12-12-manual-ops-redesign-design.md`](./superpowers/specs/2026-12-12-manual-ops-redesign-design.md).

**Date:** 2026-12-08 (Superseded 2026-12-12)  
**Phase:** Phase 1 (Authoritative Design Tokens, RTL Typography & UI Primitives Spec)  
**Downstream Consumers:** `packages/config` & `packages/shared` (Task 1.2), `apps/web` (Task 1.3 & Phase 5), Playwright RTL QA (Phase 6).

---

## 1. Visual World, Tone & Direction

Derived from the product's operational domain rather than generic SaaS templates (per `unslop` Direction & `impeccable` Mode Operate / Craft Floor):

- **Product:** منصة إدارة وحجز أسطول نقل ذكي في مصر (رحلات خطوط ثابتة ورحلات مرنة، حجز مقعد أو مركبة كاملة، تتبع GPS لحظي، بوابات مستقلة للعميل والسائق والإدارة).
- **Character:** `exact, daylight-legible, operationally calm` (دقيق، واضح تحت ضوء النهار، هادئ تشغيلياً).
- **Visual World:** **Egyptian Transit & Fleet Operations** — road maps, asphalt neutrals, transit route vectors, dispatch boards, and crisp daylight readability on bright mobile screens and inside vehicle cabins.
- **Primary Visual Moments (2 Only):**
  1. **Live Route & Fleet Map Canvas:** Geographic corridor lines, directional pickup/dropoff pins, and vehicle markers paired with real-time GPS freshness indicators.
  2. **Operational Occupancy & Trip Progress Track:** Right-to-left directional progress indicators and tabular seat/vehicle occupancy cards linking real `BookingStatus`, `PaymentStatus`, and `LocationFreshness`.
- **Signature Detail:** A crisp `6px`/`8px` transit signal dot paired with `IBM Plex Mono` tabular telemetry (plate numbers, GPS age timestamps, coordinates, `EGP` fares, ETAs) aligned along RTL logical tracks.

---

## 2. Distinct Portal Surface Personalities

All three portals share the exact token variables below so `@smart-fleet/config` stays unified, while adopting distinct surface weights and interaction densities suited to each user's physical environment:

| Portal | Route Scope | Physical Context | Surface Personality |
|---|---|---|---|
| **Customer Portal** | `/`, `/book`, `/trips`, `/bookings`, `/login` | Outdoors / mobile on the move (`320px–430px` primary) | **Airy Map-First Daylight Shell:** Full-bleed `100dvh` map canvas, crisp `#FFFFFF` draggable bottom sheet, generous touch padding (`16px–20px`), single sticky primary booking CTA, calm `#F4F7FC` High Speed steel backdrop. |
| **Driver Portal** | `/driver/*` | Vehicle cabin / direct sunlight / one-handed thumb use (`320px–430px` primary) | **High-Contrast Thumb-First Operational Shell:** High-legibility daylight contrast (`>= 7:1` primary text, crisp borders at `12%` navy ink on raised controls, optional cabin dark-mode override), oversized `48px–56px` thumb action buttons, 4-tab fixed Bottom Navigation, **zero tables**. |
| **Admin Operations Dashboard** | `/admin/*` | Dispatch desk (`1024px–1440px`) + mobile triage (`320px–768px`) | **Data-Dense Navy/Ink Workspace:** Committed High Speed deep navy RTL sidebar (`--bg-sidebar: #0B1E3B`) paired with calm daylight data canvas (`--bg-canvas: #F4F7FC`, `--surface-card: #FFFFFF`) to eliminate 8-hour shift eye fatigue; compact `32px–36px` desktop rows expanding to `@container` mobile cards below `600px`. |

---

## 3. Anti-Slop & Craft Prohibitions (Enforced Across All Phases)

- **Surfaces & Color:** NO purple/violet-blue gradients, NO gradient text, NO colored glow shadows, NO neon borders, NO radial wash blobs, NO decorative glassmorphism (`backdrop-filter` used solely as subtle functional modal backdrop or floating map pill legibility where needed).
- **Icons:** **Zero emojis** as UI icons, badges, or nav markers. Exclusively `lucide-react` icons at `16px` or `18px` (`20px` inside `48px+` Driver thumb actions) with uniform `strokeWidth={1.5}`, inheriting `--text-secondary`, `--text-muted`, or button foreground colors.
- **Headings & Copy:**
  - NO eyebrow kickers above headings (headings stand on their own).
  - NO decorative section numbering (`01`, `02`, `03`) except real domain ordering (e.g., ordered `RouteStop` sequence numbers).
  - NO greeting headlines (`أهلاً بعودتك! 👋`), NO exclamation marks (`!`), NO trailing periods on headings, labels, or buttons.
  - NO marketing hype (`ثوري`, `سحري`, `بلا حدود`, `بضغطة زر`, `مدعوم بالذكاء الاصطناعي`), NO `PRO`/`New`/`Beta` pills.
- **Data Viz & Cards:** NO equal-width identical icon+title+text template cards repeated across portals; NO sparklines, mini bar tallies, or progress rings stuffed inside KPI stat cards (stat cards hold label + tabular figure + explicit comparison period only). One primary chart per analytics screen (`Reports`) paired with semantic tabular breakdowns.

---

## 4. Exact CSS Variable Tokens (`apps/web/src/styles/tokens.css` & `@smart-fleet/config`)

Tasks **1.2** and **1.3** MUST implement these exact CSS custom property names and values verbatim:

```css
:root {
  /* === Surfaces & Borders (High Speed Navy & Steel Daylight Ramp) === */
  --bg-canvas: #F4F7FC;
  --bg-sidebar: #0B1E3B;
  --surface-card: #FFFFFF;
  --surface-raised: #EAF0F8;
  --border-hairline: rgba(11, 30, 59, 0.09);

  /* === Text Roles (Strictly 3 Roles) === */
  --text-primary: #0B1B33;
  --text-secondary: #3D4F68;
  --text-muted: #51627A;

  /* === Sidebar Deep-Navy Text Roles === */
  --sidebar-surface-active: #152E56;
  --sidebar-border: rgba(240, 246, 255, 0.12);
  --sidebar-text-primary: #F1F6FC;
  --sidebar-text-muted: #9AB0CE;

  /* === High Speed Brand & Signal Accents === */
  --accent-primary: #1653A8;
  --accent-primary-hover: #103E82;
  --accent-primary-fg: #FFFFFF;
  --accent-primary-subtle: #DCE9FC;

  --accent-signal: #C84308;
  --accent-signal-hover: #A43505;
  --accent-signal-fg: #FFFFFF;
  --accent-signal-subtle: #FFEBE0;

  /* === Semantic & GPS Freshness Tokens === */
  --status-live: #15803D;
  --status-live-bg: #DCFCE7;
  --status-stale: #B45309;
  --status-stale-bg: #FEF3C7;
  --status-offline: #B91C1C;
  --status-offline-bg: #FEE2E2;
  --status-unknown: #475569;
  --status-unknown-bg: #F1F5F9;

  --status-positive: #15803D;
  --status-positive-bg: #DCFCE7;
  --status-warning: #B45309;
  --status-warning-bg: #FEF3C7;
  --status-danger: #B91C1C;
  --status-danger-bg: #FEE2E2;

  /* === Spacing Scale (4px Base Grid) === */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;
  --space-8: 32px;
  --space-10: 40px;
  --space-12: 48px;
  --space-16: 64px;

  /* === Radius Scale (with Nested Radius Discipline) === */
  --radius-tag: 6px;       /* 4-6px: badges, tags, keycaps */
  --radius-control: 8px;   /* 8-10px: buttons, nav rows, inputs */
  --radius-input: 10px;
  --radius-card: 12px;     /* 12-16px: standard cards */
  --radius-card-lg: 16px;
  --radius-panel: 16px;    /* 14-20px: drawers, dialogs, panels */
  --radius-sheet: 20px;    /* mobile bottom sheet top corners */

  /* === Neutral Elevation === */
  --shadow-control: 0 1px 2px rgba(15, 23, 42, 0.05);
  --shadow-card: 0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);
  --shadow-floating: 0 8px 24px rgba(15, 23, 42, 0.08);
  --shadow-sidebar-active: inset 0 1px 0 rgba(255, 255, 255, 0.10);

  /* === Motion === */
  --ease-standard: cubic-bezier(0.22, 1, 0.36, 1);
  --duration-fast: 150ms;   /* 120-180ms: hover, press, toggles */
  --duration-menu: 180ms;   /* 160-220ms: popovers, tooltips, menus */
  --duration-sheet: 320ms;  /* 300-500ms: sheets, drawers, entrances */

  /* === Typography === */
  --font-sans-ar: 'IBM Plex Sans Arabic', system-ui, sans-serif;
  --font-sans-latin: 'IBM Plex Sans', system-ui, sans-serif;
  --font-mono: 'IBM Plex Mono', ui-monospace, monospace;

  /* === Touch Targets === */
  --target-size: 24px;
}

@media (pointer: coarse) {
  :root {
    --target-size: 44px;
  }
}

/* === Portal Surface Overrides === */
[data-surface="driver"] {
  --bg-canvas: #F3F5F8;
  --border-hairline: rgba(15, 23, 42, 0.12);
}

/* Optional Cabin Night / Dark Admin Mode Tokens */
[data-theme="dark"] {
  /* === Surfaces & Borders === */
  --bg-canvas: #141415;
  --bg-sidebar: #0F0F10;
  --surface-card: #19191B;
  --surface-raised: #232325;
  --border-hairline: rgba(237, 237, 237, 0.08);

  /* === Text Roles (Strictly 3 Roles) === */
  --text-primary: #EDEDED;
  --text-secondary: #A1A1A6;
  --text-muted: #94949C;

  /* === Sidebar Dark-Ink Text Roles === */
  --sidebar-surface-active: #232326;
  --sidebar-border: rgba(237, 237, 237, 0.08);
  --sidebar-text-primary: #F1F5F9;
  --sidebar-text-muted: #94A3B8;

  /* === Brand & Signal Accents === */
  --accent-primary: #60A5FA;
  --accent-primary-hover: #93C5FD;
  --accent-primary-fg: #0F172A;
  --accent-primary-subtle: #172554;

  --accent-signal: #F97316;
  --accent-signal-hover: #FB923C;
  --accent-signal-fg: #111827;
  --accent-signal-subtle: #2E1408;

  /* === Semantic & GPS Freshness Tokens === */
  --status-live: #4CC38A;
  --status-live-bg: #112A1E;
  --status-stale: #F59E0B;
  --status-stale-bg: #2E2009;
  --status-offline: #F87171;
  --status-offline-bg: #321417;
  --status-unknown: #94A3B8;
  --status-unknown-bg: #1E242D;

  --status-positive: #4CC38A;
  --status-positive-bg: #112A1E;
  --status-warning: #F59E0B;
  --status-warning-bg: #2E2009;
  --status-danger: #F87171;
  --status-danger-bg: #321417;
}
```

### 4.1 Verified WCAG 2.1 Contrast Matrix (Daylight Default — High Speed Transportation)
All primary UI color pairings were verified against WCAG AA (`>= 4.5:1` normal text, `>= 3.0:1` UI graphics):
- `--text-primary` (`#0B1B33`) on `--surface-card` (`#FFFFFF`): **17.23:1** | on `--bg-canvas` (`#F4F7FC`): **16.05:1** | on `--surface-raised` (`#EAF0F8`): **15.03:1**
- `--text-secondary` (`#3D4F68`) on `--bg-canvas`: **7.77:1**
- `--text-muted` (`#51627A`) on `--surface-card`: **6.22:1** | on `--bg-canvas`: **5.79:1** | on `--surface-raised`: **5.42:1**
- `--accent-primary-fg` (`#FFFFFF`) on `--accent-primary` (`#1653A8`): **7.40:1** | on `--accent-primary-hover` (`#103E82`): **10.33:1**
- `--accent-signal-fg` (`#FFFFFF`) on `--accent-signal` (`#C84308`): **4.93:1** | on `--accent-signal-hover` (`#A43505`): **6.80:1**
- `--status-live` (`#15803D`) on `--status-live-bg` (`#DCFCE7`): **4.57:1**
- `--status-stale` (`#B45309`) on `--status-stale-bg` (`#FEF3C7`): **4.51:1**
- `--status-offline` (`#B91C1C`) on `--status-offline-bg` (`#FEE2E2`): **5.30:1**
- `--status-unknown` (`#475569`) on `--status-unknown-bg` (`#F1F5F9`): **6.92:1**
- `--sidebar-text-primary` (`#F1F6FC`) on `--bg-sidebar` (`#0B1E3B`): **15.30:1** | `--sidebar-text-muted` (`#9AB0CE`) on `--bg-sidebar`: **7.50:1**

### 4.2 Verified WCAG 2.1 Contrast Matrix (Dark / Cabin Night Mode `[data-theme="dark"]`)
Every dark-mode foreground, surface, hover, subtle selection, and status pill pair passes WCAG AA (`>= 4.5:1`):
- `--text-primary` (`#EDEDED`) on `--bg-canvas` (`#141415`): **15.73:1** | on `--surface-card` (`#19191B`): **15.00:1** | on `--surface-raised` (`#232325`): **13.40:1**
- `--text-secondary` (`#A1A1A6`) on `--bg-canvas`: **7.16:1** | on `--surface-card`: **6.82:1** | on `--surface-raised`: **6.10:1**
- `--text-muted` (`#94949C`) on `--bg-canvas`: **6.12:1** | on `--surface-card`: **5.83:1** | on `--surface-raised`: **5.21:1**
- `--sidebar-text-primary` (`#F1F5F9`) on `--bg-sidebar` (`#0F0F10`): **17.49:1** | on `--sidebar-surface-active` (`#232326`): **14.31:1** | `--sidebar-text-muted` (`#94A3B8`) on `--bg-sidebar`: **7.47:1** | on `--sidebar-surface-active`: **6.11:1**
- `--accent-primary-fg` (`#0F172A`) on `--accent-primary` (`#60A5FA`): **7.02:1** | on `--accent-primary-hover` (`#93C5FD`): **9.90:1** | `--accent-primary` (`#60A5FA`) on `--surface-card`: **6.90:1** | on `--surface-raised`: **6.17:1** | on `--accent-primary-subtle` (`#172554`): **5.78:1**
- `::selection` (`--text-primary` `#EDEDED` on `--accent-primary-subtle` `#172554`): **12.55:1**
- `--accent-signal-fg` (`#111827`) on `--accent-signal` (`#F97316`): **6.33:1** | on `--accent-signal-hover` (`#FB923C`): **7.84:1** | `--accent-signal` (`#F97316`) on `--accent-signal-subtle` (`#2E1408`): **6.14:1** | `--text-primary` (`#EDEDED`) on `--accent-signal-subtle`: **14.71:1**
- `--status-live` / `--status-positive` (`#4CC38A`) on `--status-live-bg` (`#112A1E`): **6.90:1** | on `--surface-card`: **7.93:1** | on `--surface-raised`: **7.08:1**
- `--status-stale` / `--status-warning` (`#F59E0B`) on `--status-stale-bg` (`#2E2009`): **7.37:1** | on `--surface-card`: **8.17:1** | on `--surface-raised`: **7.30:1**
- `--status-offline` / `--status-danger` (`#F87171`) on `--status-offline-bg` (`#321417`): **6.08:1** | on `--surface-card`: **6.35:1** | on `--surface-raised`: **5.67:1**
- `--status-unknown` (`#94A3B8`) on `--status-unknown-bg` (`#1E242D`): **6.09:1** | on `--surface-card`: **6.85:1** | on `--surface-raised`: **6.12:1**

### 4.3 Nested Radius Formula
For any container with outer radius $R_{\text{outer}}$ and inner padding $P$:
$$R_{\text{inner}} = \max(4\text{px}, R_{\text{outer}} - P)$$
Example: a `16px` card (`--radius-card-lg`) with `8px` padding wraps inner tiles at `8px` (`--radius-control`); a `12px` card with `12px` padding clamps inner tags at `4px`–`6px`.

---

## 5. Arabic RTL Typography, Bidirectionality & Formatting

### 5.1 Root & Font Loading
- Root HTML: `<html lang="ar" dir="rtl">` (future English toggle switches to `lang="en" dir="ltr"` cleanly via logical CSS).
- Font families loaded via `next/font/google` (self-hosted at build time, zero external FOUT):
  - **Arabic UI & Headings:** `IBM Plex Sans Arabic` (weights `400`, `500`, `600`)
  - **Latin Partner:** `IBM Plex Sans` (weights `400`, `500`, `600`)
  - **Tabular Data / Telemetry:** `IBM Plex Mono` (weights `400`, `500` — used **only** for plate codes, coordinates, GPS timestamps, booking IDs, and aligned `EGP` numbers)

### 5.2 Arabic Type Scale & Metrics Rules

| Role | Size (`rem` / `px`) | Line Height | Weight | Rules |
|---|---|---|---|---|
| **Micro / Badge / Keycap** | `13px` (`0.8125rem`) | `1.5` (`20px`) | `500` | Minimum `13px` for readable Arabic captions/badges; `12px` allowed **only** for Latin/Mono telemetry codes (`IBM Plex Mono`). |
| **Secondary / Meta** | `14px` (`0.875rem`) | `1.6` (`22px`) | `400` | `--text-secondary` or `--text-muted`. |
| **Body / Nav / Inputs** | `15px–16px` (`0.9375rem–1rem`) | `1.65–1.75` | `400–500` | Form `<input>`, `<select>`, `<textarea>` MUST stay `>= 16px` (`max(1rem, 1em)`) to prevent iOS Safari auto-zoom. |
| **Card / Section Heading** | `18px–20px` (`1.125rem–1.25rem`) | `1.35` | `500–600` | `text-wrap: balance`. |
| **Stat Figure** | `28px–32px` (`1.75rem–2rem`) | `1.1` | `500` | `tabular-nums`, `--font-mono` or numeric sans. |
| **Page Title (`h1`)** | `24px–32px` (`1.5rem–2rem`) | `1.3` | `600` | `text-wrap: balance`. |
| **Public Hero Headline** | `clamp(1.875rem, 1.25rem + 2.5vw, 3rem)` (`30px–48px`) | `1.3` | `600` | Never `1.02–1.08` tight Latin leading (prevents clipping Arabic dots/marks). |

**Non-Negotiable Arabic Rules:**
1. **`letter-spacing: 0` on ALL Arabic text** — positive or negative tracking disconnects Arabic ligatures. Never apply `tracking-tight`, `tracking-wide`, or `uppercase` classes to Arabic elements.
2. **No Fake Italic (`font-style: normal` always on Arabic)** — emphasis uses weight (`500`/`600`) or `--text-primary` / accent color.
3. **Western Digits Only (`0–9`):** Use `Intl.NumberFormat('ar-EG', { numberingSystem: 'latn', ... })` across every screen. Never mix `٠–٩` with `0–9`. Apply `font-variant-numeric: tabular-nums` on all prices, seats, durations, and KPI figures; numeric table cells align to `text-align: end` (visual left in RTL).
4. **Bidirectional `<bdi>` Isolation:**
   - Wrap Latin brand/model names, plate numbers, booking codes (`BK-1042`), GPS coordinates, emails, URLs, and user-entered text in `<bdi>` (`unicode-bidi: isolate`).
   - Wrap signed deltas (`+12%`, `-3`) in `<bdi dir="ltr">` so signs never jump to the wrong side.
   - Inputs for phone numbers (`type="tel"`), email (`type="email"`), URLs, OTP (`inputmode="numeric"`), and reference codes carry `dir="ltr"` and are aligned via `[dir="rtl"] :is(input, textarea)[dir="ltr"] { text-align: end; }` so typing runs left-to-right while hugging the RTL start (right) edge without disturbing left-aligned `en` (`dir="ltr"`) mode.
5. **Logical CSS Properties ONLY:**
   - Use `ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`, `rounded-s-*`, `rounded-e-*`, `border-s`, `border-e`, and CSS `inset-inline-start`, `margin-block-end`, `padding-inline`.
   - **Forbidden:** `ml-*`, `mr-*`, `pl-*`, `pr-*`, `left-*`, `right-*`, `text-left`, `text-right`, `rounded-l-*`, `rounded-r-*` (except inside explicit `dir="ltr"` containers).
6. **Arabic Punctuation:** Use `،` (comma), `؛` (semicolon), `؟` (question mark) with zero space before and one space after. Use `«»` or `""` consistently.

---

## 6. Iconography & Mirroring Rules

- **Library:** `lucide-react` exclusively (`16px` or `18px` default, `20px` inside `>= 48px` Driver touch buttons, `strokeWidth={1.5}`).
- **Alignment:** Fixed square icon slot (`size-5` / `20px`) with `8px` (`gap-2`) or `10px` (`gap-2.5`) logical gap before labels so vertical menu items align on a single straight line.
- **RTL Mirroring Matrix (Single Non-Doubling Convention):**
  - **Canonical Rule:** Always render the LTR canonical directional icon (e.g., `ArrowLeft` for Back, `ArrowRight` for Next/Forward, `ChevronRight` for breadcrumb/advance) and mirror it strictly via CSS `[dir="rtl"] .icon-directional { transform: scaleX(-1); }`. **Never** manually swap `ArrowLeft` -> `ArrowRight` while also applying `.icon-directional` (which causes double-mirroring back to LTR!).
  - **MUST Carry `.icon-directional`:** `ArrowLeft` (Back), `ArrowRight` (Next/Forward), `ChevronLeft` / `ChevronRight`, `Undo2` / `Redo2`, `Send`, `LogOut`, `PanelRightOpen` / sidebar toggle.
  - **NEVER Mirror:** `Clock`, `Check`, `Search`, `Phone`, `MapPin`, `Navigation`, `Bus`, `Car`, `Download`, `Play` / `Pause`, `AlertTriangle`, `Shield`, brand logos, or anything containing Latin symbols.

---

## 7. Motion, Scroll & GSAP/Lenis Rules

- **Standard CSS Curve:** `cubic-bezier(0.22, 1, 0.36, 1)` across all transitions (`150ms` hover/press, `180ms` menus/popovers, `320ms` bottom sheets & drawers, `40–60ms` stagger capped at 6 items).
- **Compositor-Only Transitions:** Animate ONLY `transform`, `opacity`, `color`, `background-color`, `border-color` (plus `transition-behavior: allow-discrete`, `overlay`, `@starting-style` for `<dialog>`/`[popover]`). **Forbidden:** `transition-all`, `animate-pulse` on static badges, `hover:scale-*` on cards, or animating `width`/`height`/`top`/`left`/`margin`.
- **Reduced Motion Compliance (`modern-web-guidance`):** Opt in to motion via `@media (prefers-reduced-motion: no-preference)` rather than global `* { animation-duration: 0.01ms !important }`. Non-motion color/surface hover transitions stay active.
- **GSAP + Lenis Strict Scope Boundary:**
  - Permitted **ONLY** on the public landing hero/intro band (`/`).
  - **MUST** check `window.matchMedia('(prefers-reduced-motion: reduce)').matches` before initializing Lenis or GSAP ScrollTrigger (skipping smoothly to static visible final states when reduced motion is requested).
  - **MUST NEVER** trap, delay, or block immediate focus/typing in the Customer booking search controls, map panning (`2d-panning`), or bottom sheet dragging.
  - **STRICTLY FORBIDDEN** inside Customer authenticated flows (`/bookings/*`), Driver Portal (`/driver/*`), and Admin Dashboard (`/admin/*`).

---

## 8. Canonical Status Tokens & Arabic Labels (Locked for `@smart-fleet/shared`)

Task **1.2** encodes these exact enum keys and Arabic display metadata into `@smart-fleet/shared`:

### 8.1 `LocationFreshness`
| Enum Value | Arabic Label | Background Token | Ink / Dot Token | Booking / Display Policy |
|---|---|---|---|---|
| `LIVE` | `مباشر` | `--status-live-bg` | `--status-live` | Eligible for live matching; shows relative age (`منذ X ثانية`). |
| `STALE` | `تحديث متأخر` | `--status-stale-bg` | `--status-stale` | Warning badge + explicit timestamp; heavy matching penalty or hidden per `SystemSetting`. |
| `OFFLINE` | `غير متصل` | `--status-offline-bg` | `--status-offline` | **Never** bookable as live moving vehicle; flagged in Admin GPS Monitor. |
| `UNKNOWN` | `لا توجد إشارة` | `--status-unknown-bg` | `--status-unknown` | Device linked with zero fixes; excluded from customer booking results. |

### 8.2 `BookingStatus`, `PaymentStatus`, `TripStatus`, `TripRequestStatus`
- **`BookingStatus`:** `PENDING` (`حجز مؤقت`) -> Warning; `AWAITING_APPROVAL` (`بانتظار الموافقة`) -> Signal; `CONFIRMED` (`مؤكد`) -> Positive; `IN_PROGRESS` (`جارٍ التنفيذ`) -> Primary; `COMPLETED` (`مكتمل`) -> Positive; `CANCELLED` (`ملغي`) -> Muted/Danger; `EXPIRED` (`منتهي الصلاحية`) -> Unknown; `REJECTED` (`مرفوض`) -> Danger.
- **`PaymentStatus`:** `UNPAID` (`غير مدفوع`) -> Unknown; `PENDING` (`قيد المعالجة`) -> Warning; `PAID` (`مدفوع`) -> Positive; `FAILED` (`فشل الدفع`) -> Danger; `PARTIALLY_REFUNDED` (`استرداد جزئي`) -> Warning; `REFUNDED` (`مسترد بالكامل`) -> Unknown.
- **`TripStatus`:** `SCHEDULED` (`مجدولة`) -> Unknown; `ACCEPTING_REQUESTS` (`تستقبل الطلبات`) -> Primary; `DRIVER_ASSIGNED` (`تم تعيين السائق`) -> Primary; `READY` (`جاهزة للانطلاق`) -> Signal; `IN_PROGRESS` (`في الطريق`) -> Live; `COMPLETED` (`مكتملة`) -> Positive; `CANCELLED` (`ملغاة`) -> Danger.
- **`TripRequestStatus`:** `OPEN` (`متاح للسائقين`) -> Signal; `ACCEPTED` (`تم القبول`) -> Positive; `REJECTED` (`مرفوض`) -> Danger; `EXPIRED` (`منتهي`) -> Unknown; `CANCELLED` (`ملغي`) -> Unknown.

---

## 9. Reusable UI Primitives & Accessibility Standards (Task 1.3 Blueprint)

Task **1.3** scaffolds these 8 reusable RTL mobile-first components in `apps/web/src/components/ui/`:

1. **`BottomSheet` (Customer Map + Results Sheet):**
   - Multi-snap states (`peek` ~28%, `half` ~55%, `full` ~90dvh) sized with `svh`/`dvh` and `padding-bottom: max(16px, env(safe-area-inset-bottom))`.
   - Dedicated accessible drag handle `<button type="button" aria-label="تغيير ارتفاع قائمة النتائج — استخدم الأسهم أو اضغط للتبديل">` with `cursor: grab`, `touch-action: none`, `-webkit-user-select: none; user-select: none`, `setPointerCapture()`, ArrowUp/ArrowDown keyboard stepping, AND single-tap snap-state cycling (`WCAG 2.5.7` Dragging Movements).
   - Announces snap transitions concisely via a pre-mounted `aria-live="polite"` region.
2. **`DriverBottomNav` (Driver Portal 4-Tab Fixed Bar):**
   - Anchored to bottom (`position: fixed; inset-block-end: 0; inset-inline: 0`) with `padding-block-end: max(8px, env(safe-area-inset-bottom))`.
   - Exactly 4 items (`الرحلة`, `الطلبات`, `التحصيل`, `حسابي`), every `<Link>` target `min-block-size: 44px; min-inline-size: 44px` (`gap >= 8px`), active tab indicated via `aria-current="page"` + top indicator bar + `--accent-primary`.
   - Parent layout enforces `scroll-padding-bottom` >= bar height + safe area (`WCAG 2.4.11`).
3. **`AdminDrawerShell` (Collapsible RTL Desktop Rail -> Mobile Top-Layer Drawer):**
   - Desktop (`>= 1024px`): Right-hand (`inline-start`) `<aside>` (`256px` expanded / `72px` collapsed), navigation rows `36px` tall (`2px`–`4px` gap), section labels `24px` margin-block-start and `8px` margin-block-end.
   - Mobile/Tablet (`< 1024px`): Top-layer `<dialog>` (`showModal()`) or `popover="manual"` + `inert` sliding from `inline-start` (right edge in RTL) via CSS `scroll-snap-type: x mandatory`, `100svh` height (`--drawer-width: min(20rem, 80dvw, 100dvw - 24px)`), swipe-to-dismiss, `Esc` (`cancel`), backdrop tap light-dismiss (with `pointerdown`/`pointerup` bounds fallback for Safari), and explicit close `<button autofocus>`.
4. **`ResponsiveDataView` (supersedes `DataCardTable` from `IMPLEMENTATION_PLAN.md` — Semantic Table -> `@container` Stacked Mobile Cards):**
   - Renders standard semantic `<table>` (`<caption>`, `<thead>`, `<th scope="col">`, sticky `thead` + sticky `tbody th` at `inset-inline-start: 0`) inside `<div tabindex="0" role="region" aria-labelledby="..." style="container-type: inline-size">`.
   - Below `@container (inline-size < 600px)`, switches to stacked mobile card blocks (`thead { display: none }`, each cell displays injected label via `::before` `content: var(--col-label) ": "`, action buttons stack in a `>= 44px` footer strip). Guarantees **zero horizontal page overflow** at `320px`.
5. **`FreshnessBadge`:**
   - Displays `6px`/`8px` signal dot + semantic label (`مباشر` / `تحديث متأخر` / `غير متصل` / `لا توجد إشارة`) + tabular relative/Cairo timestamp (`<bdi>` + `--font-mono`). Never animates with `animate-pulse` when `STALE`/`OFFLINE`/`UNKNOWN`.
6. **`ConnectionBanner`:**
   - Uses `role="status"` (`aria-live="polite"`) for reconnect syncing (`انقطع الاتصال اللحظي — جارٍ المزامنة`) and `role="alert"` (`aria-live="assertive"`) only for critical network loss or expired holds requiring action.
7. **`BookingStickyCta`:**
   - Fixed bottom action bar with fare summary (`tabular-nums` in `EGP`), hold timer or status hint, and single `48px` primary button (`--accent-primary` or `--accent-signal`), padded by `env(safe-area-inset-bottom)`.
8. **`SkeletonStates`:**
   - Space-reserving loading skeletons matching card/row aspect ratios and heights (preventing CLS), with animated shimmer enabled inside `@media (prefers-reduced-motion: no-preference)` only and a flat static fill when reduced motion is preferred.

### 9.1 Browser Surfaces, Modals & Form Controls Checklist
- **Browser Surfaces (`craft-floor.md`):** Style `::selection` (`background: var(--accent-primary-subtle); color: var(--text-primary)`), `caret-color: var(--accent-primary)`, slim subtle scrollbars, and `:focus-visible { outline: 2px solid var(--accent-primary); outline-offset: 2px }` (`>= 3:1` focus contrast; preserved under `forced-colors`).
- **Modals (`<dialog>`):** Blocking confirmations & dirty forms use native `<dialog>` with `showModal()`, `overscroll-behavior: contain` on `dialog:modal` and `dialog::backdrop { overflow: hidden; overscroll-behavior: contain }`, `closedby="any"` (plus `pointerdown`/`pointerup` bounds fallback) for info modals, `closedby="none"` + `cancel` handler for dirty forms, and `autofocus` on safe Cancel buttons inside destructive actions.
- **Forms:** `<search>` wrapper for trip search; explicit `<label for>` above inputs; helper text linked via `aria-describedby` placed above controls so mobile autofill bars never obscure it; validation runs on `blur` (`:user-invalid` + `aria-invalid="true"`) and clears immediately on `input`; `submit` focuses first invalid field or error summary; single `<input type="text" inputmode="numeric" autocomplete="one-time-code">` for OTP (never split into 6 boxes); zero `type="number"` for phones/IDs/OTPs.
