import type { DriverStatus, UserAccountStatus } from '@prisma/client';
import { DRIVER_STATUSES, type UserRole } from '@smart-fleet/shared/enums';
import { egyptPhoneSchema } from '@smart-fleet/shared/schemas/booking';
import { z } from 'zod';
import { USER_ACCOUNT_STATUSES } from '../users/users.schemas';
import {
  toVehicleDto,
  type VehicleDto,
  type VehicleRowForDto,
} from '../vehicles/vehicles.schemas';

export const DRIVER_CREATE_STATUSES = ['ACTIVE', 'OFF_DUTY'] as const;

export const driverIdParamSchema = z.string().uuid('معرف السائق غير صالح');

const optionalEmailSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().toLowerCase().email('يرجى إدخال بريد إلكتروني صحيح').max(255).nullable().optional(),
);

const isoDateSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim().length > 0 ? new Date(value.trim()) : value),
  z.date({ message: 'تاريخ انتهاء الرخصة غير صالح' }),
);

export const listDriversQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(DRIVER_STATUSES).optional(),
  isAvailableForFlexible: z.preprocess(
    (val) => (val === 'true' ? true : val === 'false' ? false : val),
    z.boolean().optional(),
  ),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListDriversQuery = z.infer<typeof listDriversQuerySchema>;

export const createDriverNewUserSchema = z.object({
  fullName: z.string().trim().min(2, 'الاسم الكامل مطلوب').max(160),
  phone: egyptPhoneSchema,
  email: optionalEmailSchema,
  password: z
    .string()
    .min(8, 'كلمة المرور يجب أن تكون 8 أحرف على الأقل')
    .max(128, 'كلمة المرور طويلة جداً'),
  preferredLocale: z.enum(['ar', 'en']).default('ar'),
});

export type CreateDriverNewUserInput = z.infer<typeof createDriverNewUserSchema>;

export const createDriverSchema = z
  .object({
    userId: z.string().uuid('معرف المستخدم غير صالح').optional(),
    user: createDriverNewUserSchema.optional(),
    licenseNumber: z.string().trim().min(3, 'رقم رخصة القيادة مطلوب').max(64),
    licenseExpiryAt: isoDateSchema,
    nationalIdLast4: z
      .string()
      .trim()
      .regex(/^\d{4}$/, 'آخر 4 أرقام من الرقم القومي مطلوبة')
      .nullable()
      .optional(),
    status: z.enum(DRIVER_CREATE_STATUSES).default('OFF_DUTY'),
    isAvailableForFlexible: z.boolean().default(true),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    const hasUserId = data.userId !== undefined;
    const hasNewUser = data.user !== undefined;
    if (hasUserId === hasNewUser) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: hasUserId ? ['user'] : ['userId'],
        message: 'يجب تحديد userId لمستخدم حالي أو كائن user لإنشاء حساب سائق جديد (وليس كلاهما)',
      });
    }
  });

export type CreateDriverInput = z.infer<typeof createDriverSchema>;

export const updateDriverSchema = z
  .object({
    licenseNumber: z.string().trim().min(3).max(64).optional(),
    licenseExpiryAt: isoDateSchema.optional(),
    nationalIdLast4: z
      .string()
      .trim()
      .regex(/^\d{4}$/, 'آخر 4 أرقام من الرقم القومي مطلوبة')
      .nullable()
      .optional(),
    status: z.enum(DRIVER_STATUSES).optional(),
    userStatus: z.enum(USER_ACCOUNT_STATUSES).optional(),
    archiveUser: z.boolean().optional(),
    isAvailableForFlexible: z.boolean().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine(
    ({ reason: _reason, ...updatable }) =>
      Object.values(updatable).some((entry) => entry !== undefined),
    {
      message: 'يجب توفير حقل واحد على الأقل للتحديث',
    },
  );

export type UpdateDriverInput = z.infer<typeof updateDriverSchema>;

export interface DriverCurrentAssignmentSummaryDto {
  id: string;
  vehicleId: string;
  assignedAt: Date;
  isCurrent: boolean;
  notes: string | null;
  vehicle: VehicleDto;
}

export interface DriverDto {
  id: string;
  userId: string;
  licenseNumber: string;
  licenseExpiryAt: Date;
  nationalIdLast4: string | null;
  status: DriverStatus;
  isAvailableForFlexible: boolean;
  notes: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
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
  currentAssignment: DriverCurrentAssignmentSummaryDto | null;
}

export interface DriverSelfVehicleDto {
  driverId: string;
  assigned: boolean;
  assignment: {
    id: string;
    vehicleId: string;
    assignedAt: Date;
    isCurrent: boolean;
    notes: string | null;
  } | null;
  vehicle: VehicleDto | null;
}

export interface PaginatedDriversResponse {
  items: DriverDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DriverRowForDto {
  id: string;
  userId: string;
  licenseNumber: string;
  licenseExpiryAt: Date;
  nationalIdLast4: string | null;
  status: DriverStatus;
  isAvailableForFlexible: boolean;
  notes: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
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
  vehicleAssignments?: Array<{
    id: string;
    vehicleId: string;
    assignedAt: Date;
    isCurrent: boolean;
    notes: string | null;
    vehicle: VehicleRowForDto;
  }>;
}

export function toDriverDto(row: DriverRowForDto): DriverDto {
  const active = row.vehicleAssignments?.[0] ?? null;
  return {
    id: row.id,
    userId: row.userId,
    licenseNumber: row.licenseNumber,
    licenseExpiryAt: row.licenseExpiryAt,
    nationalIdLast4: row.nationalIdLast4 ?? null,
    status: row.status,
    isAvailableForFlexible: row.isAvailableForFlexible,
    notes: row.notes ?? null,
    archivedAt: row.archivedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    user: {
      id: row.user.id,
      fullName: row.user.fullName,
      phone: row.user.phone,
      email: row.user.email,
      primaryRole: row.user.primaryRole,
      status: row.user.status,
      preferredLocale: row.user.preferredLocale,
      archivedAt: row.user.archivedAt ?? null,
    },
    currentAssignment:
      active && active.vehicle
        ? {
            id: active.id,
            vehicleId: active.vehicleId,
            assignedAt: active.assignedAt,
            isCurrent: active.isCurrent,
            notes: active.notes ?? null,
            vehicle: toVehicleDto(active.vehicle),
          }
        : null,
  };
}
