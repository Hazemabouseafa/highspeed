import type { GpsSource, LocationFreshness, VehicleStatus } from '@prisma/client';
import {
  GPS_SOURCES,
  LOCATION_FRESHNESS_VALUES,
  type GpsSource as SharedGpsSource,
  type TelemetryMode,
} from '@smart-fleet/shared/enums';
import { z } from 'zod';
import { redactSensitiveData, redactSensitiveText } from '../../common/utils/redact';

export const GPS_PROVIDER_KEYS = ['mock', 'itrack'] as const;
export type GpsProviderKey = (typeof GPS_PROVIDER_KEYS)[number];

export const GPS_FRESHNESS_THRESHOLDS_SETTING_KEY = 'gps.freshness_thresholds';

export const gpsDeviceIdParamSchema = z.string().uuid('معرف جهاز التتبع غير صالح');
export const gpsVehicleIdParamSchema = z.string().uuid('معرف المركبة غير صالح');

const booleanQuerySchema = z.preprocess(
  (val) => (val === 'true' ? true : val === 'false' ? false : val),
  z.boolean().optional(),
);

export const createGpsDeviceSchema = z.object({
  providerKey: z.enum(GPS_PROVIDER_KEYS).optional(),
  externalDeviceId: z
    .string({ message: 'معرف الجهاز الخارجي مطلوب' })
    .trim()
    .min(1, 'معرف الجهاز الخارجي مطلوب')
    .max(128, 'معرف الجهاز الخارجي يجب ألا يتجاوز 128 حرفاً'),
  imei: z.string().trim().min(1).max(32).nullable().optional(),
  label: z.string().trim().min(1).max(120).nullable().optional(),
  vehicleId: z.string().uuid('معرف المركبة غير صالح').nullable().optional(),
  isActive: z.boolean().default(true),
  metadata: z.record(z.unknown()).nullable().optional(),
});

export type CreateGpsDeviceInput = z.infer<typeof createGpsDeviceSchema>;

