import type {
  DriverStatus,
  GpsSource as PrismaGpsSource,
  LocationFreshness,
  UserAccountStatus,
  VehicleStatus,
} from '@prisma/client';
import {
  VEHICLE_STATUSES,
  deriveTelemetryMode,
  type GpsSource as SharedGpsSource,
  type LocationFreshness as SharedLocationFreshness,
  type TelemetryMode,
  type UserRole,
} from '@smart-fleet/shared/enums';
export {
  VehicleManualLocationSchema,
  type VehicleManualLocationInput,
} from '@smart-fleet/shared/schemas/gps';
import { z } from 'zod';

export const VEHICLE_CREATE_STATUSES = ['ACTIVE', 'MAINTENANCE'] as const;

export const vehicleIdParamSchema = z.string().uuid('معرف المركبة غير صالح');

export const listVehiclesQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(VEHICLE_STATUSES).optional(),
  vehicleType: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListVehiclesQuery = z.infer<typeof listVehiclesQuerySchema>;

export const createVehicleSchema = z.object({
  plateNumber: z.string().trim().min(2, 'رقم اللوحة مطلوب').max(32),
  fleetCode: z.string().trim().min(2, 'كود الأسطول مطلوب').max(32),
  make: z.string().trim().min(1, 'الشركة المصنعة مطلوبة').max(80),
  model: z.string().trim().min(1, 'الموديل مطلوب').max(80),
  modelYear: z.number().int().min(1980).max(2100).nullable().optional(),
  color: z.string().trim().min(1).max(40).nullable().optional(),
  vehicleType: z.string().trim().min(1, 'نوع المركبة مطلوب').max(40),
  seatCapacity: z
    .number()
    .int('سعة المقاعد يجب أن تكون عدداً صحيحاً')
    .min(1, 'سعة المقاعد يجب أن تكون 1 على الأقل')
    .max(100, 'سعة المقاعد يجب ألا تتجاوز 100'),
  status: z.enum(VEHICLE_CREATE_STATUSES).default('ACTIVE'),
});

export type CreateVehicleInput = z.infer<typeof createVehicleSchema>;

