'use client';

import { BookingType, formatCairoDateTime, formatEgpCurrency, PaymentMethod } from '@smart-fleet/shared';
import { Clock, MapPin, Navigation } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bdi,
  Button,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  SkeletonBlock,
  StatusBadge,
} from '@/components/primitives';
import { ApiRequestError } from '@/lib/api-client';
import { formatRemainingSeconds } from '@/lib/customer-api';
import {
  acceptDriverTripRequest,
  formatArabicSeatCount,
  INELIGIBILITY_REASON_LABELS,
  isAbortError,
  listDriverOpenTripRequests,
  rejectDriverTripRequest,
  resolveDriverErrorMessage,
  type DriverOpenTripRequestItemDto,
} from '@/lib/driver-api';
import { DriverShellBoundary, useDriverPortal } from './DriverShell';

function DriverRequestsContent() {
  const {
    setOpenRequestsCount,
    subscribeRealtime,
    reportDriverApiError,
    accountSuspendedMessage,
  } = useDriverPortal();

  const [eligible, setEligible] = useState(true);
  const [ineligibilityReason, setIneligibilityReason] = useState<string | null>(null);
  const [items, setItems] = useState<DriverOpenTripRequestItemDto[]>([]);
  const [declinedIds, setDeclinedIds] = useState<Record<string, true>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'warning' | 'danger';
    message: string;
    showTripLink?: boolean;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadOpenRequests() {
      setLoading(true);
      setError(null);
      try {
        const res = await listDriverOpenTripRequests({ page: 1, limit: 50 }, controller.signal);
        if (!active) return;
        setEligible(res.eligible);
        setIneligibilityReason(res.ineligibilityReason);
        setItems(res.items);
      } catch (err) {
        if (!active || isAbortError(err)) return;
        if (!reportDriverApiError(err)) {
          setError(resolveDriverErrorMessage(err, 'تعذر تحميل طلبات الرحلات المرنة'));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadOpenRequests();
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadNonce, reportDriverApiError]);

  useEffect(() => {
    return subscribeRealtime({
      onTripRequestUpdated: () => {
        setReloadNonce((n) => n + 1);
      },
    });
  }, [subscribeRealtime]);

  const visibleItems = useMemo(
    () => items.filter((item) => !declinedIds[item.id]),
    [declinedIds, items],
  );

  useEffect(() => {
    setOpenRequestsCount(eligible ? visibleItems.length : 0);
  }, [eligible, setOpenRequestsCount, visibleItems.length]);

  useEffect(() => {
    if (visibleItems.length === 0) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [visibleItems.length]);

  const handleAccept = useCallback(
    async (requestId: string) => {
      setPendingActionId(requestId);
      setFeedback(null);
      try {
        await acceptDriverTripRequest(requestId);
        setItems((prev) => prev.filter((item) => item.id !== requestId));
        setFeedback({
          tone: 'success',
          message: 'تم قبول الطلب وتعيين الرحلة لك بنجاح',
          showTripLink: true,
        });
      } catch (err) {
        if (reportDriverApiError(err)) {
          return;
        }
        const isUnavailable =
          err instanceof ApiRequestError &&
          (err.errorCode === 'TRIP_REQUEST_ALREADY_CLAIMED' ||
            err.errorCode === 'TRIP_REQUEST_EXPIRED');
        const message = resolveDriverErrorMessage(err, 'تعذر قبول الطلب');
        setFeedback({
          tone: isUnavailable ? 'warning' : 'danger',
          message,
        });
        if (isUnavailable) {
          setItems((prev) => prev.filter((item) => item.id !== requestId));
          setReloadNonce((n) => n + 1);
        }
      } finally {
        setPendingActionId(null);
      }
    },
    [reportDriverApiError],
  );

  const handleReject = useCallback(
    async (requestId: string) => {
      setPendingActionId(requestId);
      setFeedback(null);
      try {
        await rejectDriverTripRequest(requestId);
        setDeclinedIds((prev) => ({ ...prev, [requestId]: true }));
        setFeedback({
          tone: 'success',
          message: 'تم تخطي الطلب وإخفاؤه من قائمتك',
        });
      } catch (err) {
        if (!reportDriverApiError(err)) {
          setFeedback({
            tone: 'danger',
            message: resolveDriverErrorMessage(err, 'تعذر تخطي الطلب'),
          });
        }
      } finally {
        setPendingActionId(null);
      }
    },
    [reportDriverApiError],
  );

  const ineligibilityMessage = ineligibilityReason
    ? INELIGIBILITY_REASON_LABELS[ineligibilityReason] ??
      'لا تتوفر أهلية استقبال الطلبات المرنة في الوقت الحالي.'
    : null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold leading-[1.3] text-primary">
          طلبات الرحلات المرنة
        </h1>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setReloadNonce((n) => n + 1)}
          disabled={loading}
        >
          تحديث القائمة
        </Button>
      </div>

      {feedback ? (
        <div
          role={feedback.tone === 'danger' ? 'alert' : 'status'}
          aria-live={feedback.tone === 'danger' ? 'assertive' : 'polite'}
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-hairline px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor:
              feedback.tone === 'success'
                ? 'var(--status-positive-bg)'
                : feedback.tone === 'warning'
                  ? 'var(--status-warning-bg)'
                  : 'var(--status-danger-bg)',
            color:
              feedback.tone === 'success'
                ? 'var(--status-positive)'
                : feedback.tone === 'warning'
                  ? 'var(--status-warning)'
                  : 'var(--status-danger)',
          }}
        >
          <span>{feedback.message}</span>
          {feedback.showTripLink ? (
            <Link
              href="/driver"
              className="inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-3.5 text-sm font-medium text-accent-primary-fg"
            >
              عرض الرحلة الحالية
            </Link>
          ) : null}
        </div>
      ) : null}

      {error && !accountSuspendedMessage ? (
        <ErrorState
          title="تعذر تحميل الطلبات المفتوحة"
          description={error}
          onRetry={() => setReloadNonce((n) => n + 1)}
        />
      ) : null}

      {loading ? (
        <div className="flex flex-col gap-3">
          <SkeletonBlock variant="card" label="جارٍ تحميل الطلبات المفتوحة" />
          <SkeletonBlock variant="card" label="جارٍ تحميل الطلبات" />
        </div>
      ) : !eligible ? (
        <section
          role="status"
          className="rounded-card-lg border border-hairline bg-card p-5 shadow-card"
        >
          <h2 className="text-base font-semibold text-primary">
            استقبال الطلبات المرنة غير متاح حالياً
          </h2>
          <p className="mt-1.5 text-sm leading-[1.65] text-secondary">{ineligibilityMessage}</p>
        </section>
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title="لا توجد طلبات رحلات مرنة مفتوحة حالياً"
          description="تصل الطلبات الجديدة هنا تلقائياً فور إرسالها من العملاء القريبين."
          actionLabel="تحديث الطلبات"
          onAction={() => setReloadNonce((n) => n + 1)}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {visibleItems.map((req) => {
            const isBusy = pendingActionId === req.id;
            return (
              <article
                key={req.id}
                className="flex flex-col gap-3 rounded-card-lg border border-hairline bg-card p-4 shadow-card"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge domain="tripRequest" status={req.status} />
                    <span className="rounded-tag bg-raised px-2.5 py-0.5 text-[13px] font-medium text-secondary">
                      {req.bookingType === BookingType.FULL_VEHICLE
                        ? 'مركبة كاملة'
                        : formatArabicSeatCount(req.seatCount)}
                    </span>
                    <span className="rounded-tag bg-raised px-2.5 py-0.5 text-[13px] text-secondary">
                      {req.preferredPaymentMethod === PaymentMethod.CASH
                        ? 'دفع نقدي'
                        : 'دفع إلكتروني'}
                    </span>
                  </div>

                  <div className="text-end">
                    <div className="text-lg font-semibold text-primary tabular-nums">
                      <Bdi mono>{formatEgpCurrency(req.quotedPrice, 'ar-EG')}</Bdi>
                    </div>
                    <div className="text-[12px] text-status-warning tabular-nums">
                      ينتهي خلال:{' '}
                      <Bdi mono ltr>
                        {formatRemainingSeconds(req.expiresAt, nowMs)}
                      </Bdi>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 text-sm">
                  <div className="flex items-start gap-2">
                    <DirectionalIcon
                      icon={MapPin}
                      size={16}
                      className="mt-0.5 shrink-0 text-accent-signal"
                    />
                    <span className="font-medium text-primary">
                      من: <Bdi>{req.pickupAddress}</Bdi>
                    </span>
                  </div>
                  <div className="flex items-start gap-2">
                    <DirectionalIcon
                      icon={Navigation}
                      size={16}
                      className="mt-0.5 shrink-0 text-accent-primary"
                    />
                    <span className="font-medium text-primary">
                      إلى: <Bdi>{req.destinationAddress}</Bdi>
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-secondary">
                  <span className="inline-flex items-center gap-1.5">
                    <DirectionalIcon icon={Clock} size={14} />
                    <span>موعد الانطلاق:</span>
                    <Bdi mono ltr>
                      {formatCairoDateTime(req.requestedPickupAt, 'ar-EG')}
                    </Bdi>
                  </span>

                  <div className="flex flex-wrap items-center gap-3">
                    {req.customerName ? (
                      <span>
                        العميل: <Bdi>{req.customerName}</Bdi>
                      </span>
                    ) : null}
                    {req.distanceToPickupKm ? (
                      <span className="tabular-nums">
                        يبعد <Bdi mono ltr>{req.distanceToPickupKm}</Bdi> كم
                      </span>
                    ) : null}
                  </div>
                </div>

                {req.notes ? (
                  <p className="rounded-control bg-raised px-3 py-2 text-[13px] text-secondary">
                    ملاحظات: <Bdi>{req.notes}</Bdi>
                  </p>
                ) : null}

                <div className="grid grid-cols-1 gap-2 border-t border-hairline pt-3 sm:grid-cols-2">
                  <Button
                    variant="primary"
                    size="lg"
                    fullWidth
                    disabled={pendingActionId !== null}
                    onClick={() => {
                      void handleAccept(req.id);
                    }}
                  >
                    {isBusy ? 'جارٍ التنفيذ' : 'قبول الطلب'}
                  </Button>
                  <Button
                    variant="outline"
                    size="lg"
                    fullWidth
                    disabled={pendingActionId !== null}
                    onClick={() => {
                      void handleReject(req.id);
                    }}
                  >
                    تخطي
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}

export function DriverRequestsClient() {
  return (
    <DriverShellBoundary>
      <DriverRequestsContent />
    </DriverShellBoundary>
  );
}
