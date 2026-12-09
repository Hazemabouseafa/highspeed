import type {
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationType,
  UserRole,
} from '@prisma/client';
import { NOTIFICATION_TYPES } from '@smart-fleet/shared/enums';
import { z } from 'zod';
import type { AdminNotificationDto, NotificationDto } from './notifications.types';

export const NOTIFICATION_CHANNELS = ['IN_APP', 'EMAIL', 'WHATSAPP', 'PUSH'] as const;
export const NOTIFICATION_DELIVERY_STATUSES = ['PENDING', 'SENT', 'FAILED'] as const;

const booleanQuerySchema = z.preprocess(
  (val) => (val === 'true' ? true : val === 'false' ? false : val),
  z.boolean().optional(),
);

export const notificationIdParamSchema = z.string().uuid('معرف الإشعار غير صالح');

export const listMyNotificationsQuerySchema = z.object({
  unreadOnly: booleanQuerySchema,
  channel: z.enum(NOTIFICATION_CHANNELS).optional(),
  type: z.enum(NOTIFICATION_TYPES).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListMyNotificationsQuery = z.infer<typeof listMyNotificationsQuerySchema>;

export const listAdminNotificationsQuerySchema = z.object({
  userId: z.string().uuid('معرف المستخدم غير صالح').optional(),
  channel: z.enum(NOTIFICATION_CHANNELS).optional(),
  deliveryStatus: z.enum(NOTIFICATION_DELIVERY_STATUSES).optional(),
  type: z.enum(NOTIFICATION_TYPES).optional(),
  entityType: z.string().trim().min(1).max(64).optional(),
  entityId: z.string().uuid('معرف الكيان غير صالح').optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListAdminNotificationsQuery = z.infer<typeof listAdminNotificationsQuerySchema>;

export interface NotificationRowForDto {
  id: string;
  userId: string;
  type: NotificationType;
  channel: NotificationChannel;
  deliveryStatus: NotificationDeliveryStatus;
  titleAr: string;
  bodyAr: string;
  entityType: string | null;
  entityId: string | null;
  payload: unknown;
  readAt: Date | null;
  sentAt: Date | null;
  failureReason: string | null;
  retryCount: number;
  createdAt: Date;
  updatedAt: Date;
  user?: {
    id: string;
    fullName: string;
    phone: string;
    primaryRole: UserRole;
  } | null;
}

export interface PaginatedMyNotificationsResponse {
  items: NotificationDto[];
  total: number;
  unreadCount: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedAdminNotificationsResponse {
  items: AdminNotificationDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface MarkAllReadResponse {
  updatedCount: number;
  unreadCount: number;
}

function asPayloadRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

export function toNotificationDto(row: NotificationRowForDto): NotificationDto {
  return {
    id: row.id,
    userId: row.userId,
    type: row.type,
    channel: row.channel,
    deliveryStatus: row.deliveryStatus,
    titleAr: row.titleAr,
    bodyAr: row.bodyAr,
    entityType: row.entityType ?? null,
    entityId: row.entityId ?? null,
    payload: asPayloadRecord(row.payload),
    readAt: row.readAt ? row.readAt.toISOString() : null,
    sentAt: row.sentAt ? row.sentAt.toISOString() : null,
    failureReason: row.failureReason ?? null,
    retryCount: row.retryCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toAdminNotificationDto(row: NotificationRowForDto): AdminNotificationDto {
  return {
    ...toNotificationDto(row),
    user: row.user
      ? {
          id: row.user.id,
          fullName: row.user.fullName,
          phone: row.user.phone,
          primaryRole: row.user.primaryRole,
        }
      : null,
  };
}
