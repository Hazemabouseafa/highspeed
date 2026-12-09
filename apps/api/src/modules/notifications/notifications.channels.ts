import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { NotificationChannel, Prisma } from '@prisma/client';
import {
  redactSensitiveData,
  redactSensitiveText,
  sanitizeErrorMessage,
} from '../../common/utils/redact';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimePublisherService } from '../realtime/realtime-publisher.service';
import {
  type NotificationRowForDto,
  toNotificationDto,
} from './notifications.schemas';
import {
  NOTIFICATION_CHANNEL_ADAPTERS,
  type DispatchNotificationInput,
  type NotificationChannelAdapter,
  type NotificationChannelMessage,
  type NotificationDto,
  type NotificationSendResult,
} from './notifications.types';

/**
 * In-app notification delivery via Socket.IO `notification.created`.
 */
@Injectable()
export class InAppNotificationAdapter implements NotificationChannelAdapter {
  readonly channel: NotificationChannel = 'IN_APP';

  constructor(
    @Optional()
    @Inject(RealtimePublisherService)
    private readonly realtimePublisher?: RealtimePublisherService,
  ) {}

  async send(message: NotificationChannelMessage): Promise<NotificationSendResult> {
    this.realtimePublisher?.publishNotificationCreated({
      notificationId: message.notificationId,
      userId: message.userId,
      type: message.type,
      titleAr: message.titleAr,
      bodyAr: message.bodyAr,
      entityType: message.entityType ?? null,
      entityId: message.entityId ?? null,
      payload: message.payload ?? null,
      createdAt: message.createdAt.toISOString(),
    });
    return { delivered: true };
  }
}

/**
 * Development-safe email channel adapter (structured log stub until SMTP/API credentials are added).
 */
@Injectable()
export class EmailNotificationAdapter implements NotificationChannelAdapter {
  readonly channel: NotificationChannel = 'EMAIL';
  private readonly logger = new Logger(EmailNotificationAdapter.name);

  async send(message: NotificationChannelMessage): Promise<NotificationSendResult> {
    if (!message.recipientEmail) {
      return { delivered: false, failureReason: 'RECIPIENT_EMAIL_MISSING' };
    }
    this.logger.log(
      `[EMAIL STUB] notification=${message.notificationId} user=${message.userId} type=${message.type} title="${redactSensitiveText(message.titleAr)}"`,
    );
    return { delivered: true };
  }
}

/**
 * Development-safe WhatsApp channel adapter (structured log stub until WhatsApp Cloud credentials are added).
 */
@Injectable()
export class WhatsappNotificationAdapter implements NotificationChannelAdapter {
  readonly channel: NotificationChannel = 'WHATSAPP';
  private readonly logger = new Logger(WhatsappNotificationAdapter.name);

  async send(message: NotificationChannelMessage): Promise<NotificationSendResult> {
    if (!message.recipientPhone) {
      return { delivered: false, failureReason: 'RECIPIENT_PHONE_MISSING' };
    }
    this.logger.log(
      `[WHATSAPP STUB] notification=${message.notificationId} user=${message.userId} type=${message.type} title="${redactSensitiveText(message.titleAr)}"`,
    );
    return { delivered: true };
  }
}

/**
 * Development-safe push notification adapter (structured log stub until FCM/APNs credentials are added).
 */
@Injectable()
export class PushNotificationAdapter implements NotificationChannelAdapter {
  readonly channel: NotificationChannel = 'PUSH';
  private readonly logger = new Logger(PushNotificationAdapter.name);

  async send(message: NotificationChannelMessage): Promise<NotificationSendResult> {
    this.logger.log(
      `[PUSH STUB] notification=${message.notificationId} user=${message.userId} type=${message.type} title="${redactSensitiveText(message.titleAr)}"`,
    );
    return { delivered: true };
  }
}

/**
 * Routes notifications across registered channel adapters while persisting delivery status & retry counts.
 */