export const updateVehicleSchema = z
  .object({
    plateNumber: z.string().trim().min(2).max(32).optional(),
    fleetCode: z.string().trim().min(2).max(32).optional(),
    make: z.string().trim().min(1).max(80).optional(),
    model: z.string().trim().min(1).max(80).optional(),
    modelYear: z.number().int().min(1980).max(2100).nullable().optional(),
    color: z.string().trim().min(1).max(40).nullable().optional(),
    vehicleType: z.string().trim().min(1).max(40).optional(),
    seatCapacity: z
      .number()
      .int('سعة المقاعد يجب أن تكون عدداً صحيحاً')
      .min(1, 'سعة المقاعد يجب أن تكون 1 على الأقل')
      .max(100, 'سعة المقاعد يجب ألا تتجاوز 100')
      .optional(),
    status: z.enum(VEHICLE_STATUSES).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine(
    ({ reason: _reason, ...updatable }) =>
      Object.values(updatable).some((entry) => entry !== undefined),
    {
      message: 'يجب توفير حقل واحد على الأقل للتحديث',
    },
  );

export type UpdateVehicleInput = z.infer<typeof updateVehicleSchema>;

export const assignDriverSchema = z.object({
  driverId: z.string().uuid('معرف السائق غير صالح'),
  notes: z.string().trim().max(500).nullable().optional(),
});

export type AssignDriverInput = z.infer<typeof assignDriverSchema>;

export const unassignDriverSchema = z.preprocess(
  (val) => (val === undefined || val === null ? {} : val),
  z.object({
    reason: z.string().trim().max(500).nullable().optional(),
  }),
);

export type UnassignDriverInput = z.infer<typeof unassignDriverSchema>;

export const listVehicleAssignmentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListVehicleAssignmentsQuery = z.infer<typeof listVehicleAssignmentsQuerySchema>;

export const SAFE_VEHICLE_SELECT = {
  id: true,
  plateNumber: true,
  fleetCode: true,
  make: true,
  model: true,
  modelYear: true,
  color: true,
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
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const SAFE_DRIVER_SUMMARY_USER_SELECT = {
  id: true,
  fullName: true,
  phone: true,
  email: true,
  primaryRole: true,
  status: true,
  preferredLocale: true,
  archivedAt: true,
} as const;

export const SAFE_ASSIGNED_BY_USER_SELECT = {
  id: true,
  fullName: true,
  primaryRole: true,
} as const;

export interface VehicleDto {
  id: string;
  plateNumber: string;
  fleetCode: string;
  make: string;
  model: string;
  modelYear: number | null;
  color: string | null;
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
  positionSource: SharedGpsSource | null;
  manualZoneNameAr: string | null;
  isManualDispatchEnabled: boolean;
  telemetryMode: TelemetryMode;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface VehicleAssignmentDriverSummaryDto {
  id: string;
  userId: string;
  licenseNumber: string;
  licenseExpiryAt: Date;
  status: DriverStatus;
  user: {
    id: string;
    fullName: string;
    phone: string;
    email: string | null;
    primaryRole: UserRole;
    status: UserAccountStatus;
    preferredLocale: string;
    archivedAt: Date | null;
  };
}

export interface VehicleAssignmentDto {
  id: string;
  vehicleId: string;
  driverId: string;
  assignedByUserId: string | null;
  assignedAt: Date;
  unassignedAt: Date | null;
  isCurrent: boolean;
  notes: string | null;
  createdAt: Date;
  vehicle?: VehicleDto;
  driver?: VehicleAssignmentDriverSummaryDto;
  assignedByUser?: {
    id: string;
    fullName: string;
    primaryRole: UserRole;
  } | null;
}

export interface VehicleWithCurrentAssignmentDto extends VehicleDto {
  currentAssignment: VehicleAssignmentDto | null;
}

export interface PaginatedVehiclesResponse {
  items: VehicleWithCurrentAssignmentDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedVehicleAssignmentsResponse {
  items: VehicleAssignmentDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface VehicleRowForDto {
  id: string;
  plateNumber: string;
  fleetCode: string;
  make: string;
  model: string;
  modelYear: number | null;
  color: string | null;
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
  positionSource?: PrismaGpsSource | SharedGpsSource | null;
  manualZoneNameAr?: string | null;
  isManualDispatchEnabled?: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  assignments?: VehicleAssignmentRowForDto[];
}

export interface VehicleAssignmentRowForDto {
  id: string;
  vehicleId: string;
  driverId: string;
  assignedByUserId: string | null;
  assignedAt: Date;
  unassignedAt: Date | null;
  isCurrent: boolean;
  notes: string | null;
  createdAt: Date;
  vehicle?: VehicleRowForDto | null;
  driver?: {
    id: string;
    userId: string;
    licenseNumber: string;
    licenseExpiryAt: Date;
    status: DriverStatus;
    user: {
      id: string;
      fullName: string;
      phone: string;
      email: string | null;
      primaryRole: UserRole;
      status: UserAccountStatus;
      preferredLocale: string;
      archivedAt: Date | null;
    };
  } | null;
  assignedByUser?: {
    id: string;
    fullName: string;
    primaryRole: UserRole;
  } | null;
}

export function toVehicleDto(row: VehicleRowForDto): VehicleDto {
  const positionSource = (row.positionSource ?? null) as SharedGpsSource | null;
  const hasCoordinates = row.lastLatitude != null && row.lastLongitude != null;
  return {
    id: row.id,
    plateNumber: row.plateNumber,
    fleetCode: row.fleetCode,
    make: row.make,
    model: row.model,
    modelYear: row.modelYear ?? null,
    color: row.color ?? null,
    vehicleType: row.vehicleType,
    seatCapacity: row.seatCapacity,
    status: row.status,
    lastLatitude: row.lastLatitude ?? null,
    lastLongitude: row.lastLongitude ?? null,
    lastSpeedKmh: row.lastSpeedKmh ?? null,
    lastHeadingDeg: row.lastHeadingDeg ?? null,
    lastGpsRecordedAt: row.lastGpsRecordedAt ?? null,
    lastGpsReceivedAt: row.lastGpsReceivedAt ?? null,
    locationFreshness: row.locationFreshness,
    positionSource,
    manualZoneNameAr: row.manualZoneNameAr ?? null,
    isManualDispatchEnabled: row.isManualDispatchEnabled ?? true,
    telemetryMode: deriveTelemetryMode(
      row.locationFreshness as SharedLocationFreshness,
      positionSource,
      hasCoordinates,
    ),
    archivedAt: row.archivedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toVehicleAssignmentDto(row: VehicleAssignmentRowForDto): VehicleAssignmentDto {
  return {
    id: row.id,
    vehicleId: row.vehicleId,
    driverId: row.driverId,
    assignedByUserId: row.assignedByUserId ?? null,
    assignedAt: row.assignedAt,
    unassignedAt: row.unassignedAt ?? null,
    isCurrent: row.isCurrent,
    notes: row.notes ?? null,
    createdAt: row.createdAt,
    ...(row.vehicle ? { vehicle: toVehicleDto(row.vehicle) } : {}),
    ...(row.driver
      ? {
          driver: {
            id: row.driver.id,
            userId: row.driver.userId,
            licenseNumber: row.driver.licenseNumber,
            licenseExpiryAt: row.driver.licenseExpiryAt,
            status: row.driver.status,
            user: {
              id: row.driver.user.id,
              fullName: row.driver.user.fullName,
              phone: row.driver.user.phone,
              email: row.driver.user.email,
              primaryRole: row.driver.user.primaryRole,
              status: row.driver.user.status,
              preferredLocale: row.driver.user.preferredLocale,
              archivedAt: row.driver.user.archivedAt ?? null,
            },
          },
        }
      : {}),
    ...(row.assignedByUser !== undefined
      ? {
          assignedByUser: row.assignedByUser
            ? {
                id: row.assignedByUser.id,
                fullName: row.assignedByUser.fullName,
                primaryRole: row.assignedByUser.primaryRole,
              }
            : null,
        }
      : {}),
  };
}

export function toVehicleWithAssignmentDto(
  row: VehicleRowForDto,
): VehicleWithCurrentAssignmentDto {
  const active = row.assignments?.[0] ?? null;
  return {
    ...toVehicleDto(row),
    currentAssignment: active ? toVehicleAssignmentDto(active) : null,
  };
}
