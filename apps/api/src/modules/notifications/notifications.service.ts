import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type {
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationType,
  Prisma,
} from '@prisma/client';
import { sanitizeErrorMessage } from '../../common/utils/redact';
import { GpsEventsService, type GpsOutageEvent } from '../gps/gps.events';
import { PrismaService } from '../prisma/prisma.service';
import { OwnershipService } from '../rbac/ownership.service';
import type { AuthenticatedUser } from '../rbac/rbac.decorators';
import { NotificationDispatcherService } from './notifications.channels';
import {
  toAdminNotificationDto,
  toNotificationDto,
  type ListAdminNotificationsQuery,
  type ListMyNotificationsQuery,
  type MarkAllReadResponse,
  type NotificationRowForDto,
  type PaginatedAdminNotificationsResponse,
  type PaginatedMyNotificationsResponse,
} from './notifications.schemas';
import type {
  DispatchNotificationInput,
  NotificationDto,
  NotificationsActorContext,
} from './notifications.types';

const ACTIVE_BOOKING_NOTIFICATION_STATUSES = ['PENDING', 'AWAITING_APPROVAL', 'CONFIRMED', 'IN_PROGRESS'];

/**
 * Persists and delivers user notifications without ever rolling back caller transactions.
 */
@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private unsubscribeOutage: (() => void) | null = null;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(OwnershipService) private readonly ownershipService: OwnershipService,
    @Inject(NotificationDispatcherService)
    private readonly dispatcher: NotificationDispatcherService,
    @Optional()
    @Inject(GpsEventsService)
    private readonly gpsEvents?: GpsEventsService,
  ) {}

  onModuleInit(): void {
    if (this.gpsEvents) {
      this.unsubscribeOutage = this.gpsEvents.onOutageEvent((event) => {
        void this.notifyGpsOutageEvent(event);
      });
    }
  }

  onModuleDestroy(): void {
    if (this.unsubscribeOutage) {
      this.unsubscribeOutage();
      this.unsubscribeOutage = null;
    }
  }

  async dispatch(input: DispatchNotificationInput): Promise<NotificationDto[]> {
    return this.dispatcher.dispatch(input);
  }

  async dispatchSafe(input: DispatchNotificationInput): Promise<NotificationDto[]> {
    try {
      return await this.dispatcher.dispatch(input);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Notification dispatch failed';
      this.logger.warn(`Isolated notification dispatch error: ${sanitizeErrorMessage(msg)}`);
      return [];
    }
  }

  async dispatchToAdminsSafe(
    input: Omit<DispatchNotificationInput, 'userId'>,
  ): Promise<NotificationDto[]> {
    try {
      if (typeof this.prisma.user?.findMany !== 'function') {
        return [];
      }
      const admins = await this.prisma.user.findMany({
        where: {
          primaryRole: 'ADMIN',
          status: 'ACTIVE',
          archivedAt: null,
        },
        select: { id: true },
        take: 100,
      });

      const all: NotificationDto[] = [];
      for (const admin of admins) {
        const sent = await this.dispatchSafe({
          ...input,
          userId: admin.id,
        });
        all.push(...sent);
      }
      return all;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Admin notification dispatch failed';
      this.logger.warn(`Isolated admin notification error: ${sanitizeErrorMessage(msg)}`);
      return [];
    }
  }

  async listMyNotifications(
    user: AuthenticatedUser,
    query: ListMyNotificationsQuery,
  ): Promise<PaginatedMyNotificationsResponse> {
    const where: Prisma.NotificationWhereInput = {
      userId: user.id,
      ...(query.unreadOnly ? { readAt: null } : {}),
      ...(query.channel ? { channel: query.channel as NotificationChannel } : {}),
      ...(query.type ? { type: query.type as NotificationType } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({
        where: { userId: user.id, readAt: null },
      }),
    ]);

    return {
      items: (rows as unknown as NotificationRowForDto[]).map(toNotificationDto),
      total,
      unreadCount,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async markRead(
    user: AuthenticatedUser,
    notificationId: string,
    actor: NotificationsActorContext,
  ): Promise<NotificationDto> {
    const existing = (await this.prisma.notification.findUnique({
      where: { id: notificationId },
    })) as unknown as NotificationRowForDto | null;

    if (!existing) {
      throw new NotFoundException({
        errorCode: 'NOTIFICATION_NOT_FOUND',
        message: 'الإشعار غير موجود',
      });
    }

    await this.ownershipService.assertCustomerOwns(user, existing.userId, {
      allowAdmin: false,
      entityType: 'Notification',
      entityId: notificationId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      traceId: actor.traceId,
    });

    if (existing.readAt !== null) {
      return toNotificationDto(existing);
    }

    const updated = (await this.prisma.notification.update({
      where: { id: notificationId },
      data: { readAt: new Date() },
    })) as unknown as NotificationRowForDto;

    return toNotificationDto(updated);
  }

  async markAllRead(user: AuthenticatedUser): Promise<MarkAllReadResponse> {
    const result = await this.prisma.notification.updateMany({
      where: { userId: user.id, readAt: null },
      data: { readAt: new Date() },
    });

    return {
      updatedCount: result.count,
      unreadCount: 0,
    };
  }

  async listAdminNotifications(
    query: ListAdminNotificationsQuery,
  ): Promise<PaginatedAdminNotificationsResponse> {
    const where: Prisma.NotificationWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.channel ? { channel: query.channel as NotificationChannel } : {}),
      ...(query.deliveryStatus
        ? { deliveryStatus: query.deliveryStatus as NotificationDeliveryStatus }
        : {}),
      ...(query.type ? { type: query.type as NotificationType } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              phone: true,
              primaryRole: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.notification.count({ where }),
    ]);

    return {
      items: (rows as unknown as NotificationRowForDto[]).map(toAdminNotificationDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async retryNotification(notificationId: string): Promise<NotificationDto> {
    const retried = await this.dispatcher.retryPersistedNotification(notificationId);
    if (!retried) {
      throw new NotFoundException({
        errorCode: 'NOTIFICATION_NOT_FOUND',
        message: 'الإشعار غير موجود',
      });
    }
    return retried;
  }

  async notifyBookingCreated(params: {
    bookingId: string;
    bookingCode: string;
    customerId: string;
    status: string;
    totalAmount: string;
    currency: string;
  }): Promise<void> {
    const isConfirmed = params.status === 'CONFIRMED';
    await this.dispatchSafe({
      userId: params.customerId,
      type: isConfirmed ? 'BOOKING_CONFIRMED' : 'BOOKING_REQUESTED',
      titleAr: isConfirmed ? 'تم تأكيد حجزك' : 'تم إنشاء الحجز بنجاح',
      bodyAr: isConfirmed
        ? `تم تأكيد الحجز رقم ${params.bookingCode} بقيمة ${params.totalAmount} ${params.currency}.`
        : `تم تسجيل الحجز رقم ${params.bookingCode} بقيمة ${params.totalAmount} ${params.currency} وهو بانتظار إتمام الدفع.`,
      entityType: 'Booking',
      entityId: params.bookingId,
      payload: {
        bookingCode: params.bookingCode,
        status: params.status,
      },
    });
  }

  async notifyBookingCancelled(params: {
    bookingId: string;
    bookingCode: string;
    customerId: string;
    reason?: string | null;
  }): Promise<void> {
    await this.dispatchSafe({
      userId: params.customerId,
      type: 'BOOKING_CANCELLED',
      titleAr: 'تم إلغاء الحجز',
      bodyAr: params.reason
        ? `تم إلغاء الحجز رقم ${params.bookingCode}: ${params.reason}`
        : `تم إلغاء الحجز رقم ${params.bookingCode}.`,
      entityType: 'Booking',
      entityId: params.bookingId,
      payload: {
        bookingCode: params.bookingCode,
        reason: params.reason ?? null,
      },
    });
  }

  async notifyTripStatusChanged(params: {
    tripId: string;
    status: string;
    previousStatus?: string;
    cancellationReason?: string | null;
  }): Promise<void> {
    try {
      if (typeof this.prisma.booking?.findMany !== 'function') {
        return;
      }
      if (params.status !== 'READY' && params.status !== 'IN_PROGRESS' && params.status !== 'COMPLETED') {
        return;
      }

      const activeBookings = await this.prisma.booking.findMany({
        where: {
          tripId: params.tripId,
          status: { in: ACTIVE_BOOKING_NOTIFICATION_STATUSES as never },
        },
        select: {
          id: true,
          bookingCode: true,
          customerId: true,
        },
      });

      const type: NotificationType =
        params.status === 'READY'
          ? 'TRIP_APPROACHING'
          : params.status === 'IN_PROGRESS'
            ? 'TRIP_STARTED'
            : 'TRIP_RESCHEDULED';
      const titleAr =
        params.status === 'READY'
          ? 'الرحلة جاهزة للانطلاق'
          : params.status === 'IN_PROGRESS'
            ? 'بدأت رحلتك الآن'
            : 'اكتملت الرحلة';
      const bodyAr =
        params.status === 'READY'
          ? 'أصبحت الرحلة جاهزة للانطلاق، يرجى التواجد في نقطة الصعود.'
          : params.status === 'IN_PROGRESS'
            ? 'انطلقت الرحلة، يمكنك متابعة المسار المباشر الآن.'
            : 'وصلت الرحلة واكتملت بنجاح، نشكرك على استخدامك هاي سبيد للنقل.';

      for (const booking of activeBookings) {
        await this.dispatchSafe({
          userId: booking.customerId,
          type,
          titleAr,
          bodyAr,
          entityType: 'Trip',
          entityId: params.tripId,
          payload: {
            eventKind: params.status === 'COMPLETED' ? 'TRIP_COMPLETED' : `TRIP_${params.status}`,
            tripId: params.tripId,
            bookingId: booking.id,
            bookingCode: booking.bookingCode,
          },
        });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Trip notification dispatch failed';
      this.logger.warn(`Isolated trip notification error: ${sanitizeErrorMessage(msg)}`);
    }
  }

  async notifyTripRequestCreated(params: {
    tripRequestId: string;
    customerId: string;
    quotedPrice: string;
    currency: string;
  }): Promise<void> {
    await this.dispatchSafe({
      userId: params.customerId,
      type: 'BOOKING_REQUESTED',
      titleAr: 'تم استلام طلب الرحلة المرنة',
      bodyAr: `تم إرسال طلب الرحلة المرنة بتسعيرة ${params.quotedPrice} ${params.currency} وجارٍ مطابقة أقرب سائق.`,
      entityType: 'TripRequest',
      entityId: params.tripRequestId,
      payload: {
        eventKind: 'TRIP_REQUEST_CREATED',
        tripRequestId: params.tripRequestId,
      },
    });
  }

  async notifyTripRequestClaimed(params: {
    tripRequestId: string;
    customerId: string;
    tripId: string;
    bookingId: string;
    bookingCode: string;
  }): Promise<void> {
    await this.dispatchSafe({
      userId: params.customerId,
      type: 'DRIVER_ACCEPTED',
      titleAr: 'تم قبول طلب رحلتك وتخصيص السائق',
      bodyAr: `تم قبول طلبك وتخصيص سائق للرحلة (حجز ${params.bookingCode}).`,
      entityType: 'TripRequest',
      entityId: params.tripRequestId,
      payload: {
        eventKind: 'TRIP_REQUEST_ACCEPTED',
        tripRequestId: params.tripRequestId,
        tripId: params.tripId,
        bookingId: params.bookingId,
        bookingCode: params.bookingCode,
      },
    });
  }

  async notifyTripRequestRejected(params: {
    tripRequestId: string;
    customerId: string;
    reason: string;
  }): Promise<void> {
    await this.dispatchSafe({
      userId: params.customerId,
      type: 'BOOKING_REJECTED',
      titleAr: 'تعذر تلبية طلب الرحلة المرنة',
      bodyAr: `تم رفض طلب الرحلة المرنة: ${params.reason}`,
      entityType: 'TripRequest',
      entityId: params.tripRequestId,
      payload: {
        eventKind: 'TRIP_REQUEST_REJECTED',
        tripRequestId: params.tripRequestId,
        reason: params.reason,
      },
    });
  }

  async notifyTripRequestCancelled(params: {
    tripRequestId: string;
    customerId: string;
  }): Promise<void> {
    await this.dispatchSafe({
      userId: params.customerId,
      type: 'BOOKING_CANCELLED',
      titleAr: 'تم إلغاء طلب الرحلة المرنة',
      bodyAr: 'تم إلغاء طلب الرحلة المرنة بناءً على طلبك.',
      entityType: 'TripRequest',
      entityId: params.tripRequestId,
      payload: {
        eventKind: 'TRIP_REQUEST_CANCELLED',
        tripRequestId: params.tripRequestId,
      },
    });
  }

  async notifyPaymentSucceeded(params: {
    paymentId: string;
    bookingId: string;
    bookingCode: string;
    customerId: string;
    amount: string;
    currency: string;
    newlyConfirmed: boolean;
  }): Promise<void> {
    await this.dispatchSafe({
      userId: params.customerId,
      type: 'PAYMENT_SUCCEEDED',
      titleAr: 'تم الدفع بنجاح',
      bodyAr: `تم استلام مبلغ ${params.amount} ${params.currency} للحجز رقم ${params.bookingCode}.`,
      entityType: 'Payment',
      entityId: params.paymentId,
      payload: {
        bookingId: params.bookingId,
        bookingCode: params.bookingCode,
        amount: params.amount,
        currency: params.currency,
      },
    });

    if (params.newlyConfirmed) {
      await this.dispatchSafe({
        userId: params.customerId,
        type: 'BOOKING_CONFIRMED',
        titleAr: 'تم تأكيد الحجز بعد الدفع',
        bodyAr: `حجزك رقم ${params.bookingCode} مؤكد وجاهز الآن.`,
        entityType: 'Booking',
        entityId: params.bookingId,
        payload: {
          bookingCode: params.bookingCode,
          paymentId: params.paymentId,
        },
      });
    }
  }

  async notifyPaymentFailed(params: {
    paymentId: string;
    bookingId: string;
    bookingCode: string;
    customerId: string;
    reason?: string | null;
  }): Promise<void> {
    await this.dispatchSafe({
      userId: params.customerId,
      type: 'PAYMENT_FAILED',
      titleAr: 'تعذر إتمام عملية الدفع',
      bodyAr: `لم تكتمل عملية الدفع للحجز رقم ${params.bookingCode}، يمكنك إعادة المحاولة أو اختيار الدفع نقداً.`,
      entityType: 'Payment',
      entityId: params.paymentId,
      payload: {
        bookingId: params.bookingId,
        bookingCode: params.bookingCode,
        reason: params.reason ?? null,
      },
    });
  }

  async notifyPaymentRefunded(params: {
    paymentId: string;
    bookingId: string;
    bookingCode: string;
    customerId: string;
    refundId: string;
    refundAmount: string;
    currency: string;
    paymentStatus: string;
  }): Promise<void> {
    await this.dispatchSafe({
      userId: params.customerId,
      type: 'PAYMENT_SUCCEEDED',
      titleAr: 'تم تنفيذ استرداد مالي',
      bodyAr: `تم استرداد مبلغ ${params.refundAmount} ${params.currency} للحجز رقم ${params.bookingCode}.`,
      entityType: 'Payment',
      entityId: params.paymentId,
      payload: {
        eventKind: 'PAYMENT_REFUNDED',
        refundId: params.refundId,
        bookingId: params.bookingId,
        bookingCode: params.bookingCode,
        refundAmount: params.refundAmount,
        currency: params.currency,
        paymentStatus: params.paymentStatus,
      },
    });
  }

  async notifyLatePaymentNeedsReconciliation(params: {
    paymentId: string;
    bookingId: string;
    bookingCode: string;
    merchantOrderId: string;
    amount: string;
    currency: string;
    bookingStatus: string;
  }): Promise<void> {
    await this.dispatchToAdminsSafe({
      type: 'PAYMENT_FAILED',
      titleAr: 'دفعة متأخرة تتطلب مراجعة مالية',
      bodyAr: `وصل إشعار نجاح دفع متأخر للطلب ${params.merchantOrderId} على الحجز ${params.bookingCode} (الحالة: ${params.bookingStatus}).`,
      entityType: 'Payment',
      entityId: params.paymentId,
      payload: {
        eventKind: 'LATE_PAYMENT_NEEDS_RECONCILIATION',
        bookingId: params.bookingId,
        bookingCode: params.bookingCode,
        merchantOrderId: params.merchantOrderId,
        amount: params.amount,
        currency: params.currency,
        bookingStatus: params.bookingStatus,
      },
    });
  }

  async notifyGpsOutageEvent(event: GpsOutageEvent): Promise<void> {
    if (event.type !== 'gps.outage.opened' && event.type !== 'gps.outage.resolved') {
      return;
    }

    const isOpened = event.type === 'gps.outage.opened';
    await this.dispatchToAdminsSafe({
      type: 'TRIP_RESCHEDULED',
      titleAr: isOpened ? 'تنبيه انقطاع مزود التتبع GPS' : 'تمت استعادة مزود التتبع GPS',
      bodyAr: isOpened
        ? `تم تسجيل انقطاع في مزود التتبع (${event.providerKey}): ${event.errorCode}`
        : `عادت خدمة مزود التتبع (${event.providerKey}) للعمل بشكل طبيعي.`,
      entityType: 'GpsProviderOutage',
      entityId: event.outageId,
      payload: {
        eventKind: isOpened ? 'GPS_OUTAGE_OPENED' : 'GPS_OUTAGE_RESOLVED',
        providerKey: event.providerKey,
        outageId: event.outageId,
        errorCode: event.errorCode,
        circuitState: event.circuitState,
        consecutiveFailures: event.consecutiveFailures,
      },
    });
  }
}
