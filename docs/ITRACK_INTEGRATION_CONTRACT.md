# iTrack GPS Integration Contract

**Document Purpose:** Formal boundary and integration specification for the GPS Provider layer (`GpsProviderAdapter`) prior to receiving official company-provided iTrack API documentation and credentials.  
**Rule (PART 02 & PART 09):** No undocumented endpoints, authentication headers, or vendor response schemas are fabricated here. No module outside `GpsModule` may communicate directly with iTrack.

---

## 1. Architectural Boundary

```
[ iTrack Cloud / Webhook ]
           │
           ▼  (HTTPS / Signature / Rate-Limit Guard)
[ ITrackGpsAdapter ]  ──implements──▶  [ GpsProviderAdapter ]
                                                │
[ MockGpsProvider ]   ──implements──▶           │  (Dev/Test ONLY)
                                                ▼
                                     [ GpsIngestionService ]
                                     - Coordinate & clock validation
                                     - Freshness classification
                                     - Latest position upsert (DB + Redis)
                                     - History append (retention-managed)
                                     - Outage & stale alerts
                                                │
                                                ▼
                          [ Socket.IO / MatchingEngine / Admin / Customer ]
```

---

## 2. Canonical Normalized Position Model

Every provider adapter MUST normalize vendor payloads into the following domain contract before handing data to `GpsIngestionService`:

```ts
export type LocationFreshness = 'LIVE' | 'STALE' | 'OFFLINE' | 'UNKNOWN';

export type GpsSource = 'ITRACK_WEBHOOK' | 'ITRACK_POLL' | 'MOCK_DEV';

export interface NormalizedGpsPosition {
  vehicleId: string;          // Internal Vehicle UUID (resolved via GPSDevice.externalDeviceId)
  deviceId: string;           // Internal GPSDevice UUID
  externalDeviceId: string;   // Vendor hardware/unit ID (e.g., IMEI or iTrack unit ID)
  latitude: number;           // WGS84 decimal degrees [-90, 90]
  longitude: number;          // WGS84 decimal degrees [-180, 180]
  speed: number | null;       // Normalized to km/h (>= 0)
  heading: number | null;     // Degrees [0, 360)
  recordedAt: Date;           // UTC timestamp when device recorded GPS fix
  receivedAt: Date;           // UTC timestamp when our server ingested the fix
  source: GpsSource;
  locationFreshness: LocationFreshness;
  rawPayloadHash?: string;    // SHA-256 or reference ID for audit/deduplication (never expose credentials)
}
```

---

## 3. `GpsProviderAdapter` TypeScript Interface

```ts
export interface ExternalDeviceRecord {
  externalDeviceId: string;
  label?: string;
  plateNumber?: string;
  imei?: string;
  isActive?: boolean;
  metadata?: Record<string, unknown>;
}

export interface GpsProviderCapabilities {
  supportsWebhooks: boolean;
  supportsBulkPositions: boolean;
  supportsHistory: boolean;
  recommendedPollIntervalSeconds: number;
  maxRequestsPerMinute: number;
}

export interface GpsProviderHealth {
  provider: string;
  healthy: boolean;
  lastSuccessfulSyncAt: Date | null;
  lastErrorAt: Date | null;
  lastErrorCode: string | null; // Sanitized code; never secrets
  consecutiveFailures: number;
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
}

export interface GpsProviderAdapter {
  readonly providerKey: string; // e.g., 'itrack' | 'mock'
  getCapabilities(): GpsProviderCapabilities;
  authenticate(): Promise<void>;
  fetchDevices(): Promise<ExternalDeviceRecord[]>;
  fetchLatestPositions(externalDeviceIds?: string[]): Promise<RawVendorPosition[]>;
  fetchPositionHistory?(
    externalDeviceId: string,
    fromUtc: Date,
    toUtc: Date,
  ): Promise<RawVendorPosition[]>;
  parseWebhook?(
    headers: Record<string, string | string[] | undefined>,
    rawBody: Buffer,
  ): Promise<RawVendorPosition[]>;
  healthCheck(): Promise<GpsProviderHealth>;
}
```

---

## 4. Validation, Freshness & Outage Rules

