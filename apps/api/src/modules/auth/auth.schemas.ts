import type { UserAccountStatus } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import { egyptPhoneSchema } from '@smart-fleet/shared/schemas/booking';
import { z } from 'zod';

const optionalEmailSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().toLowerCase().email('يرجى إدخال بريد إلكتروني صحيح').max(255).nullable().optional(),
);

export const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'الاسم الكامل مطلوب').max(160),
  phone: egyptPhoneSchema,
  email: optionalEmailSchema,
  password: z
    .string()
    .min(8, 'كلمة المرور يجب أن تكون 8 أحرف على الأقل')
    .max(128, 'كلمة المرور طويلة جداً'),
  preferredLocale: z.enum(['ar', 'en']).default('ar'),
});

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'يرجى إدخال رقم الهاتف أو البريد الإلكتروني').max(255),
  password: z.string().min(1, 'كلمة المرور مطلوبة').max(128),
});

export type LoginInput = z.infer<typeof loginSchema>;

export interface PublicUserDto {
  id: string;
  email: string | null;
  phone: string;
  fullName: string;
  primaryRole: UserRole;
  status: UserAccountStatus;
  preferredLocale: string;
  driverId: string | null;
  emailVerifiedAt: Date | null;
  phoneVerifiedAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface UserRowForDto {
  id: string;
  email: string | null;
  phone: string;
  fullName: string;
  primaryRole: UserRole;
  status: UserAccountStatus;
  preferredLocale: string;
  emailVerifiedAt: Date | null;
  phoneVerifiedAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  driverProfile?: { id: string } | null;
}

export function toPublicUser(user: UserRowForDto, driverIdOverride?: string | null): PublicUserDto {
  return {
    id: user.id,
    email: user.email,
    phone: user.phone,
    fullName: user.fullName,
    primaryRole: user.primaryRole,
    status: user.status,
    preferredLocale: user.preferredLocale,
    driverId: driverIdOverride !== undefined ? driverIdOverride : (user.driverProfile?.id ?? null),
    emailVerifiedAt: user.emailVerifiedAt,
    phoneVerifiedAt: user.phoneVerifiedAt,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
  };
}
