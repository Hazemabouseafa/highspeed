'use client';

import {
  BookingStatus,
  formatEgpCurrency,
  PaymentMethod,
  PaymentStatus,
  type NormalizedPaymentIntent,
} from '@smart-fleet/shared';
import { CheckCircle2, CreditCard, ExternalLink, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { Bdi, Button, DirectionalIcon } from '@/components/primitives';
import { ApiRequestError } from '@/lib/api-client';
import {
  confirmOnlinePayment,
  createIdempotencyKey,
  initiateBookingPayment,
  resolveCustomerErrorMessage,
  type BookingPaymentStatusDto,
  type CustomerBookingDetailDto,
} from '@/lib/customer-api';

const EGYPT_WALLET_PATTERN = /^(?:\+20|0020|0)1[0125]\d{8}$/;

function isSafeHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function UnsafePaymentUrlAlert() {
  return (
    <div
      role="alert"
      className="w-full rounded-control border border-hairline px-3.5 py-2.5 text-sm font-medium"
      style={{
        backgroundColor: 'var(--status-danger-bg)',
        color: 'var(--status-danger)',
      }}
    >
      تعذر فتح رابط الدفع لأن عنوان التحويل الوارد من مزود الخدمة غير صالح أو غير آمن، يمكنك إعادة
      المحاولة أو التحويل إلى الدفع نقداً.
    </div>
  );
}

export interface BookingPaymentPanelProps {
  booking: CustomerBookingDetailDto;
  paymentStatusInfo: BookingPaymentStatusDto | null;
  highlightPrompt?: boolean;
  onPaymentUpdated: () => Promise<void> | void;
}

export function BookingPaymentPanel({
  booking,
  paymentStatusInfo,
  highlightPrompt = false,
  onPaymentUpdated,
}: BookingPaymentPanelProps) {
  const [channel, setChannel] = useState<PaymentMethod>(booking.paymentMethod);
  const [walletPhone, setWalletPhone] = useState('');
  const [walletError, setWalletError] = useState<string | null>(null);
  const [activeIntent, setActiveIntent] = useState<NormalizedPaymentIntent | null>(null);
  const [initiating, setInitiating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [providerUnconfigured, setProviderUnconfigured] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isTerminalBooking =
    booking.status === BookingStatus.CANCELLED ||
    booking.status === BookingStatus.EXPIRED ||
    booking.status === BookingStatus.COMPLETED ||
    booking.status === BookingStatus.REJECTED;

  const isSettledPayment =
    booking.paymentStatus === PaymentStatus.PAID ||
    booking.paymentStatus === PaymentStatus.PARTIALLY_REFUNDED ||
    booking.paymentStatus === PaymentStatus.REFUNDED;

  const triggerInitiatePayment = useCallback(
    async (selectedMethod: PaymentMethod) => {
      setErrorMsg(null);
      setSuccessMsg(null);
      setProviderUnconfigured(false);
      setWalletError(null);

      const cleanWallet = walletPhone.trim().replace(/[\s()-]+/g, '');
      if (selectedMethod === PaymentMethod.ONLINE && cleanWallet.length > 0) {
        if (!EGYPT_WALLET_PATTERN.test(cleanWallet)) {
          setWalletError('يرجى إدخال رقم محفظة مصري صحيح يبدأ بـ 010 أو 011 أو 012 أو 015');
          return;
        }
      }

      setInitiating(true);
      try {
        const intent = await initiateBookingPayment(
          booking.id,
          {
            method: selectedMethod,
            ...(selectedMethod === PaymentMethod.ONLINE && cleanWallet
              ? { walletPhone: cleanWallet }
              : {}),
          },
          createIdempotencyKey(),
        );
        setActiveIntent(intent);
        await onPaymentUpdated();
      } catch (err) {
        if (
          err instanceof ApiRequestError &&
          (err.statusCode === 503 || err.errorCode === 'PAYMENT_PROVIDER_UNCONFIGURED')
        ) {
          setProviderUnconfigured(true);
          setErrorMsg(err.message);
        } else {
          setErrorMsg(resolveCustomerErrorMessage(err, 'تعذر بدء عملية الدفع، يرجى المحاولة مجدداً'));
        }
      } finally {
        setInitiating(false);
      }
    },
    [booking.id, onPaymentUpdated, walletPhone],
  );

  const handleConfirmDirectWallet = useCallback(async () => {
    if (!activeIntent) return;
    setErrorMsg(null);
    setConfirming(true);
    try {
      const outcome = await confirmOnlinePayment(
        activeIntent.paymentId,
        activeIntent.providerReference,
      );
      if (outcome.bookingPaymentStatus === PaymentStatus.PAID) {
        setSuccessMsg('تم تأكيد الدفع الإلكتروني وتأكيد الحجز بنجاح');
      } else if (outcome.bookingPaymentStatus === PaymentStatus.FAILED) {
        setErrorMsg('لم تكتمل عملية الدفع عبر المحفظة، يمكنك إعادة المحاولة أو اختيار الدفع نقداً');
      } else {
        setSuccessMsg('تم إرسال التأكيد — جارٍ مراجعة حالة الدفع من مزود الخدمة');
      }
      await onPaymentUpdated();
    } catch (err) {
      setErrorMsg(resolveCustomerErrorMessage(err, 'تعذر تأكيد الدفع عبر المحفظة'));
    } finally {
      setConfirming(false);
    }
  }, [activeIntent, onPaymentUpdated]);

  if (isSettledPayment) {
    return (
      <section
        aria-labelledby="payment-settled-heading"
        className="rounded-card-lg border border-hairline bg-card p-5 shadow-card"
      >
        <div className="flex items-center gap-2.5 text-status-positive">
          <DirectionalIcon icon={CheckCircle2} size={20} />
          <h2 id="payment-settled-heading" className="text-lg font-semibold text-primary">
            حالة السداد مكتملة
          </h2>
        </div>
        <p className="mt-2 text-sm text-secondary">
          تم تسجيل سداد قيمة الحجز{' '}
          <Bdi mono>{formatEgpCurrency(booking.totalAmount, 'ar-EG')}</Bdi>.
        </p>
      </section>
    );
  }

  if (isTerminalBooking || booking.status === BookingStatus.AWAITING_APPROVAL) {
    return null;
  }

  const nextAction = activeIntent?.nextAction ?? null;

  return (
    <section
      aria-labelledby="payment-panel-heading"
      className="flex flex-col gap-4 rounded-card-lg border border-hairline bg-card p-5 shadow-card"
    >
      {highlightPrompt && booking.status === BookingStatus.PENDING ? (
        <div
          role="status"
          className="rounded-control border border-hairline px-3.5 py-2.5 text-sm font-medium"
          style={{
            backgroundColor: 'var(--accent-primary-subtle)',
            color: 'var(--accent-primary)',
          }}
        >
          حجزك محجوز مؤقتاً بانتظار إتمام السداد خلال المهلة المحددة
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="payment-panel-heading" className="text-lg font-semibold text-primary">
            إتمام السداد
          </h2>
          <p className="mt-0.5 text-sm text-secondary">
            المبلغ المستحق:{' '}
            <Bdi mono className="font-semibold text-primary">
              {formatEgpCurrency(booking.totalAmount, 'ar-EG')}
            </Bdi>
          </p>
        </div>
        {paymentStatusInfo?.latestPayment ? (
          <Bdi mono ltr className="text-[13px] text-muted">
            {paymentStatusInfo.latestPayment.merchantOrderId}
          </Bdi>
        ) : null}
      </div>

      {booking.status === BookingStatus.CONFIRMED && booking.paymentMethod === PaymentMethod.CASH ? (
        <div className="rounded-card border border-hairline bg-raised p-4 text-sm text-primary">
          حجزك مؤكد بنظام الدفع نقداً عند الصعود. يرجى سداد{' '}
          <Bdi mono className="font-semibold">
            {formatEgpCurrency(booking.totalAmount, 'ar-EG')}
          </Bdi>{' '}
          للسائق عند بدء الرحلة.
        </div>
      ) : (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-primary">اختر قناة السداد</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary">
                <input
                  type="radio"
                  name="detail-payment-channel"
                  value={PaymentMethod.CASH}
                  checked={channel === PaymentMethod.CASH}
                  onChange={() => setChannel(PaymentMethod.CASH)}
                />
                <span>الدفع نقداً للسائق</span>
              </label>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary">
                <input
                  type="radio"
                  name="detail-payment-channel"
                  value={PaymentMethod.ONLINE}
                  checked={channel === PaymentMethod.ONLINE}
                  onChange={() => setChannel(PaymentMethod.ONLINE)}
                />
                <span>الدفع الإلكتروني</span>
              </label>
            </div>
          </fieldset>

          {channel === PaymentMethod.ONLINE ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="wallet-phone-input" className="text-sm font-medium text-primary">
                رقم المحفظة الإلكترونية (اختياري للدفع عبر المحافظ)
              </label>
              <input
                id="wallet-phone-input"
                type="tel"
                dir="ltr"
                inputMode="tel"
                value={walletPhone}
                onChange={(e) => {
                  setWalletPhone(e.target.value);
                  if (walletError) setWalletError(null);
                }}
                aria-invalid={walletError ? 'true' : 'false'}
                className="sf-input px-3 font-mono text-base tabular-nums"
              />
              {walletError ? (
                <span className="text-[13px] font-medium" style={{ color: 'var(--status-danger)' }}>
                  {walletError}
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={channel === PaymentMethod.ONLINE ? 'primary' : 'signal'}
              size="lg"
              disabled={initiating}
              onClick={() => {
                void triggerInitiatePayment(channel);
              }}
            >
              <DirectionalIcon
                icon={channel === PaymentMethod.ONLINE ? CreditCard : Wallet}
                size={18}
              />
              <span>
                {initiating
                  ? 'جارٍ المعالجة'
                  : channel === PaymentMethod.ONLINE
                    ? 'بدء الدفع الإلكتروني'
                    : 'تأكيد الدفع نقداً'}
              </span>
            </Button>
            {booking.status === BookingStatus.PENDING &&
            paymentStatusInfo?.latestPayment?.status === PaymentStatus.PENDING &&
            !nextAction ? (
              <Link
                href={`/bookings/${booking.id}/payment-return`}
                className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-raised px-4 text-sm font-medium text-primary hover:bg-card"
              >
                التحقق من حالة الدفع المسجل
              </Link>
            ) : null}
          </div>
        </>
      )}

      {providerUnconfigured ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-card border border-hairline p-4"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            color: 'var(--status-warning)',
          }}
        >
          <p className="text-sm font-medium">
            {errorMsg ?? 'الدفع الإلكتروني غير مفعّل حالياً، يمكنك التحويل إلى الدفع نقداً عند الصعود أو إعادة المحاولة.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="signal"
              size="sm"
              disabled={initiating}
              onClick={() => {
                setChannel(PaymentMethod.CASH);
                void triggerInitiatePayment(PaymentMethod.CASH);
              }}
            >
              التحويل إلى الدفع نقداً
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={initiating}
              onClick={() => {
                void triggerInitiatePayment(PaymentMethod.ONLINE);
              }}
            >
              إعادة المحاولة
            </Button>
          </div>
        </div>
      ) : errorMsg ? (
        <div
          role="alert"
          className="rounded-control border border-hairline px-3.5 py-2.5 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-danger-bg)',
            color: 'var(--status-danger)',
          }}
        >
          {errorMsg}
        </div>
      ) : null}

      {successMsg ? (
        <div
          role="status"
          className="rounded-control border border-hairline px-3.5 py-2.5 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-positive-bg)',
            color: 'var(--status-positive)',
          }}
        >
          {successMsg}
        </div>
      ) : null}

      {/* Dynamic PaymentNextAction rendering */}
      {nextAction ? (
        <div className="flex flex-col gap-3 rounded-card border border-hairline bg-canvas p-4">
          {nextAction.type === 'CASH_COLLECTION_PENDING' ? (
            <div className="text-sm text-primary">
              تم تسجيل طلب التحصيل النقدي بمبلغ{' '}
              <Bdi mono className="font-semibold">
                {formatEgpCurrency(nextAction.expectedAmount, 'ar-EG')}
              </Bdi>{' '}
              يُحصّل بواسطة السائق عند الصعود.
            </div>
          ) : null}

          {nextAction.type === 'HOSTED_LINK' ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-secondary">
                أكمل الدفع عبر بوابة السداد الآمنة ثم عد للتحقق من تأكيد الخادم.
              </p>
              <div className="flex flex-wrap gap-2">
                {isSafeHttpUrl(nextAction.paymentUrl) ? (
                  <a
                    href={nextAction.paymentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg hover:bg-accent-primary-hover"
                  >
                    <span>فتح رابط الدفع الإلكتروني</span>
                    <DirectionalIcon icon={ExternalLink} size={16} />
                  </a>
                ) : (
                  <UnsafePaymentUrlAlert />
                )}
                <Link
                  href={`/bookings/${booking.id}/payment-return`}
                  className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-card px-4 text-sm font-medium text-primary hover:bg-raised"
                >
                  التحقق من حالة الدفع
                </Link>
              </div>
            </div>
          ) : null}

          {nextAction.type === 'REDIRECT' ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-secondary">انتقل إلى صفحة الدفع لإتمام العملية</p>
              {isSafeHttpUrl(nextAction.redirectUrl) ? (
                nextAction.httpMethod === 'POST' ? (
                  <form action={nextAction.redirectUrl} method="POST">
                    {Object.entries(nextAction.formFields ?? {}).map(([fieldKey, fieldValue]) => (
                      <input key={fieldKey} type="hidden" name={fieldKey} value={fieldValue} />
                    ))}
                    <Button type="submit" variant="primary" size="md">
                      <span>المتابعة إلى بوابة الدفع</span>
                    </Button>
                  </form>
                ) : (
                  <a
                    href={nextAction.redirectUrl}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg"
                  >
                    <span>المتابعة إلى بوابة الدفع</span>
                    <DirectionalIcon icon={ExternalLink} size={16} />
                  </a>
                )
              ) : (
                <UnsafePaymentUrlAlert />
              )}
            </div>
          ) : null}

          {nextAction.type === 'DIRECT_WALLET_CONFIRM' ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-primary">
                  المحفظة: <Bdi ltr mono>{nextAction.walletMsisdnMasked}</Bdi>
                </span>
                <span className="rounded-tag bg-raised px-2 py-0.5 text-[13px] text-secondary">
                  <Bdi ltr>{nextAction.walletNetwork}</Bdi>
                </span>
              </div>
              <p className="text-sm text-secondary">{nextAction.instructionsAr}</p>
              {nextAction.requiresExplicitConfirm ? (
                <Button
                  variant="primary"
                  size="lg"
                  disabled={confirming}
                  onClick={() => {
                    void handleConfirmDirectWallet();
                  }}
                >
                  {confirming ? 'جارٍ التأكيد' : 'تأكيد الدفع عبر المحفظة'}
                </Button>
              ) : (
                <Link
                  href={`/bookings/${booking.id}/payment-return`}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-control border border-hairline bg-card px-4 text-sm font-medium text-primary hover:bg-raised"
                >
                  التحقق من حالة الدفع
                </Link>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