1. **Coordinate Sanity Validation:**
   - Reject `NaN`, non-finite numbers, out-of-range (`lat < -90 || lat > 90`, `lng < -180 || lng > 180`), and exact `(0, 0)` Null Island fixes.
   - Reject future timestamps where `recordedAt > receivedAt + 120s` (log clock-skew anomaly).
   - Flag teleportation spikes (implied speed > `220 km/h` between consecutive valid fixes for a passenger vehicle) for inspection without overwriting valid state blindly.
2. **Freshness State Machine (Never show stale data as LIVE):**
   - Let `ageSeconds = (nowUtc - recordedAt) / 1000`.
   - `LIVE`: `ageSeconds <= liveThresholdSeconds` (default `60s`, adjusted so it is always `>= 1.5 * pollInterval` if polling).
   - `STALE`: `liveThresholdSeconds < ageSeconds <= staleThresholdSeconds` (default `300s`).
   - `OFFLINE`: `ageSeconds > staleThresholdSeconds` OR device reported offline/disconnected.
   - `UNKNOWN`: Device linked to vehicle, zero valid positions ever recorded.
   - Customer Matching & Display rule: Vehicles in `OFFLINE` or `UNKNOWN` cannot be shown as live moving matches; `STALE` vehicles show an explicit staleness badge and timestamp (`آخر تحديث منذ X دقيقة`) and incur heavy matching penalty or exclusion per Admin setting.
3. **Rate-Limit & Circuit Breaker Protection:**
   - Token-bucket limiter in `apps/worker` enforces vendor `maxRequestsPerMinute`.
   - On HTTP `429` or `5xx` streaks (e.g., 5 consecutive failures), open circuit breaker with exponential backoff + jitter and emit an Admin operational alert (`GpsProviderOutage` record).
4. **Credential Isolation:**
   - All iTrack credentials live solely in server/worker environment variables (`ITRACK_*`).
   - Never expose keys, tokens, or raw auth headers in API responses, frontend bundles, error messages, or logs.

---

## 5. Missing Vendor Specifications Required Before Live iTrack Implementation

The following items MUST be supplied from official company iTrack documentation before writing `ITrackGpsAdapter` HTTP/Webhook calls:

| # | Missing Specification | Why Needed |
|---|---|---|
| 1 | **Base URL(s)** (Sandbox/Staging & Production) | Configure environment-specific adapter endpoints |
| 2 | **Authentication Method & Token Lifecycle** (API Key header, Username/Password login, OAuth2, HMAC, Token TTL, Refresh endpoint) | Implement `authenticate()` and secure token caching in Redis |
| 3 | **Fleet / Devices List Endpoint & Schema** | Map external iTrack unit IDs / IMEIs / plate numbers to `GPSDevice` |
| 4 | **Latest Positions Endpoint(s) & Schema** (single bulk fleet call vs per-device endpoint) | Determine worker poll batching and parse lat/lng/speed/heading/timestamp |
| 5 | **Timestamp Format & Timezone** (Unix seconds/ms, ISO-8601 UTC, or local offset) | Guarantee accurate UTC normalization and freshness calculation |
| 6 | **Units of Measure** (speed in km/h vs knots vs m/s; heading in degrees; ignition/status flags) | Accurate `NormalizedGpsPosition` conversion |
| 7 | **API Rate Limits & Quotas** (req/sec, req/min, daily cap, `Retry-After` headers) | Configure safe polling cadence without risking account suspension |
| 8 | **Webhook / Push Support** (supported? payload schema? signature header & verification secret? retry semantics?) | Decide between Webhook-primary + fallback reconciliation poll vs Polling-only |
| 9 | **History / Playback Endpoint** (optional, for gap recovery after outages) | Implement `fetchPositionHistory()` backfill |
| 10 | **Sandbox / Test Account & Sample Payloads** | Build authentic `ITrackGpsAdapter` fixture tests and verify live integration |

---

## 6. Development & Test Isolation Policy

- **Development (`GPS_PROVIDER=mock`):** `MockGpsProvider` simulates realistic multi-vehicle movement along configured routes/coordinates, including intentional `STALE` and `OFFLINE` scenarios for UI & Matching verification.
- **Automated Tests:** Contract tests validate `GpsIngestionService` against canonical fixtures and will validate `ITrackGpsAdapter` against real sanitized JSON fixtures once official vendor docs are received.
- **Production Guard:** App startup fails fast or raises critical `/ready` degradation if `NODE_ENV=production` and `GPS_PROVIDER=mock` unless an explicit non-production override flag is set.
