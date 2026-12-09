import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Prisma,
  type BookingStatus,
  type PaymentMethod,
  type PaymentStatus,
} from '@prisma/client';
import {
  BookingStatus as SharedBookingStatus,
  PaymentMethod as SharedPaymentMethod,
  PaymentStatus as SharedPaymentStatus,
} from '@smart-fleet/shared/enums';
import { normalizeEgyptPhone } from '@smart-fleet/shared/schemas/booking';
import {
  InvalidStateTransitionError,
  assertBookingTransition,
  assertPaymentTransition,
} from '@smart-fleet/shared/state-machines';
import { formatPiastersToDecimal } from '@smart-fleet/shared/utils';
import { isUniqueConstraintError } from '../../common/utils/prisma-errors';
import { lockRowForUpdate } from '../../common/utils/prisma-locks';
import { redactSensitiveData, sanitizeErrorMessage } from '../../common/utils/redact';
import type { AppEnv } from '../../config/env';
import { AuditService } from '../audit/audit.service';
import { IdempotencyService } from '../bookings/idempotency.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { OwnershipService } from '../rbac/ownership.service';
import type { AuthenticatedUser } from '../rbac/rbac.decorators';
import { RealtimePublisherService } from '../realtime/realtime-publisher.service';
import type { BookingUpdatedPayload } from '../realtime/realtime.types';
import { serializeDecimalMoney } from '../routes/routes.schemas';
import { resolveTripDateFilterRange } from '../trips/trips.schemas';
import { CashPaymentProvider } from './cash-payment.provider';
import { OnlinePaymentProviderRegistry } from './online-payment-provider.registry';
import {
  toAdminPaymentDetailDto,
  toPaymentDto,
  tryParsePiasters,
  type AdminPaymentDetailDto,
  type BookingPaymentStatusDto,
  type CashCollectionOutcomeDto,
  type CollectCashBodyInput,
  type ConfirmPaymentBodyInput,
  type ConfirmPaymentResponseDto,
  type InitiatePaymentBodyInput,
  type ListAdminPaymentsQuery,
  type PaginatedAdminPaymentsResponse,
  type PaymentRowForDto,
  type PaymentStatusQuery,
  type RefundPaymentBodyInput,
  type RefundPaymentOutcomeDto,
  type WebhookProcessResponseDto,
} from './payments.schemas';
import {
  mapProviderStatusToDomain,
  toHttpExceptionFromPaymentError,
  type NormalizedPaymentIntent,
  type OnlinePaymentProvider,
  type PaymentsActorContext,
} from './payments.types';

const NON_PAYABLE_BOOKING_STATUSES = new Set<BookingStatus>([
  'CANCELLED',
  'EXPIRED',
  'COMPLETED',
  'REJECTED',
]);

const SETTLED_PAYMENT_STATUSES = new Set<PaymentStatus>([
  'PAID',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
]);

const RECONCILIATION_BOOKING_STATUSES = new Set<BookingStatus>([
  'CANCELLED',
  'EXPIRED',
  'REJECTED',
]);

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

