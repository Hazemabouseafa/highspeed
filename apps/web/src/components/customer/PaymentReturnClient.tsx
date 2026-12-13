'use client';

import { formatEgpCurrency, PaymentStatus } from '@smart-fleet/shared';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  Bdi,
  Button,
  DirectionalIcon,
  ErrorState,
  StatusBadge,
  SuccessState,
} from '@/components/primitives';
import { PortalHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth-context';
import {
  getBookingPaymentStatus,
  resolveCustomerErrorMessage,
  type BookingPaymentStatusDto,
} from '@/lib/customer-api';

export function PaymentReturnClient() {
  const params = useParams<{ id?: string }>();
  const bookingId = typeof params?.id === 'string' ? params.id : '';
  const { isAuthenticated, isLoading: authLoading } = useAuth();

  const [statusData, setStatusData] = useState<BookingPaymentStatusDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifyNonce, setVerifyNonce] = useState(0);
  const [pollCount, setPollCount] = useState(0);

  // Authoritative server check ONLY — query params (?status=paid) are NEVER trusted
  useEffect(() => {
    if (authLoading || !isAuthenticated || !bookingId) {
      return;
    }

    let active = true;
    const controller = new AbortController();

    async function verifyFromServer() {
      setLoading(true);
      setError(null);
      try {
        const res = await getBookingPaymentStatus(bookingId, true, controller.signal);
        if (active) {
          setStatusData(res);
        }
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError(resolveCustomerErrorMessage(err, 'تعذر التحقق من حالة الدفع من الخادم'));
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void verifyFromServer();
    return () => {
      active = false;
      controller.abort();
    };
  }, [authLoading, bookingId, isAuthenticated, verifyNonce]);

  useEffect(() => {
    if (
      authLoading ||
      !isAuthenticated ||
      !bookingId ||
      statusData?.paymentStatus !== PaymentStatus.PENDING ||
      pollCount >= 15
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      setPollCount((c) => c + 1);
      setVerifyNonce((n) => n + 1);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [authLoading, bookingId, isAuthenticated, pollCount, statusData?.paymentStatus]);

  return (
    <div className="min-h-screen bg-canvas text-primary">
      <PortalHeader
        subtitle="التحقق من السداد"
        rightSlot={
          <Link
            href={`/bookings/${bookingId}`}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control px-3 text-sm font-medium text-[#CBD5E1] hover:bg-white/10 hover:text-white"
          >
            <DirectionalIcon icon={ArrowLeft} directional size={16} />
            <span>تفاصيل الحجز</span>
          </Link>
        }
      />

      <main id="main-content" className="mx-auto max-w-xl px-4 py-8 sm:px-6">
        {!authLoading && !isAuthenticated ? (
          <section className="rounded-card-lg border border-hairline bg-card p-6 shadow-card">
            <h1 className="text-xl font-semibold text-primary">
              تسجيل الدخول للتحقق من حالة الدفع
            </h1>
            <p className="mt-2 text-sm text-secondary">
              سجّل الدخول لقراءة حالة السداد الرسمية من الخادم.
            </p>
            <Link
              href={`/login?redirect=/bookings/${bookingId}/payment-return`}
              className="mt-4 inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg"
            >
              تسجيل الدخول
            </Link>
          </section>
        ) : (
          <section
            aria-labelledby="payment-return-heading"
            className="flex flex-col gap-4 rounded-card-lg border border-hairline bg-card p-6 shadow-card"
          >
            <h1 id="payment-return-heading" className="text-xl font-semibold text-primary">
              نتيجة التحقق الرسمي من الدفع
            </h1>

            {loading && !statusData ? (
              <div className="flex items-center gap-3 py-4">
                <progress aria-label="جارٍ التحقق من حالة الدفع" className="sf-spinner" />
                <span className="text-sm text-secondary">
                  جارٍ مراجعة حالة الدفع مباشرة من الخادم...
                </span>
              </div>
            ) : error ? (
              <ErrorState
                title="تعذر استعلام حالة الدفع"
                description={error}
                retryLabel="إعادة التحقق"
                onRetry={() => {
                  setVerifyNonce((n) => n + 1);
                }}
              />
            ) : statusData ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge domain="booking" status={statusData.bookingStatus} />
                  <StatusBadge domain="payment" status={statusData.paymentStatus} />
                  <Bdi mono ltr className="text-sm font-medium text-secondary">
                    {statusData.bookingCode}
                  </Bdi>
                </div>

                {statusData.paymentStatus === PaymentStatus.PAID ? (
                  <SuccessState
                    title="تم تأكيد الدفع بنجاح"
                    description={`تم استلام مبلغ ${formatEgpCurrency(statusData.totalAmount, 'ar-EG')} وتأكيد حجزك رسمياً.`}
                  />
                ) : statusData.paymentStatus === PaymentStatus.FAILED ? (
                  <ErrorState
                    title="لم تكتمل عملية الدفع"
                    description="يمكنك العودة إلى صفحة الحجز لإعادة المحاولة أو اختيار الدفع نقداً عند الصعود."
                  />
                ) : (
                  <div
                    role="status"
                    className="rounded-card border border-hairline p-4 text-sm font-medium"
                    style={{
                      backgroundColor: 'var(--status-warning-bg)',
                      color: 'var(--status-warning)',
                    }}
                  >
                    حالة الدفع ما زالت قيد المعالجة لدى مزود الخدمة. لا يُعتمد التأكيد إلا بعد رد
                    الخادم الرسمي.
                  </div>
                )}

                <div className="flex flex-wrap gap-3 pt-2">
                  <Button
                    variant="outline"
                    size="md"
                    disabled={loading}
                    onClick={() => {
                      setPollCount(0);
                      setVerifyNonce((n) => n + 1);
                    }}
                  >
                    <DirectionalIcon icon={RefreshCw} size={16} />
                    <span>{loading ? 'جارٍ التحديث' : 'تحديث حالة الدفع'}</span>
                  </Button>
                  <Link
                    href={`/bookings/${bookingId}`}
                    className="inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg hover:bg-accent-primary-hover"
                  >
                    العودة إلى الحجز والتتبع
                  </Link>
                </div>
              </>
            ) : null}
          </section>
        )}
      </main>
    </div>
  );
}
