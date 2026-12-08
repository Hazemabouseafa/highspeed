import { GpsErrorCode, type GpsSource, LocationFreshness } from '../enums.js';
import { toValidDate } from '../utils/formatting.js';

export interface RawVendorPosition {
  externalDeviceId: string;
  latitude: number;
  longitude: number;
  speed?: number | null;
  heading?: number | null;
  recordedAt: Date | string | number;
  receivedAt?: Date | string | number;
  source: GpsSource;
  isDeviceOffline?: boolean;
  rawPayloadHash?: string;
  metadata?: Record<string, unknown>;
}

export interface NormalizedGpsPosition {
  vehicleId: string;
  deviceId: string;
  externalDeviceId: string;
  latitude: number;
  longitude: number;
  speed: number | null;
  heading: number | null;
  recordedAt: Date;
  receivedAt: Date;
  source: GpsSource;
  locationFreshness: LocationFreshness;
  rawPayloadHash?: string;
}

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
  lastErrorCode: string | null;
  consecutiveFailures: number;
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
}

export interface GpsProviderAdapter {
  readonly providerKey: string;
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

export interface PreviousGpsReference {
  latitude: number;
  longitude: number;
  recordedAt: Date;
}

export interface FreshnessThresholds {
  liveThresholdSeconds: number;
  staleThresholdSeconds: number;
  maxClockSkewSeconds?: number;
  maxSpeedKmh?: number;
  previousPosition?: PreviousGpsReference | null;
}

export const DEFAULT_GPS_THRESHOLDS: Readonly<{
  liveThresholdSeconds: number;
  staleThresholdSeconds: number;
  maxClockSkewSeconds: number;
  maxSpeedKmh: number;
}> = {
  liveThresholdSeconds: 60,
  staleThresholdSeconds: 300,
  maxClockSkewSeconds: 120,
  maxSpeedKmh: 220,
};

export type GpsValidationFlag = 'TELEPORTATION_SPIKE';

export type NormalizeGpsFixResult =
  | {
      ok: true;
      position: NormalizedGpsPosition;
      flags: GpsValidationFlag[];
    }
  | {
      ok: false;
      errorCode: GpsErrorCode;
      locationFreshness: LocationFreshness;
      reason: string;
    };

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function classifyLocationFreshness(
  recordedAt: Date | null | undefined,
  nowUtc: Date,
  thresholds: Partial<FreshnessThresholds> = {},
  isDeviceOffline = false,
): LocationFreshness {
  if (!recordedAt || Number.isNaN(recordedAt.getTime())) {
    return LocationFreshness.UNKNOWN;
  }
  if (isDeviceOffline) {
    return LocationFreshness.OFFLINE;
  }

  const liveThreshold = thresholds.liveThresholdSeconds ?? DEFAULT_GPS_THRESHOLDS.liveThresholdSeconds;
  const staleThreshold =
    thresholds.staleThresholdSeconds ?? DEFAULT_GPS_THRESHOLDS.staleThresholdSeconds;
  const ageSeconds = (nowUtc.getTime() - recordedAt.getTime()) / 1000;

  if (ageSeconds <= liveThreshold) {
    return LocationFreshness.LIVE;
  }
  if (ageSeconds <= staleThreshold) {
    return LocationFreshness.STALE;
  }
  return LocationFreshness.OFFLINE;
}

export function normalizeAndClassifyGpsFix(
  raw: RawVendorPosition | null | undefined,
  vehicleId: string,
  deviceId: string,
  nowUtc: Date = new Date(),
  thresholds: Partial<FreshnessThresholds> = {},
): NormalizeGpsFixResult {
  if (!raw) {
    return {
      ok: false,
      errorCode: GpsErrorCode.GPS_INVALID_COORDINATES,
      locationFreshness: LocationFreshness.UNKNOWN,
      reason: 'Missing raw GPS fix payload',
    };
  }

  const { latitude, longitude } = raw;
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180 ||
    (latitude === 0 && longitude === 0)
  ) {
    return {
      ok: false,
      errorCode: GpsErrorCode.GPS_INVALID_COORDINATES,
      locationFreshness: LocationFreshness.UNKNOWN,
      reason: 'Invalid or Null Island GPS coordinates',
    };
  }

  const recordedAt = toValidDate(raw.recordedAt);
  const receivedAt = raw.receivedAt !== undefined ? toValidDate(raw.receivedAt) : nowUtc;
  if (!recordedAt || !receivedAt) {
    return {
      ok: false,
      errorCode: GpsErrorCode.GPS_CLOCK_SKEW,
      locationFreshness: LocationFreshness.UNKNOWN,
      reason: 'Invalid GPS timestamp',
    };
  }

  const maxClockSkew = thresholds.maxClockSkewSeconds ?? DEFAULT_GPS_THRESHOLDS.maxClockSkewSeconds;
  const referenceNowMs = Math.min(receivedAt.getTime(), nowUtc.getTime());
  if (recordedAt.getTime() - referenceNowMs > maxClockSkew * 1000) {
    return {
      ok: false,
      errorCode: GpsErrorCode.GPS_CLOCK_SKEW,
      locationFreshness: LocationFreshness.UNKNOWN,
      reason: `GPS timestamp exceeds +${maxClockSkew}s clock skew tolerance`,
    };
  }

  const speed =
    raw.speed !== null &&
    raw.speed !== undefined &&
    typeof raw.speed === 'number' &&
    Number.isFinite(raw.speed) &&
    raw.speed >= 0
      ? raw.speed
      : null;

  const heading =
    raw.heading !== null &&
    raw.heading !== undefined &&
    typeof raw.heading === 'number' &&
    Number.isFinite(raw.heading)
      ? (((raw.heading % 360) + 360) % 360)
      : null;

  const locationFreshness = classifyLocationFreshness(
    recordedAt,
    nowUtc,
    thresholds,
    Boolean(raw.isDeviceOffline),
  );

  const flags: GpsValidationFlag[] = [];
  const prev = thresholds.previousPosition;
  if (prev && recordedAt.getTime() > prev.recordedAt.getTime()) {
    const elapsedHours = (recordedAt.getTime() - prev.recordedAt.getTime()) / 3_600_000;
    const distanceKm = haversineKm(prev.latitude, prev.longitude, latitude, longitude);
    const maxSpeedKmh = thresholds.maxSpeedKmh ?? DEFAULT_GPS_THRESHOLDS.maxSpeedKmh;
    if (elapsedHours > 0 && distanceKm / elapsedHours > maxSpeedKmh) {
      flags.push('TELEPORTATION_SPIKE');
    }
  }

  const position: NormalizedGpsPosition = {
    vehicleId,
    deviceId,
    externalDeviceId: raw.externalDeviceId,
    latitude,
    longitude,
    speed,
    heading,
    recordedAt,
    receivedAt,
    source: raw.source,
    locationFreshness,
    ...(raw.rawPayloadHash !== undefined ? { rawPayloadHash: raw.rawPayloadHash } : {}),
  };

  return { ok: true, position, flags };
}
