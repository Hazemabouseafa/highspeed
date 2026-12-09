import type {
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationType,
} from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';

export const NOTIFICATION_CHANNEL_ADAPTERS = Symbol('NOTIFICATION_CHANNEL_ADAPTERS');

export interface NotificationChannelMessage {
  notificationId: string;
  userId: string;
  type: NotificationType;
  channel: NotificationChannel;
  titleAr: string;
  bodyAr: string;
  entityType?: string | null;
  entityId?: string | null;
  payload?: Record<string, unknown> | null;
  recipientEmail?: string | null;
  recipientPhone?: string | null;
  preferredLocale?: string | null;
  createdAt: Date;
}

export interface NotificationSendResult {
  delivered: boolean;
  failureReason?: string | null;
}

export interface NotificationChannelAdapter {
  readonly channel: NotificationChannel;
  send(message: NotificationChannelMessage): Promise<NotificationSendResult>;
}

export interface DispatchNotificationInput {
  userId: string;
  type: NotificationType;
  titleAr: string;
  bodyAr: string;
  channels?: NotificationChannel[];
  entityType?: string | null;
  entityId?: string | null;
  payload?: Record<string, unknown> | null;
  nowUtc?: Date;
}

export interface NotificationsActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

export interface NotificationDto {
  id: string;
  userId: string;
  type: NotificationType;
  channel: NotificationChannel;
  deliveryStatus: NotificationDeliveryStatus;
  titleAr: string;
  bodyAr: string;
  entityType: string | null;
  entityId: string | null;
  payload: Record<string, unknown> | null;
  readAt: string | null;
  sentAt: string | null;
  failureReason: string | null;
  retryCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminNotificationDto extends NotificationDto {
  user: {
    id: string;
    fullName: string;
    phone: string;
    primaryRole: UserRole;
  } | null;
}