const ADMIN_PAYMENT_DETAIL_INCLUDE = {
  booking: {
    select: {
      id: true,
      bookingCode: true,
      customerId: true,
      tripId: true,
      status: true,
      paymentStatus: true,
      totalAmount: true,
      currency: true,
      customer: {
        select: {
          id: true,
          fullName: true,
          phone: true,
          email: true,
        },
      },
    },
  },
  collectedByUser: {
    select: {
      id: true,
      fullName: true,
      phone: true,
    },
  },
  transactions: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  refunds: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.PaymentInclude;

interface LoadedLockedBookingAndPayment {
  payment: PaymentRowForDto & {
    transactions?: Array<{
      id: string;
      providerTransactionId: string | null;
      deliveryId: string | null;
    }>;
  };
  booking: {
    id: string;
    bookingCode: string;
    customerId: string;
    tripId: string;
    status: BookingStatus;
    paymentStatus: PaymentStatus;
    amount?: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
    currency: string;
    holdExpiresAt: Date | null;
    confirmedAt: Date | null;
    trip?: { driverId: string | null } | null;
  };
}

interface PostCommitPaymentHooks {
  bookingEvent: BookingUpdatedPayload | null;
  notification:
    | {
        kind: 'succeeded';
        paymentId: string;
        bookingId: string;
        bookingCode: string;
        customerId: string;
        amount: string;
        currency: string;
        newlyConfirmed: boolean;
      }
    | {
        kind: 'failed';
        paymentId: string;
        bookingId: string;
        bookingCode: string;
        customerId: string;
        reason?: string | null;
      }
    | {
        kind: 'late_reconciliation';
        paymentId: string;
        bookingId: string;
        bookingCode: string;
        merchantOrderId: string;
        amount: string;
        currency: string;
        bookingStatus: string;
      }
    | null;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OwnershipService) private readonly ownershipService: OwnershipService,
    @Inject(IdempotencyService) private readonly idempotencyService: IdempotencyService,
    @Inject(CashPaymentProvider) private readonly cashProvider: CashPaymentProvider,
    @Inject(OnlinePaymentProviderRegistry)
    private readonly onlineProviderRegistry: OnlinePaymentProviderRegistry,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
    @Optional()
    @Inject(RealtimePublisherService)
    private readonly realtimePublisher?: RealtimePublisherService,
    @Optional()
    @Inject(NotificationsService)
    private readonly notificationsService?: NotificationsService,
  ) {}

  async initiateBookingPayment(
    user: AuthenticatedUser,
    bookingId: string,
    input: InitiatePaymentBodyInput,
    rawIdempotencyKey: string | string[] | undefined,
    actor: PaymentsActorContext,
  ): Promise<{ statusCode: number; intent: NormalizedPaymentIntent; replayed: boolean }> {
    const idempotencyKey = this.idempotencyService.validateIdempotencyKey(rawIdempotencyKey);

    const preBooking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, customerId: true, paymentMethod: true },
    });
    if (!preBooking) {
      throw new NotFoundException({
        errorCode: 'BOOKING_NOT_FOUND',
        message: 'الحجز غير موجود',
      });
    }

    await this.ownershipService.assertCustomerOwns(user, preBooking.customerId, {
      entityType: 'Booking',
      entityId: bookingId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      traceId: actor.traceId,
    });

    const effectiveMethod: PaymentMethod = input.method ?? preBooking.paymentMethod;
    let normalizedWalletPhone: string | undefined;

    if (effectiveMethod === SharedPaymentMethod.ONLINE && input.walletPhone !== undefined) {
      try {
        normalizedWalletPhone = normalizeEgyptPhone(input.walletPhone);
      } catch {
        normalizedWalletPhone = input.walletPhone.trim();
      }
    }

    const nowUtc = new Date();
    const canonicalPayload = {
      bookingId,
      method: effectiveMethod,
      preferredMethod: input.preferredMethod ?? null,
      walletPhone: normalizedWalletPhone ?? null,
    };

    let postCommitEvent: BookingUpdatedPayload | null = null;

    const result = await this.idempotencyService.execute<NormalizedPaymentIntent>({
      userId: user.id,
      endpoint: `POST /api/v1/bookings/${bookingId}/payments`,
      idempotencyKey,
      payload: canonicalPayload,
      nowUtc,
      runInTx: async (tx) => {
        let activeOnlineProvider: OnlinePaymentProvider | null = null;
        if (effectiveMethod === SharedPaymentMethod.ONLINE) {
          activeOnlineProvider = this.onlineProviderRegistry.getActiveOnlineProvider();
          if (input.walletPhone !== undefined) {
            try {
              normalizedWalletPhone = normalizeEgyptPhone(input.walletPhone);
            } catch {
              throw new UnprocessableEntityException({
                errorCode: 'PAYMENT_INVALID_WALLET_NUMBER',
                message: 'يرجى إدخال رقم محفظة مصري صحيح يبدأ بـ 010 أو 011 أو 012 أو 015',
              });
            }
          }
        }

        await lockRowForUpdate(tx, 'bookings', bookingId);

        const booking = (await tx.booking.findUnique({
          where: { id: bookingId },
          select: {
            id: true,
            bookingCode: true,
            customerId: true,
            tripId: true,
            status: true,
            paymentMethod: true,
            paymentStatus: true,
            totalAmount: true,
            currency: true,
            holdExpiresAt: true,
            customer: {
              select: {
                fullName: true,
                email: true,
                phone: true,
              },
            },
            trip: {
              select: {
                driverId: true,
                originNameAr: true,
                destinationNameAr: true,
              },
            },
          },
        })) as unknown as {
          id: string;
          bookingCode: string;
          customerId: string;
          tripId: string;
          status: BookingStatus;
          paymentMethod: PaymentMethod;
          paymentStatus: PaymentStatus;
          totalAmount: Prisma.Decimal;
          currency: string;
          holdExpiresAt: Date | null;
          customer?: { fullName: string; email: string | null; phone: string } | null;
          trip?: { driverId: string | null; originNameAr: string; destinationNameAr: string } | null;
        } | null;

        if (!booking) {
          throw new NotFoundException({
            errorCode: 'BOOKING_NOT_FOUND',
            message: 'الحجز غير موجود',
          });
        }

        this.assertBookingEligibleForPayment(booking, nowUtc);

        const existingCount = await tx.payment.count({ where: { bookingId: booking.id } });
        const merchantOrderId = `SFP-${booking.bookingCode}-${existingCount + 1}`.slice(0, 80);

        const amountPiasters = tryParsePiasters(booking.totalAmount);
        if (amountPiasters === null || amountPiasters <= 0) {
          throw new BadRequestException({
            errorCode: 'PAYMENT_VALIDATION_ERROR',
            message: 'قيمة الحجز غير صالحة لبدء الدفع',
          });
        }
        const amountDecimal = formatPiastersToDecimal(amountPiasters);
        const currency = booking.currency.trim().toUpperCase();
        if (currency !== 'EGP') {
          throw new BadRequestException({
            errorCode: 'PAYMENT_VALIDATION_ERROR',
            message: 'العملة المدعومة هي EGP فقط',
          });
        }

        if (effectiveMethod === SharedPaymentMethod.CASH) {
          const payment = (await tx.payment.create({
            data: {
              bookingId: booking.id,
              merchantOrderId,
              method: SharedPaymentMethod.CASH,
              providerKey: this.cashProvider.providerKey,
              status: SharedPaymentStatus.UNPAID,
              amount: new Prisma.Decimal(amountDecimal),
              currency: 'EGP',
            },
          })) as unknown as PaymentRowForDto;

          await tx.paymentTransaction.create({
            data: {
              paymentId: payment.id,
              providerKey: this.cashProvider.providerKey,
              eventType: 'CASH_COLLECTION_PENDING',
              status: SharedPaymentStatus.UNPAID,
              rawProviderStatus: 'CASH_PENDING',
              amount: new Prisma.Decimal(amountDecimal),
              currency: 'EGP',
              signatureVerified: true,
              eventTimestamp: nowUtc,
            },
          });

          await this.auditService.record(
            {
              actorUserId: actor.userId ?? user.id,
              actorRole: actor.actorRole ?? user.primaryRole,
              action: 'PAYMENT_INITIATED',
              entityType: 'Payment',
              entityId: payment.id,
              afterState: {
                bookingId: booking.id,
                merchantOrderId,
                method: 'CASH',
                providerKey: 'cash',
                amount: amountDecimal,
                currency: 'EGP',
              },
              ipAddress: actor.ipAddress ?? null,
              userAgent: actor.userAgent ?? null,
              traceId: actor.traceId ?? null,
            },
            tx,
          );

          return {
            statusCode: 201,
            body: this.cashProvider.createIntent({
              paymentId: payment.id,
              bookingId: booking.id,
              merchantOrderId,
              expectedAmount: amountDecimal,
            }),
          };
        }

        const provider = activeOnlineProvider!;
        const expiresAt =
          booking.holdExpiresAt && booking.holdExpiresAt.getTime() > nowUtc.getTime()
            ? booking.holdExpiresAt
            : new Date(nowUtc.getTime() + 15 * 60_000);

        const payment = (await tx.payment.create({
          data: {
            bookingId: booking.id,
            merchantOrderId,
            method: SharedPaymentMethod.ONLINE,
            providerKey: provider.providerKey,
            status: SharedPaymentStatus.PENDING,
            amount: new Prisma.Decimal(amountDecimal),
            currency: 'EGP',
            expiresAt,
          },
        })) as unknown as PaymentRowForDto;

        if (booking.paymentStatus !== SharedPaymentStatus.PENDING) {
          this.assertPaymentTransitionOrConflict(booking.paymentStatus, SharedPaymentStatus.PENDING);
          await tx.booking.update({
            where: { id: booking.id },
            data: { paymentStatus: SharedPaymentStatus.PENDING },
          });
        }

        const intent = await this.invokePaymentGateway(
          () =>
            provider.createIntent({
              paymentId: payment.id,
              bookingId: booking.id,
              merchantOrderId,
              amount: amountDecimal,
              currency: 'EGP',
              preferredMethod: input.preferredMethod,
              walletPhone: normalizedWalletPhone,
              customerName: booking.customer?.fullName ?? 'عميل',
              customerEmail: booking.customer?.email ?? null,
              customerPhone: booking.customer?.phone ?? null,
              descriptionAr: `حجز رحلة ${booking.bookingCode}`,
              successReturnUrl: this.getSuccessReturnUrl(),
              failReturnUrl: this.getFailReturnUrl(),
              webhookCallbackUrl: `/api/v1/webhooks/payments/${provider.providerKey}`,
              expiresAtUtc: expiresAt,
              metadata: {
                bookingCode: booking.bookingCode,
              },
            }),
          'خدمة الدفع الإلكتروني غير متاحة مؤقتاً، يرجى المحاولة مجدداً أو اختيار الدفع نقداً',
        );

        const returnedPiasters = tryParsePiasters(intent.amount);
        if (
          intent.currency.trim().toUpperCase() !== 'EGP' ||
          returnedPiasters !== amountPiasters
        ) {
          throw new ConflictException({
            errorCode: 'PAYMENT_AMOUNT_MISMATCH',
            message: 'تعارض في مبلغ أو عملة الدفع العائدة من مزود الخدمة',
          });
        }

        const normalizedProviderReference = normalizeOptionalText(intent.providerReference);

        await tx.payment.update({
          where: { id: payment.id },
          data: {
            providerReference: normalizedProviderReference,
            metadata: {
              nextActionType: intent.nextAction.type,
            } as Prisma.InputJsonValue,
          },
        });

        await tx.paymentTransaction.create({
          data: {
            paymentId: payment.id,
            providerKey: provider.providerKey,
            eventType: 'INTENT_CREATED',
            status: SharedPaymentStatus.PENDING,
            rawProviderStatus: intent.status,
            amount: new Prisma.Decimal(amountDecimal),
            currency: 'EGP',
            signatureVerified: true,
            eventTimestamp: nowUtc,
            rawPayload: redactSensitiveData(intent.nextAction) as Prisma.InputJsonValue,
          },
        });

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? user.id,
            actorRole: actor.actorRole ?? user.primaryRole,
            action: 'PAYMENT_INITIATED',
            entityType: 'Payment',
            entityId: payment.id,
            afterState: {
              bookingId: booking.id,
              merchantOrderId,
              method: 'ONLINE',
              providerKey: provider.providerKey,
              providerReference: normalizedProviderReference,
              nextActionType: intent.nextAction.type,
              amount: amountDecimal,
              currency: 'EGP',
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        postCommitEvent = {
          bookingId: booking.id,
          bookingCode: booking.bookingCode,
          customerId: booking.customerId,
          tripId: booking.tripId,
          driverId: booking.trip?.driverId ?? null,
          status: booking.status,
          paymentStatus: SharedPaymentStatus.PENDING,
          updatedAt: nowUtc.toISOString(),
        };

        return {
          statusCode: 201,
          body: {
            ...intent,
            ...(intent.providerReference !== undefined
              ? { providerReference: normalizedProviderReference }
              : {}),
            paymentId: payment.id,
            bookingId: booking.id,
            merchantOrderId,
            providerKey: provider.providerKey,
            amount: amountDecimal,
            currency: 'EGP',
          },
        };
      },
    });

    if (!result.replayed && postCommitEvent) {
      this.realtimePublisher?.publishBookingUpdated(postCommitEvent);
    }

    return {
      statusCode: result.statusCode,
      intent: result.body,
      replayed: result.replayed,
    };
  }

  async getBookingPaymentStatus(
    user: AuthenticatedUser,
    bookingId: string,
    query: PaymentStatusQuery,
    actor: PaymentsActorContext,
  ): Promise<BookingPaymentStatusDto> {
    const preBooking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        bookingCode: true,
        customerId: true,
        tripId: true,
        status: true,
        paymentMethod: true,
        paymentStatus: true,
        totalAmount: true,
        currency: true,
        holdExpiresAt: true,
        confirmedAt: true,
      },
    });

    if (!preBooking) {
      throw new NotFoundException({
        errorCode: 'BOOKING_NOT_FOUND',
        message: 'الحجز غير موجود',
      });
    }

    await this.ownershipService.assertCustomerOwns(user, preBooking.customerId, {
      entityType: 'Booking',
      entityId: bookingId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      traceId: actor.traceId,
    });

    if (query.refresh) {
      const latestPending = (await this.prisma.payment.findFirst({
        where: {
          bookingId,
          method: SharedPaymentMethod.ONLINE,
          status: SharedPaymentStatus.PENDING,
        },
        orderBy: { createdAt: 'desc' },
      })) as unknown as PaymentRowForDto | null;

      if (latestPending) {
        const provider = this.onlineProviderRegistry.getProviderByKey(latestPending.providerKey);
        if (provider) {
          await this.reconcilePendingPaymentWithProvider(latestPending, provider, actor);
        }
      }
    }

    const [booking, paymentRows] = await Promise.all([
      this.prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          bookingCode: true,
          status: true,
          paymentMethod: true,
          paymentStatus: true,
          totalAmount: true,
          currency: true,
          holdExpiresAt: true,
          confirmedAt: true,
        },
      }),
      this.prisma.payment.findMany({
        where: { bookingId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    ]);

    const currentBooking = booking ?? preBooking;
    const payments = (paymentRows as unknown as PaymentRowForDto[]).map(toPaymentDto);

    return {
      bookingId: currentBooking.id,
      bookingCode: currentBooking.bookingCode,
      bookingStatus: currentBooking.status,
      paymentMethod: currentBooking.paymentMethod,
      paymentStatus: currentBooking.paymentStatus,
      totalAmount: serializeDecimalMoney(currentBooking.totalAmount),
      currency: currentBooking.currency.trim(),
      holdExpiresAt: currentBooking.holdExpiresAt ? currentBooking.holdExpiresAt.toISOString() : null,
      confirmedAt: currentBooking.confirmedAt ? currentBooking.confirmedAt.toISOString() : null,
      latestPayment: payments[0] ?? null,
      payments,
    };
  }

  async confirmOnlinePayment(
    user: AuthenticatedUser,
    paymentId: string,
    input: ConfirmPaymentBodyInput,
    actor: PaymentsActorContext,
  ): Promise<ConfirmPaymentResponseDto> {
    const prePayment = (await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        booking: {
          select: {
            id: true,
            customerId: true,
            status: true,
            paymentStatus: true,
            holdExpiresAt: true,
          },
        },
      },
    })) as unknown as (PaymentRowForDto & {
      booking: {
        id: string;
        customerId: string;
        status: BookingStatus;
        paymentStatus: PaymentStatus;
        holdExpiresAt: Date | null;
      } | null;
    }) | null;

    if (!prePayment || !prePayment.booking) {
      throw new NotFoundException({
        errorCode: 'PAYMENT_NOT_FOUND',
        message: 'عملية الدفع غير موجودة',
      });
    }

    await this.ownershipService.assertCustomerOwns(user, prePayment.booking.customerId, {
      entityType: 'Payment',
      entityId: paymentId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      traceId: actor.traceId,
    });

    if (prePayment.method !== SharedPaymentMethod.ONLINE) {
      throw new ConflictException({
        errorCode: 'PAYMENT_METHOD_NOT_ONLINE',
        message: 'تأكيد الدفع عبر المزود متاح للمدفوعات الإلكترونية فقط',
      });
    }

    if (prePayment.status !== SharedPaymentStatus.PENDING) {
      throw new ConflictException({
        errorCode: 'INVALID_STATE_TRANSITION',
        message: `لا يمكن تأكيد عملية الدفع في حالتها الحالية (${prePayment.status})`,
      });
    }

    const preCheckUtc = new Date();
    this.assertBookingEligibleForPayment(
      {
        status: prePayment.booking.status,
        paymentStatus: prePayment.booking.paymentStatus,
        holdExpiresAt: prePayment.booking.holdExpiresAt,
      },
      preCheckUtc,
    );

    const provider = this.onlineProviderRegistry.getProviderByKey(prePayment.providerKey);
    if (!provider) {
      throw new ServiceUnavailableException({
        errorCode: 'PAYMENT_PROVIDER_UNCONFIGURED',
        message: 'مزود الدفع الإلكتروني غير مهيأ',
      });
    }
    const confirmFn = provider.confirmIntent;
    if (typeof confirmFn !== 'function') {
      throw new ConflictException({
        errorCode: 'PAYMENT_CONFIRM_NOT_SUPPORTED',
        message: 'مزود الدفع المحدد لا يدعم التأكيد المباشر',
      });
    }

    const providerReference =
      normalizeOptionalText(input.providerReference) ??
      normalizeOptionalText(prePayment.providerReference);
    if (!providerReference) {
      throw new BadRequestException({
        errorCode: 'PAYMENT_VALIDATION_ERROR',
        message: 'مرجع المزود مطلوب لإتمام التأكيد',
      });
    }

    const confirmedIntent = await this.invokePaymentGateway(
      () =>
        confirmFn.call(provider, {
          merchantOrderId: prePayment.merchantOrderId,
          providerReference,
        }),
      'تعذر تأكيد الدفع مع المزود حالياً',
    );

    const nowUtc = new Date();
    const expectedPiasters = tryParsePiasters(prePayment.amount);
    const receivedPiasters = tryParsePiasters(confirmedIntent.amount);

    if (
      confirmedIntent.currency.trim().toUpperCase() !== 'EGP' ||
      expectedPiasters === null ||
      receivedPiasters !== expectedPiasters
    ) {
      await this.auditService.record({
        actorUserId: actor.userId ?? user.id,
        actorRole: actor.actorRole ?? user.primaryRole,
        action: 'PAYMENT_AMOUNT_MISMATCH',
        entityType: 'Payment',
        entityId: paymentId,
        afterState: {
          merchantOrderId: prePayment.merchantOrderId,
          expectedAmount: serializeDecimalMoney(prePayment.amount),
          receivedAmount: confirmedIntent.amount,
          receivedCurrency: confirmedIntent.currency,
          source: 'confirmIntent',
        },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      });

      throw new ConflictException({
        errorCode: 'PAYMENT_AMOUNT_MISMATCH',
        message: 'تعارض في قيمة أو عملة تأكيد الدفع',
      });
    }

    const targetStatus: PaymentStatus =
      confirmedIntent.status === 'PAID'
        ? SharedPaymentStatus.PAID
        : confirmedIntent.status === 'FAILED'
          ? SharedPaymentStatus.FAILED
          : SharedPaymentStatus.PENDING;

    const txOutcome = await this.applyAuthoritativeResolution({
      paymentId,
      targetStatus,
      providerKey: provider.providerKey,
      eventType: 'DIRECT_WALLET_CONFIRM',
      rawProviderStatus: confirmedIntent.status,
      providerReference:
        normalizeOptionalText(confirmedIntent.providerReference) ?? providerReference,
      providerTransactionId: null,
      deliveryId: null,
      amount: confirmedIntent.amount,
      currency: confirmedIntent.currency,
      signatureVerified: true,
      eventTimestamp: nowUtc,
      rawPayload: confirmedIntent.nextAction,
      actor,
      nowUtc,
    });

    if (txOutcome.kind === 'amount_mismatch') {
      throw new ConflictException({
        errorCode: 'PAYMENT_AMOUNT_MISMATCH',
        message: 'تعارض في قيمة أو عملة تأكيد الدفع',
      });
    }

    if (txOutcome.kind !== 'duplicate_ignored') {
      await this.emitPostCommitHooks(txOutcome.hooks);
    }

    if (txOutcome.kind === 'reconciliation_required') {
      throw new ConflictException({
        errorCode: 'PAYMENT_RECONCILIATION_REQUIRED',
        message: 'تم استلام تأكيد الدفع بعد انتهاء أو إلغاء الحجز أو سداده مسبقاً وتتم مراجعته مالياً',
      });
    }

    const updatedPayment = (await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        booking: {
          select: {
            status: true,
            paymentStatus: true,
          },
        },
      },
    })) as unknown as (PaymentRowForDto & {
      booking: { status: BookingStatus; paymentStatus: PaymentStatus } | null;
    }) | null;

    if (!updatedPayment || !updatedPayment.booking) {
      throw new NotFoundException({
        errorCode: 'PAYMENT_NOT_FOUND',
        message: 'عملية الدفع غير موجودة',
      });
    }

    return {
      payment: toPaymentDto(updatedPayment),
      bookingStatus: updatedPayment.booking.status,
      bookingPaymentStatus: updatedPayment.booking.paymentStatus,
    };
  }

  async processWebhook(
    providerKey: string,
    headers: Record<string, string | string[] | undefined>,
    rawBody: Buffer | undefined,
    actor: PaymentsActorContext,
  ): Promise<WebhookProcessResponseDto> {
    const provider = this.onlineProviderRegistry.getProviderByKey(providerKey);
    if (!provider) {
      throw new NotFoundException({
        errorCode: 'PAYMENT_PROVIDER_NOT_FOUND',
        message: 'مزود الدفع المحدد غير مسجل',
      });
    }

    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      await this.auditService.record({
        actorUserId: null,
        actorRole: null,
        action: 'PAYMENT_WEBHOOK_INVALID',
        entityType: 'PaymentWebhook',
        entityId: provider.providerKey,
        afterState: { reason: 'MISSING_OR_EMPTY_RAW_BODY' },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      });

      throw new BadRequestException({
        errorCode: 'PAYMENT_WEBHOOK_INVALID',
        message: 'جسم طلب Webhook الخام مطلوب للتحقق من التوقيع',
      });
    }

    let verified;
    try {
      verified = await provider.verifyAndParseWebhook({ headers, rawBody });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Invalid webhook signature';
      await this.auditService.record({
        actorUserId: null,
        actorRole: null,
        action: 'PAYMENT_WEBHOOK_INVALID',
        entityType: 'PaymentWebhook',
        entityId: provider.providerKey,
        afterState: {
          reason: sanitizeErrorMessage(msg).slice(0, 300),
        },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      });

      throw new UnauthorizedException({
        errorCode: 'PAYMENT_WEBHOOK_INVALID',
        message: 'توقيع Webhook غير صالح أو منتهي الصلاحية',
      });
    }

    const prePayment = await this.prisma.payment.findUnique({
      where: { merchantOrderId: verified.merchantOrderId },
      select: { id: true, providerKey: true },
    });

    if (!prePayment || prePayment.providerKey !== provider.providerKey) {
      await this.auditService.record({
        actorUserId: null,
        actorRole: null,
        action: 'PAYMENT_WEBHOOK_ORDER_NOT_FOUND',
        entityType: 'PaymentWebhook',
        entityId: verified.merchantOrderId,
        afterState: {
          providerKey: provider.providerKey,
          deliveryId: verified.deliveryId,
        },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      });

      throw new NotFoundException({
        errorCode: 'PAYMENT_NOT_FOUND',
        message: 'عملية الدفع المرتبطة بالإشعار غير موجودة',
      });
    }

    const nowUtc = new Date();
    const targetStatus: PaymentStatus | 'IGNORED' =
      verified.eventType === 'PAYMENT_SUCCEEDED'
        ? SharedPaymentStatus.PAID
        : verified.eventType === 'PAYMENT_FAILED' || verified.eventType === 'PAYMENT_CANCELLED'
          ? SharedPaymentStatus.FAILED
          : 'IGNORED';

    let rawJsonPayload: unknown = null;
    try {
      rawJsonPayload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      rawJsonPayload = null;
    }

    const normalizedProviderReference = normalizeOptionalText(verified.providerReference);
    const normalizedProviderTransactionId = normalizeOptionalText(verified.providerTransactionId);

    try {
      const outcome = await this.applyAuthoritativeResolution({
        paymentId: prePayment.id,
        targetStatus,
        providerKey: provider.providerKey,
        eventType: verified.eventType,
        rawProviderStatus: verified.rawStatus,
        providerReference: normalizedProviderReference,
        providerTransactionId: normalizedProviderTransactionId,
        deliveryId: verified.deliveryId,
        amount: verified.amount,
        currency: verified.currency,
        signatureVerified: true,
        eventTimestamp: verified.eventTimestampUtc,
        rawPayload: rawJsonPayload,
        actor,
        nowUtc,
      });

      if (outcome.kind === 'amount_mismatch') {
        await this.auditService.record({
          actorUserId: null,
          actorRole: null,
          action: 'PAYMENT_AMOUNT_MISMATCH',
          entityType: 'Payment',
          entityId: prePayment.id,
          afterState: {
            merchantOrderId: verified.merchantOrderId,
            deliveryId: verified.deliveryId,
            providerTransactionId: normalizedProviderTransactionId,
            expectedAmount: outcome.expectedAmount,
            receivedAmount: verified.amount,
            receivedCurrency: verified.currency,
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        });

        throw new ConflictException({
          errorCode: 'PAYMENT_AMOUNT_MISMATCH',
          message: 'قيمة أو عملة Webhook لا تطابق الفاتورة المسجلة',
        });
      }

      if (outcome.kind === 'duplicate_ignored') {
        return {
          status: 'duplicate_ignored',
          paymentId: prePayment.id,
          deliveryId: verified.deliveryId,
          merchantOrderId: verified.merchantOrderId,
        };
      }

      await this.emitPostCommitHooks(outcome.hooks);

      if (outcome.kind === 'reconciliation_required') {
        return {
          status: 'reconciliation_required',
          paymentId: prePayment.id,
          deliveryId: verified.deliveryId,
          merchantOrderId: verified.merchantOrderId,
        };
      }

      return {
        status: targetStatus === 'IGNORED' ? 'ignored' : 'processed',
        paymentId: prePayment.id,
        deliveryId: verified.deliveryId,
        merchantOrderId: verified.merchantOrderId,
      };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return {
          status: 'duplicate_ignored',
          paymentId: prePayment.id,
          deliveryId: verified.deliveryId,
          merchantOrderId: verified.merchantOrderId,
        };
      }
      throw error;
    }
  }

  async collectCashPayment(
    user: AuthenticatedUser,
    bookingId: string,
    input: CollectCashBodyInput,
    actor: PaymentsActorContext,
  ): Promise<CashCollectionOutcomeDto> {
    const collectedPiasters = tryParsePiasters(input.collectedAmount);
    if (collectedPiasters === null || collectedPiasters <= 0) {
      throw new BadRequestException({
        errorCode: 'PAYMENT_VALIDATION_ERROR',
        message: 'قيمة التحصيل النقدي غير صالحة',
      });
    }

    const preBooking = (await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        tripId: true,
        trip: { select: { driverId: true } },
      },
    })) as unknown as {
      id: string;
      tripId: string;
      trip: { driverId: string | null } | null;
    } | null;

    if (!preBooking) {
      throw new NotFoundException({
        errorCode: 'BOOKING_NOT_FOUND',
        message: 'الحجز غير موجود',
      });
    }

    if (user.primaryRole === 'DRIVER') {
      await this.assertDriverActiveForCollection(user, bookingId, actor);
      await this.ownershipService.assertDriverOwns(user, preBooking.trip?.driverId ?? 'UNASSIGNED', {
        allowAdmin: false,
        entityType: 'Booking',
        entityId: bookingId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        traceId: actor.traceId,
      });
    }

    const nowUtc = new Date();
    const maxLockAttempts = 3;
    let lockedTripId = preBooking.tripId;

    for (let attempt = 0; attempt < maxLockAttempts; attempt += 1) {
      const txResult = await this.prisma.$transaction(async (tx) => {
        // Strict global lock order: trips -> bookings -> payments
        await lockRowForUpdate(tx, 'trips', lockedTripId);
        await lockRowForUpdate(tx, 'bookings', bookingId);

        const booking = (await tx.booking.findUnique({
          where: { id: bookingId },
          select: {
            id: true,
            bookingCode: true,
            customerId: true,
            tripId: true,
            status: true,
            paymentStatus: true,
            totalAmount: true,
            currency: true,
            confirmedAt: true,
            trip: { select: { driverId: true } },
          },
        })) as unknown as {
          id: string;
          bookingCode: string;
          customerId: string;
          tripId: string;
          status: BookingStatus;
          paymentStatus: PaymentStatus;
          totalAmount: Prisma.Decimal;
          currency: string;
          confirmedAt: Date | null;
          trip: { driverId: string | null } | null;
        } | null;

        if (!booking) {
          throw new NotFoundException({
            errorCode: 'BOOKING_NOT_FOUND',
            message: 'الحجز غير موجود',
          });
        }

        if (booking.tripId !== lockedTripId) {
          return { retry: true as const, nextTripId: booking.tripId };
        }

        if (user.primaryRole === 'DRIVER') {
          await this.ownershipService.assertDriverOwns(
            user,
            booking.trip?.driverId ?? 'UNASSIGNED',
            {
              allowAdmin: false,
              entityType: 'Booking',
              entityId: bookingId,
              ipAddress: actor.ipAddress,
              userAgent: actor.userAgent,
              traceId: actor.traceId,
            },
          );
        }

        if (NON_PAYABLE_BOOKING_STATUSES.has(booking.status)) {
          throw new ConflictException({
            errorCode: 'BOOKING_NOT_PAYABLE',
            message: `لا يمكن تحصيل نقدية لحجز في الحالة (${booking.status})`,
          });
        }

        if (SETTLED_PAYMENT_STATUSES.has(booking.paymentStatus)) {
          throw new ConflictException({
            errorCode: 'PAYMENT_ALREADY_SETTLED',
            message: 'تم سداد قيمة هذا الحجز بالفعل',
          });
        }

        const expectedPiasters = tryParsePiasters(booking.totalAmount);
        if (expectedPiasters === null || collectedPiasters !== expectedPiasters) {
          throw new BadRequestException({
            errorCode: 'PAYMENT_AMOUNT_MISMATCH',
            message: 'المبلغ المحصل يجب أن يطابق تماماً إجمالي قيمة الحجز بالقرش',
          });
        }

        const existingCashPayment = (await tx.payment.findFirst({
          where: {
            bookingId: booking.id,
            method: SharedPaymentMethod.CASH,
            status: { in: [SharedPaymentStatus.UNPAID, SharedPaymentStatus.PENDING] },
          },
          orderBy: { createdAt: 'desc' },
        })) as unknown as PaymentRowForDto | null;

        const expectedDecimal = formatPiastersToDecimal(expectedPiasters);
        const receiptReference =
          input.receiptReference?.trim() ||
          `CASH-${booking.bookingCode}-${randomBytes(3).toString('hex').toUpperCase()}`;

        let settledPayment: PaymentRowForDto;
        if (existingCashPayment) {
          await lockRowForUpdate(tx, 'payments', existingCashPayment.id);
          const lockedExisting = (await tx.payment.findUnique({
            where: { id: existingCashPayment.id },
          })) as unknown as PaymentRowForDto | null;

          if (!lockedExisting || SETTLED_PAYMENT_STATUSES.has(lockedExisting.status)) {
            throw new ConflictException({
              errorCode: 'PAYMENT_ALREADY_SETTLED',
              message: 'تم تحصيل هذا الدفع بالفعل',
            });
          }
          this.assertPaymentTransitionOrConflict(lockedExisting.status, SharedPaymentStatus.PAID);

          settledPayment = (await tx.payment.update({
            where: { id: lockedExisting.id },
            data: {
              status: SharedPaymentStatus.PAID,
              collectedByUserId: user.id,
              collectedAt: nowUtc,
              paidAt: nowUtc,
              receiptReference,
              ...(input.notes ? { metadata: { notes: input.notes } } : {}),
            },
          })) as unknown as PaymentRowForDto;
        } else {
          const count = await tx.payment.count({ where: { bookingId: booking.id } });
          const merchantOrderId = `SFP-${booking.bookingCode}-${count + 1}`.slice(0, 80);

          settledPayment = (await tx.payment.create({
            data: {
              bookingId: booking.id,
              merchantOrderId,
              method: SharedPaymentMethod.CASH,
              providerKey: this.cashProvider.providerKey,
              status: SharedPaymentStatus.PAID,
              amount: new Prisma.Decimal(expectedDecimal),
              currency: 'EGP',
              collectedByUserId: user.id,
              collectedAt: nowUtc,
              paidAt: nowUtc,
              receiptReference,
              ...(input.notes ? { metadata: { notes: input.notes } } : {}),
            },
          })) as unknown as PaymentRowForDto;
        }

        await tx.paymentTransaction.create({
          data: {
            paymentId: settledPayment.id,
            providerKey: this.cashProvider.providerKey,
            eventType: 'CASH_COLLECTED',
            status: SharedPaymentStatus.PAID,
            rawProviderStatus: 'CASH_COLLECTED',
            amount: new Prisma.Decimal(expectedDecimal),
            currency: 'EGP',
            signatureVerified: true,
            eventTimestamp: nowUtc,
            ...(input.notes ? { rawPayload: { notes: input.notes } } : {}),
          },
        });

        let nextBookingStatus = booking.status;
        let newlyConfirmed = false;
        const bookingUpdateData: Prisma.BookingUpdateInput = {
          paymentStatus: SharedPaymentStatus.PAID,
        };

        if (booking.status === 'PENDING' || booking.status === 'AWAITING_APPROVAL') {
          this.assertBookingTransitionOrConflict(booking.status, SharedBookingStatus.CONFIRMED);
          nextBookingStatus = SharedBookingStatus.CONFIRMED;
          newlyConfirmed = true;
          bookingUpdateData.status = SharedBookingStatus.CONFIRMED;
          bookingUpdateData.confirmedAt = booking.confirmedAt ?? nowUtc;
          bookingUpdateData.holdExpiresAt = null;
        }

        await tx.booking.update({
          where: { id: booking.id },
          data: bookingUpdateData,
        });

        if (newlyConfirmed) {
          await tx.bookingStatusHistory.create({
            data: {
              bookingId: booking.id,
              fromStatus: booking.status,
              toStatus: SharedBookingStatus.CONFIRMED,
              changedByUserId: user.id,
              actorRole: user.primaryRole,
              reason: 'تأكيد الحجز بعد التحصيل النقدي',
              createdAt: nowUtc,
            },
          });
        }

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? user.id,
            actorRole: actor.actorRole ?? user.primaryRole,
            action: 'PAYMENT_CASH_COLLECTED',
            entityType: 'Payment',
            entityId: settledPayment.id,
            afterState: {
              bookingId: booking.id,
              bookingCode: booking.bookingCode,
              amount: expectedDecimal,
              currency: 'EGP',
              collectedByUserId: user.id,
              receiptReference,
              bookingStatus: nextBookingStatus,
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return {
          retry: false as const,
          outcome: {
            payment: toPaymentDto(settledPayment),
            bookingId: booking.id,
            bookingCode: booking.bookingCode,
            bookingStatus: nextBookingStatus,
            bookingPaymentStatus: SharedPaymentStatus.PAID,
          } satisfies CashCollectionOutcomeDto,
          hooks: {
            bookingEvent: {
              bookingId: booking.id,
              bookingCode: booking.bookingCode,
              customerId: booking.customerId,
              tripId: booking.tripId,
              driverId: booking.trip?.driverId ?? null,
              ...(newlyConfirmed ? { previousStatus: booking.status } : {}),
              status: nextBookingStatus,
              paymentStatus: SharedPaymentStatus.PAID,
              updatedAt: nowUtc.toISOString(),
            },
            notification: {
              kind: 'succeeded' as const,
              paymentId: settledPayment.id,
              bookingId: booking.id,
              bookingCode: booking.bookingCode,
              customerId: booking.customerId,
              amount: expectedDecimal,
              currency: 'EGP',
              newlyConfirmed,
            },
          } satisfies PostCommitPaymentHooks,
        };
      });

      if (!txResult.retry) {
        await this.emitPostCommitHooks(txResult.hooks);
        return txResult.outcome;
      }
      lockedTripId = txResult.nextTripId;
    }

    throw new ConflictException({
      errorCode: 'PAYMENT_CONCURRENT_MODIFICATION',
      message: 'تعذر إتمام التحصيل النقدي بسبب تعديل متزامن، يرجى المحاولة مجدداً',
    });
  }

  async refundPayment(
    user: AuthenticatedUser,
    paymentId: string,
    input: RefundPaymentBodyInput,
    actor: PaymentsActorContext,
  ): Promise<RefundPaymentOutcomeDto> {
    const requestedPiasters = tryParsePiasters(input.amount);
    if (requestedPiasters === null || requestedPiasters <= 0) {
      throw new BadRequestException({
        errorCode: 'PAYMENT_VALIDATION_ERROR',
        message: 'قيمة الاسترداد يجب أن تكون موجبة وبحد أقصى خانتين عشريتين',
      });
    }
    const requestedDecimal = formatPiastersToDecimal(requestedPiasters);
    const trimmedReason = input.reason.trim().slice(0, 500);
    const nowUtc = new Date();

    const preRead = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: { id: true, bookingId: true },
    });
    if (!preRead) {
      throw new NotFoundException({
        errorCode: 'PAYMENT_NOT_FOUND',
        message: 'عملية الدفع غير موجودة',
      });
    }

    const txOutcome = await this.prisma.$transaction(async (tx) => {
      // Strict global lock order: bookings -> payments
      await lockRowForUpdate(tx, 'bookings', preRead.bookingId);
      await lockRowForUpdate(tx, 'payments', paymentId);

      const loaded = await this.loadLockedBookingAndPayment(tx, paymentId);
      if (!loaded) {
        throw new NotFoundException({
          errorCode: 'PAYMENT_NOT_FOUND',
          message: 'عملية الدفع غير موجودة',
        });
      }

      const { payment, booking } = loaded;
      if (payment.status !== 'PAID' && payment.status !== 'PARTIALLY_REFUNDED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `لا يمكن استرداد دفعة في حالتها الحالية (${payment.status})`,
        });
      }

      const totalPiasters = tryParsePiasters(payment.amount) ?? 0;
      const alreadyRefundedPiasters = tryParsePiasters(payment.refundedAmount) ?? 0;
      if (alreadyRefundedPiasters + requestedPiasters > totalPiasters) {
        throw new ConflictException({
          errorCode: 'REFUND_EXCEEDS_PAID_AMOUNT',
          message: 'مبلغ الاسترداد المطلوب يتجاوز الرصيد القابل للاسترداد',
        });
      }

      const nextRefundedPiasters = alreadyRefundedPiasters + requestedPiasters;
      const nextPaymentStatus: PaymentStatus =
        nextRefundedPiasters === totalPiasters
          ? SharedPaymentStatus.REFUNDED
          : SharedPaymentStatus.PARTIALLY_REFUNDED;

      if (nextPaymentStatus !== payment.status) {
        this.assertPaymentTransitionOrConflict(payment.status, nextPaymentStatus);
      }

      let refundReference = `CASH-REF-${booking.bookingCode}-${randomBytes(3).toString('hex').toUpperCase()}`;
      let refundStatus: 'PENDING' | 'SUCCEEDED' = 'SUCCEEDED';

      if (payment.method === SharedPaymentMethod.ONLINE) {
        const provider = this.onlineProviderRegistry.getProviderByKey(payment.providerKey);
        const refundFn = provider?.refundPayment;
        if (provider && typeof refundFn === 'function') {
          const txWithId = payment.transactions?.find((t) =>
            Boolean(normalizeOptionalText(t.providerTransactionId)),
          );
          const gatewayTxId =
            normalizeOptionalText(txWithId?.providerTransactionId) ??
            normalizeOptionalText(payment.providerReference) ??
            payment.merchantOrderId;

          const gatewayResult = await this.invokePaymentGateway(
            () =>
              refundFn.call(provider, {
                providerTransactionId: gatewayTxId,
                merchantOrderId: payment.merchantOrderId,
                amount: requestedDecimal,
                currency: 'EGP',
                reason: trimmedReason,
              }),
            'تعذر تنفيذ الاسترداد عبر مزود الدفع حالياً',
          );

          if (gatewayResult.status === 'FAILED') {
            throw new ConflictException({
              errorCode: 'PAYMENT_REFUND_FAILED',
              message: 'رفض مزود الدفع تنفيذ عملية الاسترداد',
            });
          }
          refundReference = normalizeOptionalText(gatewayResult.refundReference) ?? refundReference;
          refundStatus = gatewayResult.status === 'PENDING' ? 'PENDING' : 'SUCCEEDED';
        }
      }

      const normalizedRefundReference = normalizeOptionalText(refundReference);

      const createdRefund = await tx.refund.create({
        data: {
          paymentId: payment.id,
          requestedByUserId: user.id,
          refundReference: normalizedRefundReference,
          amount: new Prisma.Decimal(requestedDecimal),
          currency: 'EGP',
          status: refundStatus,
          reason: trimmedReason,
          processedAt: refundStatus === 'SUCCEEDED' ? nowUtc : null,
        },
      });

      const nextRefundedDecimal = formatPiastersToDecimal(nextRefundedPiasters);
      const updatedPayment = (await tx.payment.update({
        where: { id: payment.id },
        data: {
          refundedAmount: new Prisma.Decimal(nextRefundedDecimal),
          status: nextPaymentStatus,
        },
      })) as unknown as PaymentRowForDto;

      await tx.paymentTransaction.create({
        data: {
          paymentId: payment.id,
          providerKey: payment.providerKey,
          eventType: 'REFUND_PROCESSED',
          providerTransactionId: normalizedRefundReference,
          status: nextPaymentStatus,
          rawProviderStatus: refundStatus,
          amount: new Prisma.Decimal(requestedDecimal),
          currency: 'EGP',
          signatureVerified: true,
          eventTimestamp: nowUtc,
          rawPayload: { reason: trimmedReason, refundId: createdRefund.id },
        },
      });

      await tx.booking.update({
        where: { id: booking.id },
        data: { paymentStatus: nextPaymentStatus },
      });

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? user.id,
          actorRole: actor.actorRole ?? user.primaryRole,
          action: 'PAYMENT_REFUNDED',
          entityType: 'Payment',
          entityId: payment.id,
          beforeState: {
            status: payment.status,
            refundedAmount: serializeDecimalMoney(payment.refundedAmount),
          },
          afterState: {
            status: nextPaymentStatus,
            refundedAmount: nextRefundedDecimal,
            refundId: createdRefund.id,
            refundAmount: requestedDecimal,
            refundReference,
            reason: trimmedReason,
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return {
        outcome: {
          payment: toPaymentDto(updatedPayment),
          refund: {
            id: createdRefund.id,
            paymentId: createdRefund.paymentId,
            requestedByUserId: createdRefund.requestedByUserId ?? null,
            refundReference: createdRefund.refundReference ?? null,
            amount: serializeDecimalMoney(createdRefund.amount),
            currency: createdRefund.currency.trim(),
            status: createdRefund.status,
            reason: createdRefund.reason,
            failureReason: createdRefund.failureReason ?? null,
            processedAt: createdRefund.processedAt ? createdRefund.processedAt.toISOString() : null,
            createdAt: createdRefund.createdAt.toISOString(),
          },
          bookingPaymentStatus: nextPaymentStatus,
        } satisfies RefundPaymentOutcomeDto,
        bookingEvent: {
          bookingId: booking.id,
          bookingCode: booking.bookingCode,
          customerId: booking.customerId,
          tripId: booking.tripId,
          driverId: booking.trip?.driverId ?? null,
          status: booking.status,
          paymentStatus: nextPaymentStatus,
          updatedAt: nowUtc.toISOString(),
        } satisfies BookingUpdatedPayload,
        notificationInput: {
          paymentId: payment.id,
          bookingId: booking.id,
          bookingCode: booking.bookingCode,
          customerId: booking.customerId,
          refundId: createdRefund.id,
          refundAmount: requestedDecimal,
          currency: 'EGP',
          paymentStatus: nextPaymentStatus,
        },
      };
    });

    this.realtimePublisher?.publishBookingUpdated(txOutcome.bookingEvent);
    await this.notificationsService?.notifyPaymentRefunded(txOutcome.notificationInput);

    return txOutcome.outcome;
  }

  async listAdminPayments(query: ListAdminPaymentsQuery): Promise<PaginatedAdminPaymentsResponse> {
    const dateRange = resolveTripDateFilterRange(query.from, query.to);
    const where: Prisma.PaymentWhereInput = {
      ...(query.status ? { status: query.status as PaymentStatus } : {}),
      ...(query.method ? { method: query.method as PaymentMethod } : {}),
      ...(query.providerKey ? { providerKey: query.providerKey } : {}),
      ...(query.bookingId ? { bookingId: query.bookingId } : {}),
      ...(dateRange ? { createdAt: dateRange } : {}),
      ...(query.search
        ? {
            OR: [
              { merchantOrderId: { contains: query.search, mode: 'insensitive' } },
              { receiptReference: { contains: query.search, mode: 'insensitive' } },
              { providerReference: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: ADMIN_PAYMENT_DETAIL_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.payment.count({ where }),
    ]);

    return {
      items: (rows as unknown as PaymentRowForDto[]).map(toAdminPaymentDetailDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getAdminPaymentById(paymentId: string): Promise<AdminPaymentDetailDto> {
    const row = (await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: ADMIN_PAYMENT_DETAIL_INCLUDE,
    })) as unknown as PaymentRowForDto | null;

    if (!row) {
      throw new NotFoundException({
        errorCode: 'PAYMENT_NOT_FOUND',
        message: 'عملية الدفع غير موجودة',
      });
    }

    return toAdminPaymentDetailDto(row);
  }

  private async reconcilePendingPaymentWithProvider(
    payment: PaymentRowForDto,
    provider: OnlinePaymentProvider,
    actor: PaymentsActorContext,
  ): Promise<void> {
    try {
      const statusResult = await provider.fetchPaymentStatus({
        merchantOrderId: payment.merchantOrderId,
        providerReference: normalizeOptionalText(payment.providerReference) ?? undefined,
      });

      if (statusResult.providerStatus === 'PENDING') {
        return;
      }

      const mappedStatus = mapProviderStatusToDomain(statusResult.providerStatus);
      const outcome = await this.applyAuthoritativeResolution({
        paymentId: payment.id,
        targetStatus: mappedStatus,
        providerKey: provider.providerKey,
        eventType: 'STATUS_INQUIRY_RECONCILED',
        rawProviderStatus: statusResult.providerStatus,
        providerReference:
          normalizeOptionalText(statusResult.providerReference) ??
          normalizeOptionalText(payment.providerReference),
        providerTransactionId: normalizeOptionalText(statusResult.providerTransactionId),
        deliveryId: null,
        amount: statusResult.amount,
        currency: statusResult.currency,
        signatureVerified: true,
        eventTimestamp: new Date(),
        rawPayload: statusResult,
        actor,
        nowUtc: new Date(),
      });

      if (outcome.kind === 'amount_mismatch') {
        await this.auditService.record({
          actorUserId: actor.userId ?? null,
          actorRole: actor.actorRole ?? null,
          action: 'PAYMENT_AMOUNT_MISMATCH',
          entityType: 'Payment',
          entityId: payment.id,
          afterState: {
            merchantOrderId: payment.merchantOrderId,
            expectedAmount: outcome.expectedAmount,
            receivedAmount: statusResult.amount,
            receivedCurrency: statusResult.currency,
            source: 'fetchPaymentStatus',
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        });
        return;
      }

      if (outcome.kind !== 'duplicate_ignored') {
        await this.emitPostCommitHooks(outcome.hooks);
      }
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return;
      }
      const msg = error instanceof Error ? error.message : 'Status inquiry error';
      this.logger.warn(
        `Non-fatal status inquiry failure for ${payment.merchantOrderId}: ${sanitizeErrorMessage(msg)}`,
      );
    }
  }

  private async applyAuthoritativeResolution(params: {
    paymentId: string;
    targetStatus: PaymentStatus | 'IGNORED';
    providerKey: string;
    eventType: string;
    rawProviderStatus: string | null;
    providerReference: string | null;
    providerTransactionId: string | null;
    deliveryId: string | null;
    amount: string;
    currency: string;
    signatureVerified: boolean;
    eventTimestamp: Date;
    rawPayload: unknown;
    actor: PaymentsActorContext;
    nowUtc: Date;
  }): Promise<
    | { kind: 'duplicate_ignored' }
    | { kind: 'amount_mismatch'; expectedAmount: string }
    | { kind: 'reconciliation_required'; hooks: PostCommitPaymentHooks }
    | { kind: 'processed'; hooks: PostCommitPaymentHooks }
  > {
    const normalizedProviderReference = normalizeOptionalText(params.providerReference);
    const normalizedProviderTransactionId = normalizeOptionalText(params.providerTransactionId);
    const normalizedDeliveryId = normalizeOptionalText(params.deliveryId);

    const preRead = await this.prisma.payment.findUnique({
      where: { id: params.paymentId },
      select: { id: true, bookingId: true },
    });
    if (!preRead) {
      throw new NotFoundException({
        errorCode: 'PAYMENT_NOT_FOUND',
        message: 'عملية الدفع غير موجودة',
      });
    }

    let lockBookingId = preRead.bookingId;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const txRes = await this.prisma.$transaction(async (tx) => {
        // Strict global lock order: bookings -> payments
        await lockRowForUpdate(tx, 'bookings', lockBookingId);
        await lockRowForUpdate(tx, 'payments', params.paymentId);

        const loaded = await this.loadLockedBookingAndPayment(tx, params.paymentId);
        if (!loaded) {
          throw new NotFoundException({
            errorCode: 'PAYMENT_NOT_FOUND',
            message: 'عملية الدفع غير موجودة',
          });
        }

        const { payment, booking } = loaded;
        if (booking.id !== lockBookingId) {
          return { retry: true as const, nextBookingId: booking.id };
        }

        if (normalizedDeliveryId || normalizedProviderTransactionId) {
          const orClauses: Prisma.PaymentTransactionWhereInput[] = [];
          if (normalizedDeliveryId) {
            orClauses.push({ deliveryId: normalizedDeliveryId });
          }
          if (normalizedProviderTransactionId) {
            orClauses.push({ providerTransactionId: normalizedProviderTransactionId });
          }
          const existingTx = await tx.paymentTransaction.findFirst({
            where: {
              providerKey: params.providerKey,
              OR: orClauses,
            },
            select: { id: true },
          });
          if (existingTx) {
            return { retry: false as const, result: { kind: 'duplicate_ignored' as const } };
          }
        }

        const expectedPiasters = tryParsePiasters(payment.amount);
        const receivedPiasters = tryParsePiasters(params.amount);
        const expectedAmountStr = serializeDecimalMoney(payment.amount);
        const normalizedCurrency = params.currency.trim().toUpperCase();
        const paymentCurrency = payment.currency.trim().toUpperCase();

        if (
          normalizedCurrency !== 'EGP' ||
          normalizedCurrency !== paymentCurrency ||
          expectedPiasters === null ||
          receivedPiasters !== expectedPiasters
        ) {
          return {
            retry: false as const,
            result: { kind: 'amount_mismatch' as const, expectedAmount: expectedAmountStr },
          };
        }

        if (params.targetStatus === 'IGNORED') {
          await tx.paymentTransaction.create({
            data: {
              paymentId: payment.id,
              providerKey: params.providerKey,
              eventType: params.eventType,
              providerTransactionId: normalizedProviderTransactionId,
              deliveryId: normalizedDeliveryId,
              status: payment.status,
              rawProviderStatus: params.rawProviderStatus,
              amount: new Prisma.Decimal(expectedAmountStr),
              currency: 'EGP',
              signatureVerified: params.signatureVerified,
              eventTimestamp: params.eventTimestamp,
              rawPayload: redactSensitiveData(params.rawPayload) as Prisma.InputJsonValue,
            },
          });

          return {
            retry: false as const,
            result: {
              kind: 'processed' as const,
              hooks: { bookingEvent: null, notification: null },
            },
          };
        }

        if (params.targetStatus === SharedPaymentStatus.PAID) {
          if (SETTLED_PAYMENT_STATUSES.has(payment.status)) {
            return { retry: false as const, result: { kind: 'duplicate_ignored' as const } };
          }

          if (
            RECONCILIATION_BOOKING_STATUSES.has(booking.status) ||
            payment.status === SharedPaymentStatus.FAILED ||
            (SETTLED_PAYMENT_STATUSES.has(booking.paymentStatus) &&
              payment.status !== SharedPaymentStatus.PAID)
          ) {
            await tx.paymentTransaction.create({
              data: {
                paymentId: payment.id,
                providerKey: params.providerKey,
                eventType: 'LATE_PAYMENT_NEEDS_RECONCILIATION',
                providerTransactionId: normalizedProviderTransactionId,
                deliveryId: normalizedDeliveryId,
                status: payment.status,
                rawProviderStatus: params.rawProviderStatus,
                amount: new Prisma.Decimal(expectedAmountStr),
                currency: 'EGP',
                signatureVerified: params.signatureVerified,
                eventTimestamp: params.eventTimestamp,
                rawPayload: redactSensitiveData(params.rawPayload) as Prisma.InputJsonValue,
              },
            });

            await this.auditService.record(
              {
                actorUserId: params.actor.userId ?? null,
                actorRole: params.actor.actorRole ?? null,
                action: 'LATE_PAYMENT_NEEDS_RECONCILIATION',
                entityType: 'Payment',
                entityId: payment.id,
                afterState: {
                  bookingId: booking.id,
                  bookingCode: booking.bookingCode,
                  bookingStatus: booking.status,
                  bookingPaymentStatus: booking.paymentStatus,
                  paymentStatus: payment.status,
                  merchantOrderId: payment.merchantOrderId,
                  amount: expectedAmountStr,
                  providerTransactionId: normalizedProviderTransactionId,
                },
                ipAddress: params.actor.ipAddress ?? null,
                userAgent: params.actor.userAgent ?? null,
                traceId: params.actor.traceId ?? null,
              },
              tx,
            );

            return {
              retry: false as const,
              result: {
                kind: 'reconciliation_required' as const,
                hooks: {
                  bookingEvent: null,
                  notification: {
                    kind: 'late_reconciliation' as const,
                    paymentId: payment.id,
                    bookingId: booking.id,
                    bookingCode: booking.bookingCode,
                    merchantOrderId: payment.merchantOrderId,
                    amount: expectedAmountStr,
                    currency: 'EGP',
                    bookingStatus: booking.status,
                  },
                },
              },
            };
          }

          this.assertPaymentTransitionOrConflict(payment.status, SharedPaymentStatus.PAID);

          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: SharedPaymentStatus.PAID,
              paidAt: payment.paidAt ?? params.nowUtc,
              providerReference:
                normalizedProviderReference ?? normalizeOptionalText(payment.providerReference),
            },
          });

          await tx.paymentTransaction.create({
            data: {
              paymentId: payment.id,
              providerKey: params.providerKey,
              eventType: params.eventType,
              providerTransactionId: normalizedProviderTransactionId,
              deliveryId: normalizedDeliveryId,
              status: SharedPaymentStatus.PAID,
              rawProviderStatus: params.rawProviderStatus,
              amount: new Prisma.Decimal(expectedAmountStr),
              currency: 'EGP',
              signatureVerified: params.signatureVerified,
              eventTimestamp: params.eventTimestamp,
              rawPayload: redactSensitiveData(params.rawPayload) as Prisma.InputJsonValue,
            },
          });

          let nextBookingStatus = booking.status;
          let newlyConfirmed = false;
          const bookingUpdate: Prisma.BookingUpdateInput = {
            paymentStatus: SharedPaymentStatus.PAID,
          };

          if (booking.status === 'PENDING' || booking.status === 'AWAITING_APPROVAL') {
            this.assertBookingTransitionOrConflict(booking.status, SharedBookingStatus.CONFIRMED);
            nextBookingStatus = SharedBookingStatus.CONFIRMED;
            newlyConfirmed = true;
            bookingUpdate.status = SharedBookingStatus.CONFIRMED;
            bookingUpdate.confirmedAt = booking.confirmedAt ?? params.nowUtc;
            bookingUpdate.holdExpiresAt = null;
          }

          await tx.booking.update({
            where: { id: booking.id },
            data: bookingUpdate,
          });

          if (newlyConfirmed) {
            await tx.bookingStatusHistory.create({
              data: {
                bookingId: booking.id,
                fromStatus: booking.status,
                toStatus: SharedBookingStatus.CONFIRMED,
                changedByUserId: params.actor.userId ?? null,
                actorRole: params.actor.actorRole ?? null,
                reason: 'تأكيد الحجز بعد نجاح الدفع الإلكتروني',
                createdAt: params.nowUtc,
              },
            });
          }

          await this.auditService.record(
            {
              actorUserId: params.actor.userId ?? null,
              actorRole: params.actor.actorRole ?? null,
              action: 'PAYMENT_SUCCEEDED',
              entityType: 'Payment',
              entityId: payment.id,
              beforeState: {
                paymentStatus: payment.status,
                bookingStatus: booking.status,
              },
              afterState: {
                paymentStatus: SharedPaymentStatus.PAID,
                bookingStatus: nextBookingStatus,
                merchantOrderId: payment.merchantOrderId,
                providerTransactionId: normalizedProviderTransactionId,
                deliveryId: normalizedDeliveryId,
                amount: expectedAmountStr,
                currency: 'EGP',
              },
              ipAddress: params.actor.ipAddress ?? null,
              userAgent: params.actor.userAgent ?? null,
              traceId: params.actor.traceId ?? null,
            },
            tx,
          );

          return {
            retry: false as const,
            result: {
              kind: 'processed' as const,
              hooks: {
                bookingEvent: {
                  bookingId: booking.id,
                  bookingCode: booking.bookingCode,
                  customerId: booking.customerId,
                  tripId: booking.tripId,
                  driverId: booking.trip?.driverId ?? null,
                  ...(newlyConfirmed ? { previousStatus: booking.status } : {}),
                  status: nextBookingStatus,
                  paymentStatus: SharedPaymentStatus.PAID,
                  updatedAt: params.nowUtc.toISOString(),
                },
                notification: {
                  kind: 'succeeded' as const,
                  paymentId: payment.id,
                  bookingId: booking.id,
                  bookingCode: booking.bookingCode,
                  customerId: booking.customerId,
                  amount: expectedAmountStr,
                  currency: 'EGP',
                  newlyConfirmed,
                },
              },
            },
          };
        }

        if (params.targetStatus === SharedPaymentStatus.PENDING) {
          if (
            SETTLED_PAYMENT_STATUSES.has(payment.status) ||
            payment.status === SharedPaymentStatus.FAILED
          ) {
            return { retry: false as const, result: { kind: 'duplicate_ignored' as const } };
          }

          if (payment.status !== SharedPaymentStatus.PENDING) {
            this.assertPaymentTransitionOrConflict(payment.status, SharedPaymentStatus.PENDING);
          }

          const nextProviderReference =
            normalizedProviderReference ?? normalizeOptionalText(payment.providerReference);
          if (
            payment.status !== SharedPaymentStatus.PENDING ||
            nextProviderReference !== normalizeOptionalText(payment.providerReference)
          ) {
            await tx.payment.update({
              where: { id: payment.id },
              data: {
                status: SharedPaymentStatus.PENDING,
                providerReference: nextProviderReference,
              },
            });
          }

          await tx.paymentTransaction.create({
            data: {
              paymentId: payment.id,
              providerKey: params.providerKey,
              eventType: params.eventType,
              providerTransactionId: normalizedProviderTransactionId,
              deliveryId: normalizedDeliveryId,
              status: SharedPaymentStatus.PENDING,
              rawProviderStatus: params.rawProviderStatus,
              amount: new Prisma.Decimal(expectedAmountStr),
              currency: 'EGP',
              signatureVerified: params.signatureVerified,
              eventTimestamp: params.eventTimestamp,
              rawPayload: redactSensitiveData(params.rawPayload) as Prisma.InputJsonValue,
            },
          });

          let nextBookingPaymentStatus = booking.paymentStatus;
          if (
            !RECONCILIATION_BOOKING_STATUSES.has(booking.status) &&
            booking.paymentStatus === SharedPaymentStatus.UNPAID
          ) {
            this.assertPaymentTransitionOrConflict(
              booking.paymentStatus,
              SharedPaymentStatus.PENDING,
            );
            nextBookingPaymentStatus = SharedPaymentStatus.PENDING;
            await tx.booking.update({
              where: { id: booking.id },
              data: { paymentStatus: SharedPaymentStatus.PENDING },
            });
          }

          await this.auditService.record(
            {
              actorUserId: params.actor.userId ?? null,
              actorRole: params.actor.actorRole ?? null,
              action: 'PAYMENT_CONFIRMATION_PENDING',
              entityType: 'Payment',
              entityId: payment.id,
              beforeState: {
                paymentStatus: payment.status,
                bookingStatus: booking.status,
              },
              afterState: {
                paymentStatus: SharedPaymentStatus.PENDING,
                bookingStatus: booking.status,
                merchantOrderId: payment.merchantOrderId,
                providerReference: nextProviderReference,
                rawProviderStatus: params.rawProviderStatus,
              },
              ipAddress: params.actor.ipAddress ?? null,
              userAgent: params.actor.userAgent ?? null,
              traceId: params.actor.traceId ?? null,
            },
            tx,
          );

          return {
            retry: false as const,
            result: {
              kind: 'processed' as const,
              hooks: {
                bookingEvent:
                  nextBookingPaymentStatus !== booking.paymentStatus
                    ? {
                        bookingId: booking.id,
                        bookingCode: booking.bookingCode,
                        customerId: booking.customerId,
                        tripId: booking.tripId,
                        driverId: booking.trip?.driverId ?? null,
                        status: booking.status,
                        paymentStatus: nextBookingPaymentStatus,
                        updatedAt: params.nowUtc.toISOString(),
                      }
                    : null,
                notification: null,
              },
            },
          };
        }

        if (params.targetStatus !== SharedPaymentStatus.FAILED) {
          throw new Error(
            `Unsupported authoritative payment resolution target status: ${params.targetStatus}`,
          );
        }

        // Failure / cancellation path
        if (SETTLED_PAYMENT_STATUSES.has(payment.status)) {
          return { retry: false as const, result: { kind: 'duplicate_ignored' as const } };
        }

        if (payment.status !== SharedPaymentStatus.FAILED) {
          this.assertPaymentTransitionOrConflict(payment.status, SharedPaymentStatus.FAILED);
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: SharedPaymentStatus.FAILED },
          });
        }

        await tx.paymentTransaction.create({
          data: {
            paymentId: payment.id,
            providerKey: params.providerKey,
            eventType: params.eventType,
            providerTransactionId: normalizedProviderTransactionId,
            deliveryId: normalizedDeliveryId,
            status: SharedPaymentStatus.FAILED,
            rawProviderStatus: params.rawProviderStatus,
            amount: new Prisma.Decimal(expectedAmountStr),
            currency: 'EGP',
            signatureVerified: params.signatureVerified,
            eventTimestamp: params.eventTimestamp,
            rawPayload: redactSensitiveData(params.rawPayload) as Prisma.InputJsonValue,
          },
        });

        let nextBookingPaymentStatus = booking.paymentStatus;
        if (
          booking.paymentStatus === SharedPaymentStatus.UNPAID ||
          booking.paymentStatus === SharedPaymentStatus.PENDING
        ) {
          this.assertPaymentTransitionOrConflict(booking.paymentStatus, SharedPaymentStatus.FAILED);
          nextBookingPaymentStatus = SharedPaymentStatus.FAILED;
          await tx.booking.update({
            where: { id: booking.id },
            data: { paymentStatus: SharedPaymentStatus.FAILED },
          });
        }

        await this.auditService.record(
          {
            actorUserId: params.actor.userId ?? null,
            actorRole: params.actor.actorRole ?? null,
            action: 'PAYMENT_FAILED',
            entityType: 'Payment',
            entityId: payment.id,
            beforeState: { paymentStatus: payment.status },
            afterState: {
              paymentStatus: SharedPaymentStatus.FAILED,
              merchantOrderId: payment.merchantOrderId,
              rawProviderStatus: params.rawProviderStatus,
            },
            ipAddress: params.actor.ipAddress ?? null,
            userAgent: params.actor.userAgent ?? null,
            traceId: params.actor.traceId ?? null,
          },
          tx,
        );

        return {
          retry: false as const,
          result: {
            kind: 'processed' as const,
            hooks: {
              bookingEvent: {
                bookingId: booking.id,
                bookingCode: booking.bookingCode,
                customerId: booking.customerId,
                tripId: booking.tripId,
                driverId: booking.trip?.driverId ?? null,
                status: booking.status,
                paymentStatus: nextBookingPaymentStatus,
                updatedAt: params.nowUtc.toISOString(),
              },
              notification: {
                kind: 'failed' as const,
                paymentId: payment.id,
                bookingId: booking.id,
                bookingCode: booking.bookingCode,
                customerId: booking.customerId,
                reason: params.rawProviderStatus,
              },
            },
          },
        };
      });

      if (!txRes.retry) {
        return txRes.result;
      }
      lockBookingId = txRes.nextBookingId;
    }

    throw new ConflictException({
      errorCode: 'PAYMENT_CONCURRENT_MODIFICATION',
      message: 'تعذر تحديث حالة الدفع بسبب تعديل متزامن',
    });
  }

  private async emitPostCommitHooks(hooks: PostCommitPaymentHooks): Promise<void> {
    if (hooks.bookingEvent) {
      this.realtimePublisher?.publishBookingUpdated(hooks.bookingEvent);
    }
    if (!hooks.notification || !this.notificationsService) {
      return;
    }

    switch (hooks.notification.kind) {
      case 'succeeded':
        await this.notificationsService.notifyPaymentSucceeded(hooks.notification);
        return;
      case 'failed':
        await this.notificationsService.notifyPaymentFailed(hooks.notification);
        return;
      case 'late_reconciliation':
        await this.notificationsService.notifyLatePaymentNeedsReconciliation(hooks.notification);
        return;
    }
  }

  private async loadLockedBookingAndPayment(
    tx: Prisma.TransactionClient,
    paymentId: string,
  ): Promise<LoadedLockedBookingAndPayment | null> {
    const payment = (await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        transactions: {
          select: {
            id: true,
            providerTransactionId: true,
            deliveryId: true,
          },
        },
        booking: {
          select: {
            id: true,
            bookingCode: true,
            customerId: true,
            tripId: true,
            status: true,
            paymentStatus: true,
            totalAmount: true,
            currency: true,
            holdExpiresAt: true,
            confirmedAt: true,
            trip: { select: { driverId: true } },
          },
        },
      },
    })) as unknown as (PaymentRowForDto & {
      transactions?: Array<{
        id: string;
        providerTransactionId: string | null;
        deliveryId: string | null;
      }>;
      booking: LoadedLockedBookingAndPayment['booking'] | null;
    }) | null;

    if (!payment || !payment.booking) {
      return null;
    }
    return {
      payment,
      booking: payment.booking,
    };
  }

  private async invokePaymentGateway<T>(
    call: () => Promise<T>,
    unavailableMessage: string,
  ): Promise<T> {
    try {
      return await call();
    } catch (error) {
      const mapped = toHttpExceptionFromPaymentError(error);
      if (mapped) throw mapped;
      throw new ServiceUnavailableException({
        errorCode: 'PAYMENT_PROVIDER_UNAVAILABLE',
        message: unavailableMessage,
      });
    }
  }

  private assertTransitionOrConflict<T extends string>(
    assertFn: (from: T, to: T) => void,
    from: T,
    to: T,
    entityLabelAr: string,
  ): void {
    try {
      assertFn(from, to);
    } catch (err) {
      if (err instanceof InvalidStateTransitionError) {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `انتقال حالة ${entityLabelAr} غير صالح (${from} -> ${to})`,
        });
      }
      throw err;
    }
  }

  private assertPaymentTransitionOrConflict(from: PaymentStatus, to: PaymentStatus): void {
    this.assertTransitionOrConflict(assertPaymentTransition, from, to, 'الدفع');
  }

  private assertBookingTransitionOrConflict(from: BookingStatus, to: BookingStatus): void {
    this.assertTransitionOrConflict(assertBookingTransition, from, to, 'الحجز');
  }

  private assertBookingEligibleForPayment(
    booking: {
      status: BookingStatus;
      paymentStatus: PaymentStatus;
      holdExpiresAt: Date | null;
    },
    nowUtc: Date,
  ): void {
    if (NON_PAYABLE_BOOKING_STATUSES.has(booking.status)) {
      throw new ConflictException({
        errorCode: 'BOOKING_NOT_PAYABLE',
        message: `لا يمكن بدء الدفع لحجز في الحالة (${booking.status})`,
      });
    }

    if (
      booking.status === 'PENDING' &&
      booking.holdExpiresAt &&
      booking.holdExpiresAt.getTime() <= nowUtc.getTime()
    ) {
      throw new ConflictException({
        errorCode: 'BOOKING_HOLD_EXPIRED',
        message: 'انتهت مهلة الحجز المؤقت ولا يمكن إتمام الدفع',
      });
    }

    if (SETTLED_PAYMENT_STATUSES.has(booking.paymentStatus)) {
      throw new ConflictException({
        errorCode: 'PAYMENT_ALREADY_SETTLED',
        message: 'تم سداد قيمة هذا الحجز مسبقاً',
      });
    }
  }

  private async assertDriverActiveForCollection(
    user: AuthenticatedUser,
    bookingId: string,
    actor: PaymentsActorContext,
  ): Promise<void> {
    if (!user.driverId) {
      throw new NotFoundException({
        errorCode: 'DRIVER_PROFILE_NOT_FOUND',
        message: 'ملف السائق غير موجود لهذا الحساب',
      });
    }

    const driver = (await this.prisma.driver.findUnique({
      where: { id: user.driverId },
      select: {
        id: true,
        status: true,
        archivedAt: true,
        user: { select: { status: true } },
      },
    })) as unknown as {
      id: string;
      status: string;
      archivedAt: Date | null;
      user: { status: string } | null;
    } | null;

    if (
      !driver ||
      driver.status === 'SUSPENDED' ||
      driver.status === 'ARCHIVED' ||
      driver.archivedAt !== null ||
      driver.user?.status !== 'ACTIVE'
    ) {
      await this.auditService.record({
        actorUserId: actor.userId ?? user.id,
        actorRole: actor.actorRole ?? user.primaryRole,
        action: 'AUTH_FORBIDDEN',
        entityType: 'Driver',
        entityId: user.driverId,
        afterState: {
          reason: 'DRIVER_ACCOUNT_NOT_ACTIVE',
          driverStatus: driver?.status ?? null,
          driverArchivedAt: driver?.archivedAt ? driver.archivedAt.toISOString() : null,
          userStatus: driver?.user?.status ?? null,
          bookingId,
        },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      });

      throw new ForbiddenException({
        errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
        message: 'حساب السائق موقوف أو مؤرشف ولا يمكنه تحصيل المدفوعات',
      });
    }
  }

  private getSuccessReturnUrl(): string {
    return (
      this.configService?.get('paymentSuccessUrl', { infer: true }) ??
      process.env.PAYMENT_SUCCESS_URL ??
      'http://localhost:3000/bookings/payment-return?status=success'
    );
  }

  private getFailReturnUrl(): string {
    return (
      this.configService?.get('paymentFailUrl', { infer: true }) ??
      process.env.PAYMENT_FAIL_URL ??
      'http://localhost:3000/bookings/payment-return?status=failed'
    );
  }
}
