# PROJECT DISCOVERY — Smart Transportation & Fleet Booking Platform

**Date:** 2026-12-08  
**Phase:** Phase 0 — Discovery & Architecture  
**Status:** Complete (Pending User Confirmation on Open External Integrations & Workspace Selection)

---

## 1. Repository & Workspace Inspection

### 1.1 Active Workspace Status
- **Active IDE Workspace:** None (`No active workspace` reported by environment metadata).
- **Proposed Project Directory:** `C:\Users\w.i\.gemini\antigravity\scratch\smart-fleet-platform`
- **Action Required from User:** Set `C:\Users\w.i\.gemini\antigravity\scratch\smart-fleet-platform` as the active workspace before Phase 1/2 implementation begins.

### 1.2 Existing Filesystem Scan
Inspected `C:\Users\w.i\`, `Desktop`, `Documents`, `Downloads`, `git`, and `C:\Users\w.i\.gemini\antigravity\scratch`:
- **Existing matching codebase:** **None.** There is no pre-existing codebase for this Smart Transportation & Fleet Booking Platform (Fixed Routes + Flexible Trips + Seat/Full-Vehicle Booking + iTrack GPS + Driver/Admin/Customer portals).
- **Unrelated projects observed in `scratch` (preserved untouched):**
  - `madar-logistics`: Next.js corporate showcase website for container shipping (`شركة مدار للنقل البري`) with basic contact/settings endpoints only (no fleet booking, routes, trips, GPS, or driver logic). Not reused; left intact.
  - `cairo_traffic`: Godot traffic game project. Unrelated; left intact.
  - Other academy, store, portfolio, and POS projects. Unrelated; left intact.
- **Downloads inspection:**
  - `Sha7nawy-Gate-Payment-API-v2.postman_collection.json`: Found on disk in `C:\Users\w.i\Downloads\`, noted only as a local file; **not** assumed to be the project's payment gateway without explicit user confirmation (per PART 01 #4 & PART 12).
  - `wasal_ui_mockup.html`: Unrelated matrimonial app UI mockup.
- **Conclusion:** This is a **greenfield monorepo build**. No existing files, data, or settings are modified or deleted.

---

## 2. Local Runtime, Tools & Infrastructure Audit

Verified on Windows host (`2026-12-08`):

| Component | Detected Status | Notes / Impact |
|---|---|---|
| Node.js | `v24.22.0` | Ready for Next.js, NestJS, TypeScript, Worker |
| npm | `10.8.2` | Installed |
| pnpm | `10.34.9` (via `pnpm.cmd`) | `pnpm.ps1` blocked by PowerShell execution policy; invoke via `pnpm.cmd` or `cmd /c pnpm` |
| Git | `2.55.0.windows.5` | Installed |
| Python | `3.15.2` | Installed |
| Playwright Browsers | Cached (`chromium-1217`, `chromium-1254`, `ffmpeg`) | Located in `C:\Users\w.i\AppData\Local\ms-playwright` |
| Docker / Docker Compose | **Not installed** | Cannot run local Docker builds, PostGIS container, or Coolify/staging compose checks on this host unless Docker Desktop is installed or a remote VPS/Coolify node is connected |
| PostgreSQL / PostGIS (`psql`, `pg_dump`) | **Not installed locally** | Schema, migrations, unit tests, and frontend/backend builds can be developed locally; PostGIS spatial integration tests, DB concurrency lock tests, and `pg_dump`/restore tests require PostgreSQL+PostGIS (via Docker or remote dev DB) |
| Redis (`redis-server`) | **Not installed locally** | BullMQ worker integration and Socket.IO Redis adapter runtime tests require Redis (via Docker or remote dev Redis) |
| WSL2 Distros | **None installed** | `wsl -l -v` shows no distributions |

---

## 3. Antigravity Skills Verification (Actual Disk Audit)

Per PART 02 rules 6–7, only verified skills present on disk are listed below:

| Requested / Relevant Skill | Status on Machine | Actual Path & Notes |
|---|---|---|
| **Superpowers** | **Installed (Global Plugin)** | `C:\Users\w.i\.gemini\config\plugins\superpowers\skills\` (`using-superpowers`, `brainstorming`, `writing-plans`, `subagent-driven-development`, `executing-plans`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `requesting-code-review`, `receiving-code-review`, `finishing-a-development-branch`) |
| **UI UX Pro Max** | **Installed (Global Skill)** | `C:\Users\w.i\.gemini\antigravity\skills\ui_ux_pro_max\SKILL.md`. Note: `scripts/search.py` line 19 raises `ImportError` for `persist_design_system` when invoked directly; `core.search` and `core.search_stack` work cleanly against `data/*.csv`. |
| **Unslop** | **Installed (Global Skill)** | `C:\Users\w.i\.gemini\config\skills\unslop\SKILL.md` (with `references/rtl.md`, `tokens.md`, `signs.md`) |
| **MotionSites** | **Installed (Global Skill)** | `C:\Users\w.i\.gemini\antigravity\skills\motionsites-web-builder\SKILL.md` (with `examples/freight-scroll-hero.md`, `references/craft.md`) |
| **Impeccable** | **Found in Sibling Local Projects Only (Not Global)** | Present in `C:\Users\w.i\.gemini\antigravity\scratch\bosla-academy\.agent\skills\impeccable\` (`v4.10.0`, including `reference/mode-operate.md`, `craft-floor.md`, `audit.md`, `polish.md`). Not registered in global `~/.gemini/`. Reference guidelines inspected directly; can be linked/copied to project `.agent/skills/` if desired. |
| **Modern Web Guidance** | **Installed (Global Plugin)** | `C:\Users\w.i\.gemini\config\plugins\modern-web-guidance-plugin\skills\modern-web-guidance\SKILL.md` |
| **Additional Global UI/QA Skills** | **Installed (Global Skills)** | `design-tokens`, `design-taste-frontend`, `scroll-craft`, `ui-polish`, `ux-check`, `ux-writing`, `webapp-testing` in `C:\Users\w.i\.gemini\antigravity\skills\` |

---

## 4. iTrack GPS API Discovery Status

- **Official iTrack API Documentation:** **NOT PROVIDED / NOT FOUND** on local disk or in prompt.
- **API Credentials (Base URL, Username/API Key/Token):** **NOT PROVIDED.**
- **Webhooks vs Polling & Rate Limits:** **UNDOCUMENTED** pending vendor documentation.
- **Compliance Decision (PART 02 & PART 09):**
  - No undocumented iTrack endpoints, auth flows, or response schemas are invented.
  - Created a formal **`docs/ITRACK_INTEGRATION_CONTRACT.md`** defining the `GpsProviderAdapter` interface, canonical normalized telemetry DTO (`vehicleId`, `deviceId`, `latitude`, `longitude`, `speed`, `heading`, `recordedAt`, `receivedAt`, `source`, `locationFreshness`), freshness state rules (`LIVE`, `STALE`, `OFFLINE`, `UNKNOWN`), and the exact checklist of missing vendor specifications.
  - Development and automated tests will use a clearly isolated `MockGpsProvider` and fixture-based contract suite until official iTrack docs and credentials are supplied.

---

## 5. Other External Dependencies & Open Business Decisions

To avoid hardcoded assumptions (PART 01 #4, PART 12, PART 16, PART 19):

1. **Payment Gateway (Online):** Kept completely behind `PaymentProvider` abstraction (`CashPaymentProvider` operational out of the box; `OnlinePaymentProvider` interface + webhook signature verifier ready to bind to the chosen gateway such as Paymob / Tap / Moyasar / Stripe / Sha7nawy once merchant keys & webhook docs are provided).
2. **Google Maps Platform:** Browser Maps JavaScript API key (`NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` restricted by HTTP referrer) and server-side Routes / Distance Matrix / Geocoding key (`GOOGLE_MAPS_SERVER_API_KEY`) are required for live map tiles and ETA/route calculations. Graceful fallback (straight-line Haversine / stored route geometry estimate flagged as approximate) will operate in dev without keys, never claiming live traffic ETA when Google Maps key is absent.
3. **Notification Channels:** In-App notifications + real-time Socket.IO events are active from day one; Email / WhatsApp / Push are abstracted behind `NotificationProvider` interfaces waiting for provider credentials.
4. **Operational Defaults (Configurable via `SystemSetting` by Admin):**
   - Default locale/direction: Arabic (`ar`, `dir="rtl"`), Western digits (`0-9`) with `tabular-nums`, UTC database storage rendered in company timezone (default `Africa/Cairo`, configurable).
   - Default currency: configurable `SystemSetting` (e.g., `EGP`, `SAR`), stored in `Decimal(12, 2)`.
   - Default seat hold TTL: `10 minutes` (`600s`, admin-configurable).
   - Default GPS freshness thresholds: `LIVE <= 60s`, `STALE <= 300s`, `OFFLINE > 300s` (admin-configurable, bounded by actual iTrack polling interval once confirmed).
   - Default cancellation cutoff before departure: configurable policy rules in `SystemSetting`.

---

## 6. Next Actions

1. Review `PROJECT_DISCOVERY.md`, `docs/ITRACK_INTEGRATION_CONTRACT.md`, `ARCHITECTURE.md`, and `IMPLEMENTATION_PLAN.md`.
2. Confirm any business preferences (company brand name/currency/timezone, payment gateway choice, local Docker/Postgres availability vs staging VPS).
3. Supply official iTrack API documentation & sandbox/staging credentials when ready to implement the live `ITrackGpsAdapter` (meanwhile, all independent phases — Phase 1 through Phase 5 with `MockGpsProvider` & `GpsProviderAdapter` contract — can proceed cleanly).