@Injectable()
export class NotificationDispatcherService {
  private readonly logger = new Logger(NotificationDispatcherService.name);
  private readonly adapters = new Map<NotificationChannel, NotificationChannelAdapter>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(InAppNotificationAdapter) inAppAdapter: InAppNotificationAdapter,
    @Inject(EmailNotificationAdapter) emailAdapter: EmailNotificationAdapter,
    @Inject(WhatsappNotificationAdapter) whatsappAdapter: WhatsappNotificationAdapter,
    @Inject(PushNotificationAdapter) pushAdapter: PushNotificationAdapter,
    @Optional()
    @Inject(NOTIFICATION_CHANNEL_ADAPTERS)
    customAdapters?: NotificationChannelAdapter[],
  ) {
    this.registerAdapter(inAppAdapter);
    this.registerAdapter(emailAdapter);
    this.registerAdapter(whatsappAdapter);
    this.registerAdapter(pushAdapter);

    if (Array.isArray(customAdapters)) {
      for (const adapter of customAdapters) {
        if (adapter?.channel) {
          this.registerAdapter(adapter);
        }
      }
    }
  }

  registerAdapter(adapter: NotificationChannelAdapter): void {
    this.adapters.set(adapter.channel, adapter);
  }

  async dispatch(input: DispatchNotificationInput): Promise<NotificationDto[]> {
    if (typeof this.prisma.notification?.create !== 'function') {
      return [];
    }

    const channels = Array.from(
      new Set<NotificationChannel>(
        input.channels && input.channels.length > 0 ? input.channels : ['IN_APP'],
      ),
    );
    const nowUtc = input.nowUtc ?? new Date();
    const safeTitle = redactSensitiveText(input.titleAr).slice(0, 200);
    const safeBody = redactSensitiveText(input.bodyAr);
    const safePayload =
      input.payload !== undefined && input.payload !== null
        ? (redactSensitiveData(input.payload) as Record<string, unknown>)
        : null;

    const needsRecipientInfo = channels.some((c) => c === 'EMAIL' || c === 'WHATSAPP');
    const recipient =
      needsRecipientInfo && typeof this.prisma.user?.findUnique === 'function'
        ? await this.prisma.user.findUnique({
            where: { id: input.userId },
            select: { email: true, phone: true, preferredLocale: true },
          })
        : null;

    const results: NotificationDto[] = [];
    for (const channel of channels) {
      const created = (await this.prisma.notification.create({
        data: {
          userId: input.userId,
          type: input.type,
          channel,
          deliveryStatus: 'PENDING',
          titleAr: safeTitle,
          bodyAr: safeBody,
          entityType: input.entityType ?? null,
          entityId: input.entityId ?? null,
          ...(safePayload !== null ? { payload: safePayload as Prisma.InputJsonValue } : {}),
          retryCount: 0,
        },
      })) as unknown as NotificationRowForDto;

      const updated = await this.deliverPersistedRow(created, {
        recipientEmail: recipient?.email ?? null,
        recipientPhone: recipient?.phone ?? null,
        preferredLocale: recipient?.preferredLocale ?? 'ar',
        nowUtc,
      });
      results.push(updated);
    }

    return results;
  }

  async retryPersistedNotification(notificationId: string): Promise<NotificationDto | null> {
    if (typeof this.prisma.notification?.findUnique !== 'function') {
      return null;
    }

    const row = (await this.prisma.notification.findUnique({
      where: { id: notificationId },
    })) as unknown as NotificationRowForDto | null;

    if (!row) {
      return null;
    }

    const recipient =
      (row.channel === 'EMAIL' || row.channel === 'WHATSAPP') &&
      typeof this.prisma.user?.findUnique === 'function'
        ? await this.prisma.user.findUnique({
            where: { id: row.userId },
            select: { email: true, phone: true, preferredLocale: true },
          })
        : null;

    return this.deliverPersistedRow(row, {
      recipientEmail: recipient?.email ?? null,
      recipientPhone: recipient?.phone ?? null,
      preferredLocale: recipient?.preferredLocale ?? 'ar',
      nowUtc: new Date(),
    });
  }

  private async deliverPersistedRow(
    row: NotificationRowForDto,
    ctx: {
      recipientEmail: string | null;
      recipientPhone: string | null;
      preferredLocale: string | null;
      nowUtc: Date;
    },
  ): Promise<NotificationDto> {
    const adapter = this.adapters.get(row.channel);
    if (!adapter) {
      return this.markDeliveryFailed(row.id, `NO_ADAPTER_FOR_CHANNEL:${row.channel}`);
    }

    try {
      const outcome = await adapter.send({
        notificationId: row.id,
        userId: row.userId,
        type: row.type,
        channel: row.channel,
        titleAr: row.titleAr,
        bodyAr: row.bodyAr,
        entityType: row.entityType,
        entityId: row.entityId,
        payload:
          row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
            ? (row.payload as Record<string, unknown>)
            : null,
        recipientEmail: ctx.recipientEmail,
        recipientPhone: ctx.recipientPhone,
        preferredLocale: ctx.preferredLocale,
        createdAt: row.createdAt,
      });

      if (!outcome.delivered) {
        return this.markDeliveryFailed(
          row.id,
          outcome.failureReason ?? 'NOTIFICATION_DELIVERY_REJECTED',
        );
      }

      const updated = (await this.prisma.notification.update({
        where: { id: row.id },
        data: {
          deliveryStatus: 'SENT',
          sentAt: ctx.nowUtc,
          failureReason: null,
        },
      })) as unknown as NotificationRowForDto;

      return toNotificationDto(updated);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Notification delivery failed';
      this.logger.warn(
        `Non-fatal notification channel failure (${row.channel}): ${sanitizeErrorMessage(msg)}`,
      );
      return this.markDeliveryFailed(row.id, msg);
    }
  }

  private async markDeliveryFailed(
    notificationId: string,
    rawReason: string,
  ): Promise<NotificationDto> {
    const updated = (await this.prisma.notification.update({
      where: { id: notificationId },
      data: {
        deliveryStatus: 'FAILED',
        failureReason: sanitizeErrorMessage(rawReason).slice(0, 500),
        retryCount: { increment: 1 },
      },
    })) as unknown as NotificationRowForDto;

    return toNotificationDto(updated);
  }
}