export const updateGpsDeviceSchema = z
  .object({
    imei: z.string().trim().min(1).max(32).nullable().optional(),
    label: z.string().trim().min(1).max(120).nullable().optional(),
    isActive: z.boolean().optional(),
    vehicleId: z.string().uuid('معرف المركبة غير صالح').nullable().optional(),
    metadata: z.record(z.unknown()).nullable().optional(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .refine(
    ({ reason: _reason, ...updatable }) =>
      Object.values(updatable).some((entry) => entry !== undefined),
    {
      message: 'يجب توفير حقل واحد على الأقل للتحديث',
    },
  );

export type UpdateGpsDeviceInput = z.infer<typeof updateGpsDeviceSchema>;

export const listGpsDevicesQuerySchema = z.object({
  providerKey: z.enum(GPS_PROVIDER_KEYS).optional(),
  isActive: booleanQuerySchema,
  freshness: z.enum(LOCATION_FRESHNESS_VALUES).optional(),
  linked: booleanQuerySchema,
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListGpsDevicesQuery = z.infer<typeof listGpsDevicesQuerySchema>;

export const listLivePositionsQuerySchema = z.object({
  freshness: z.enum(LOCATION_FRESHNESS_VALUES).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ListLivePositionsQuery = z.infer<typeof listLivePositionsQuerySchema>;

export const vehicleGpsHistoryQuerySchema = z
  .object({
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    includeSpikes: booleanQuerySchema,
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine(
    (q) => {
      if (!q.from || !q.to) return true;
      return Date.parse(q.from) <= Date.parse(q.to);
    },
    {
      message: 'تاريخ البداية from يجب أن يكون أقدم من أو يساوي تاريخ النهاية to',
      path: ['from'],
    },
  );

export type VehicleGpsHistoryQuery = z.infer<typeof vehicleGpsHistoryQuerySchema>;

export const pollNowBodySchema = z.preprocess(
  (val) => (val === undefined || val === null ? {} : val),
  z.object({
    externalDeviceIds: z.array(z.string().trim().min(1).max(128)).max(500).optional(),
  }),
);

export type PollNowBodyInput = z.infer<typeof pollNowBodySchema>;

export const gpsThresholdsSettingSchema = z.object({
  liveThresholdSeconds: z.number().int().min(10).max(600).default(60),
  staleThresholdSeconds: z.number().int().min(30).max(3600).default(300),
  maxClockSkewSeconds: z.number().int().min(10).max(600).default(120),
  maxSpeedKmh: z.number().min(60).max(400).default(220),
});

export const canonicalVendorPositionFixtureSchema = z.object({
  externalDeviceId: z.string().trim().min(1).max(128),
  latitude: z.number(),
  longitude: z.number(),
  speed: z.number().nullable().optional(),
  heading: z.number().nullable().optional(),
  recordedAt: z.union([z.date(), z.string(), z.number()]),
  receivedAt: z.union([z.date(), z.string(), z.number()]).optional(),
  source: z.enum(GPS_SOURCES).optional(),
  isDeviceOffline: z.boolean().optional(),
  rawPayloadHash: z.string().trim().min(1).max(128).optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const SAFE_GPS_VEHICLE_SUMMARY_SELECT = {
  id: true,
  plateNumber: true,
  fleetCode: true,
  make: true,
  model: true,
  vehicleType: true,
  seatCapacity: true,
  status: true,
  lastLatitude: true,
  lastLongitude: true,
  lastSpeedKmh: true,
  lastHeadingDeg: true,
  lastGpsRecordedAt: true,
  lastGpsReceivedAt: true,
  locationFreshness: true,
  positionSource: true,
  manualZoneNameAr: true,
  isManualDispatchEnabled: true,
} as const;

export const SAFE_GPS_DEVICE_SELECT = {
  id: true,
  providerKey: true,
  externalDeviceId: true,
  imei: true,
  label: true,
  vehicleId: true,
  isActive: true,
  lastSeenAt: true,
  lastFreshness: true,
  metadata: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const SAFE_GPS_POSITION_SELECT = {
  id: true,
  vehicleId: true,
  deviceId: true,
  latitude: true,
  longitude: true,
  speedKmh: true,
  headingDeg: true,
  source: true,
  freshnessAtIngest: true,
  isSpikeFlagged: true,
  rawPayloadHash: true,
  recordedAt: true,
  receivedAt: true,
} as const;

export const SAFE_GPS_OUTAGE_SELECT = {
  id: true,
  providerKey: true,
  errorCode: true,
  circuitState: true,
  consecutiveFailures: true,
  message: true,
  startedAt: true,
  resolvedAt: true,
  createdAt: true,
} as const;

export interface GpsVehicleSummaryDto {
  id: string;
  plateNumber: string;
  fleetCode: string;
  make: string;
  model: string;
  vehicleType: string;
  seatCapacity: number;
  status: VehicleStatus;
  lastLatitude: number | null;
  lastLongitude: number | null;
  lastSpeedKmh: number | null;
  lastHeadingDeg: number | null;
  lastGpsRecordedAt: Date | null;
  lastGpsReceivedAt: Date | null;
  locationFreshness: LocationFreshness;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  isManualDispatchEnabled?: boolean;
}

export interface GpsDeviceDto {
  id: string;
  providerKey: string;
  externalDeviceId: string;
  imei: string | null;
  label: string | null;
  vehicleId: string | null;
  isActive: boolean;
  lastSeenAt: Date | null;
  lastFreshness: LocationFreshness;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
  vehicle?: GpsVehicleSummaryDto | null;
}

export interface PaginatedGpsDevicesResponse {
  items: GpsDeviceDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface GpsPositionDto {
  id: string;
  vehicleId: string;
  deviceId: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  source: GpsSource;
  freshnessAtIngest: LocationFreshness;
  isSpikeFlagged: boolean;
  rawPayloadHash: string | null;
  recordedAt: Date;
  receivedAt: Date;
}

export interface PaginatedGpsHistoryResponse {
  vehicleId: string;
  items: GpsPositionDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface GpsProviderOutageDto {
  id: string;
  providerKey: string;
  errorCode: string;
  circuitState: string;
  consecutiveFailures: number;
  message: string;
  startedAt: Date;
  resolvedAt: Date | null;
  createdAt: Date;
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
  positionSource: SharedGpsSource | null;
  manualZoneNameAr: string | null;
  isManualDispatchEnabled: boolean;
  telemetryMode: TelemetryMode;
  lastGpsRecordedAt: Date | null;
  lastGpsReceivedAt: Date | null;
  ageSeconds: number | null;
  device: {
    id: string;
    providerKey: string;
    externalDeviceId: string;
    isActive: boolean;
    lastSeenAt: Date | null;
  } | null;
  currentDriver: {
    driverId: string;
    fullName: string;
    phone: string;
  } | null;
}

export interface LivePositionsResponse {
  items: LiveVehiclePositionDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: Record<LocationFreshness, number>;
  generatedAtUtc: string;
}

export interface GpsDeviceRowForDto {
  id: string;
  providerKey: string;
  externalDeviceId: string;
  imei: string | null;
  label: string | null;
  vehicleId: string | null;
  isActive: boolean;
  lastSeenAt: Date | null;
  lastFreshness: LocationFreshness;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
  vehicle?: GpsVehicleSummaryDto | null;
}

export interface GpsOutageRowForDto {
  id: string;
  providerKey: string;
  errorCode: string;
  circuitState: string;
  consecutiveFailures: number;
  message: string;
  startedAt: Date;
  resolvedAt: Date | null;
  createdAt: Date;
}

export function sanitizeGpsMetadata(value: unknown): Record<string, unknown> | null {
  if (value === null || value === undefined) {
    return null;
  }
  const redacted = redactSensitiveData(value);
  if (typeof redacted === 'object' && redacted !== null && !Array.isArray(redacted)) {
    return redacted as Record<string, unknown>;
  }
  return null;
}

export function toGpsDeviceDto(row: GpsDeviceRowForDto): GpsDeviceDto {
  return {
    id: row.id,
    providerKey: row.providerKey,
    externalDeviceId: row.externalDeviceId,
    imei: row.imei ?? null,
    label: row.label ?? null,
    vehicleId: row.vehicleId ?? null,
    isActive: row.isActive,
    lastSeenAt: row.lastSeenAt ?? null,
    lastFreshness: row.lastFreshness,
    metadata: sanitizeGpsMetadata(row.metadata),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.vehicle !== undefined
      ? {
          vehicle: row.vehicle
            ? {
                id: row.vehicle.id,
                plateNumber: row.vehicle.plateNumber,
                fleetCode: row.vehicle.fleetCode,
                make: row.vehicle.make,
                model: row.vehicle.model,
                vehicleType: row.vehicle.vehicleType,
                seatCapacity: row.vehicle.seatCapacity,
                status: row.vehicle.status,
                lastLatitude: row.vehicle.lastLatitude ?? null,
                lastLongitude: row.vehicle.lastLongitude ?? null,
                lastSpeedKmh: row.vehicle.lastSpeedKmh ?? null,
                lastHeadingDeg: row.vehicle.lastHeadingDeg ?? null,
                lastGpsRecordedAt: row.vehicle.lastGpsRecordedAt ?? null,
                lastGpsReceivedAt: row.vehicle.lastGpsReceivedAt ?? null,
                locationFreshness: row.vehicle.locationFreshness,
                positionSource: row.vehicle.positionSource ?? null,
                manualZoneNameAr: row.vehicle.manualZoneNameAr ?? null,
                isManualDispatchEnabled: row.vehicle.isManualDispatchEnabled ?? true,
              }
            : null,
        }
      : {}),
  };
}

export function toGpsOutageDto(row: GpsOutageRowForDto): GpsProviderOutageDto {
  return {
    id: row.id,
    providerKey: row.providerKey,
    errorCode: row.errorCode,
    circuitState: row.circuitState,
    consecutiveFailures: row.consecutiveFailures,
    message: redactSensitiveText(row.message),
    startedAt: row.startedAt,
    resolvedAt: row.resolvedAt ?? null,
    createdAt: row.createdAt,
  };
}
