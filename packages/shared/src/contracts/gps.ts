import {
  GPS_PROVIDER_MODES,
  GpsErrorCode,
  GpsProviderMode,
  type GpsSource,
  LocationFreshness,
  TELEMETRY_MODES,
  TelemetryMode,
  type VehicleStatus,
  deriveTelemetryMode,
  isManualGpsSource,
} from '../enums.js';
import { toValidDate } from '../utils/formatting.js';

export {
  GPS_PROVIDER_MODES,
  GpsProviderMode,
  TELEMETRY_MODES,
  TelemetryMode,
  deriveTelemetryMode,
  isManualGpsSource,
};
export type { VehicleManualLocationInput as ManualLocationUpdateInput } from '../schemas/gps.js';

export interface CairoHubPreset {
  code: string;
  nameAr: string;
  nameEn: string;
  latitude: number;
  longitude: number;
}

/**
 * Canonical Greater Cairo & Giza transit hub coordinates shared across
 * landing corridor presets, Admin map pinning, and Driver 1-tap check-in.
 */
export const CAIRO_HUB_PRESETS = [
  {
    code: 'RAMSES',
    nameAr: 'محطة رمسيس',
    nameEn: 'Ramses Station',
    latitude: 30.0626,
    longitude: 31.2467,
  },
  {
    code: 'MAADI',
    nameAr: 'المعادي',
    nameEn: 'Maadi',
    latitude: 29.9602,
    longitude: 31.2569,
  },
  {
    code: 'NASR_CITY',
    nameAr: 'مدينة نصر',
    nameEn: 'Nasr City',
    latitude: 30.0561,
    longitude: 31.3301,
  },
  {
    code: 'FIFTH_SETTLEMENT',
    nameAr: 'التجمع الخامس - القاهرة الجديدة',
    nameEn: 'Fifth Settlement / New Cairo',
    latitude: 30.0074,
    longitude: 31.4913,
  },
  {
    code: 'SHEIKH_ZAYED',
    nameAr: 'الشيخ زايد',
    nameEn: 'Sheikh Zayed',
    latitude: 30.0507,
    longitude: 30.9761,
  },
  {
    code: 'SIXTH_OCTOBER',
    nameAr: '6 أكتوبر - الحصري',
    nameEn: '6th of October',
    latitude: 29.9728,
    longitude: 30.9437,
  },
  {
    code: 'GIZA_SQUARE',
    nameAr: 'ميدان الجيزة',
    nameEn: 'Giza Square',
    latitude: 30.0131,
    longitude: 31.2089,
  },
  {
    code: 'CAIRO_UNIVERSITY',
    nameAr: 'جامعة القاهرة',
    nameEn: 'Cairo University',
    latitude: 30.0273,
    longitude: 31.2086,
  },
  {
    code: 'DOKKI_MOHANDESSIN',
    nameAr: 'الدقي والمهندسين',
    nameEn: 'Dokki / Mohandessin',
    latitude: 30.0446,
    longitude: 31.2084,
  },
  {
    code: 'HELIOPOLIS',
    nameAr: 'مصر الجديدة - هليوبوليس',
    nameEn: 'Heliopolis',
    latitude: 30.091,
    longitude: 31.3292,
  },
] as const satisfies readonly CairoHubPreset[];

export type CairoHubCode = (typeof CAIRO_HUB_PRESETS)[number]['code'];

/**
 * Looks up a canonical Greater Cairo hub preset by case-insensitive code.
 */
export function findCairoHubPreset(code: string): CairoHubPreset | undefined {
  const normalized = code.trim().toUpperCase();
  return CAIRO_HUB_PRESETS.find((hub) => hub.code === normalized);
}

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
  deviceId: string | null;
  externalDeviceId?: string | null;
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

export interface GpsPositionDto {
  id: string;
  vehicleId: string;
  deviceId: string | null;
  externalDeviceId?: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  source: GpsSource;
  freshnessAtIngest: LocationFreshness;
  isSpikeFlagged: boolean;
  rawPayloadHash: string | null;
  recordedAt: Date | string;
  receivedAt: Date | string;
}

export interface LiveVehiclePositionDto {
  vehicleId: string;
  plateNumber: string;
  fleetCode: string;
  make: string;
  model: string;
  vehicleType: string;
  seatCapacity: number;
  status: VehicleStatus;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  positionSource: GpsSource | null;
  manualZoneNameAr: string | null;
  isManualDispatchEnabled: boolean;
  telemetryMode: TelemetryMode;
  lastGpsRecordedAt: Date | string | null;
  lastGpsReceivedAt: Date | string | null;
  ageSeconds: number | null;
  device: {
    id: string;
    providerKey: string;
    externalDeviceId: string;
    isActive: boolean;
    lastSeenAt: Date | string | null;
  } | null;
  currentDriver: {
    driverId: string;
    fullName: string;
    phone: string;
  } | null;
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
  positionSource?: GpsSource | null,
): LocationFreshness {
  if (!recordedAt || Number.isNaN(recordedAt.getTime())) {
    return LocationFreshness.UNKNOWN;
  }
  if (isManualGpsSource(positionSource)) {
    return LocationFreshness.LIVE;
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
  deviceId: string | null,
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
    raw.source,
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
