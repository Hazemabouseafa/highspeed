'use client';

import {
  BookingStatus,
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  TripRequestStatus,
} from '@smart-fleet/shared';
import { ArrowRight, Calendar, Clock } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
import { ConfirmDialog, PortalHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import {
  cancelMyTripRequest,
  listMyBookings,
  listMyTripRequests,
  resolveCustomerErrorMessage,
  type BookingUpdatedRealtimePayload,
  type CustomerBookingSummaryDto,
  type CustomerTripRequestDto,
  type TripRequestUpdatedRealtimePayload,
} from '@/lib/customer-api';
import { useRealtimeConnection } from '@/lib/realtime-client';

type HistoryFilterTab = 'ALL' | 'UPCOMING' | 'PAST' | 'CANCELLED' | 'REQUESTS';

const UPCOMING_STATUSES = new Set<BookingStatus>([
  BookingStatus.PENDING,
  BookingStatus.AWAITING_APPROVAL,
  BookingStatus.CONFIRMED,
  BookingStatus.IN_PROGRESS,
]);

const CANCELLED_STATUSES = new Set<BookingStatus>([
  BookingStatus.CANCELLED,
  BookingStatus.EXPIRED,
  BookingStatus.REJECTED,
]);

function formatArabicSeatCount(count: number): string {
  if (count === 1) return 'مقعد واحد';
  if (count === 2) return 'مقعدان';
  if (count >= 3 && count <= 10) return `${count} مقاعد`;
  return `${count} مقعداً`;
}

export function CustomerBookingsListClient() {
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading, accessToken } = useAuth();

  const [activeTab, setActiveTab] = useState<HistoryFilterTab>('ALL');
  const [bookings, setBookings] = useState<CustomerBookingSummaryDto[]>([]);
  const [tripRequests, setTripRequests] = useState<CustomerTripRequestDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [cancellingRequest, setCancellingRequest] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const realtime = useRealtimeConnection({
    enabled: Boolean(isAuthenticated && accessToken),
    token: accessToken,
    handlers: {
      onBookingUpdated: (raw) => {
        const event = raw as BookingUpdatedRealtimePayload | null;
        if (!event) return;
        setBookings((prev) =>
          prev.map((item) =>
            item.id === event.bookingId
              ? {
                  ...item,
                  status: event.status,
                  paymentStatus: event.paymentStatus ?? item.paymentStatus,
                }
              : item,
          ),
        );
      },
      onTripRequestUpdated: (raw) => {
        const event = raw as TripRequestUpdatedRealtimePayload | null;
        if (!event) return;
        setTripRequests((prev) =>
          prev.map((item) =>
            item.id === event.tripRequestId
              ? {
                  ...item,
                  status: event.status,
                  tripId: event.tripId ?? item.tripId,
                  driverAssigned:
                    event.status === TripRequestStatus.ACCEPTED ? true : item.driverAssigned,
                }
              : item,
          ),
        );
        if (event.status === TripRequestStatus.ACCEPTED) {
          setReloadNonce((n) => n + 1);
        }
      },
    },
  });

  useEffect(() => {
    if (authLoading || !isAuthenticated) {
      return;
    }

    let active = true;
    const controller = new AbortController();

    async function loadHistory() {
      setLoading(true);
      setError(null);
      try {
        const [bookingsRes, requestsRes] = await Promise.all([
          listMyBookings({ limit: 50 }, controller.signal),
          listMyTripRequests({ limit: 50 }, controller.signal),
        ]);
        if (!active) return;
        setBookings(bookingsRes.items);
        setTripRequests(requestsRes.items);
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError(resolveCustomerErrorMessage(err, 'تعذر تحميل سجل الحجوزات والطلبات'));
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadHistory();
    return () => {
      active = false;
      controller.abort();
    };
  }, [authLoading, isAuthenticated, reloadNonce]);

  const filteredBookings = useMemo(() => {
    switch (activeTab) {
      case 'UPCOMING':
        return bookings.filter((b) => UPCOMING_STATUSES.has(b.status));
      case 'PAST':
        return bookings.filter((b) => b.status === BookingStatus.COMPLETED);
      case 'CANCELLED':
        return bookings.filter((b) => CANCELLED_STATUSES.has(b.status));
      case 'REQUESTS':
        return [];
      case 'ALL':
      default:
        return bookings;
    }
  }, [activeTab, bookings]);

  const handleConfirmCancelRequest = useCallback(async () => {
    if (!cancelTargetId) return;
    setCancellingRequest(true);
    try {
      const updated = await cancelMyTripRequest(cancelTargetId, 'إلغاء بواسطة العميل');
      setTripRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } catch (err) {
      setError(resolveCustomerErrorMessage(err, 'تعذر إلغاء طلب الرحلة'));
    } finally {
      setCancellingRequest(false);
      setCancelTargetId(null);
    }
  }, [cancelTargetId]);

  const TABS: ReadonlyArray<{ key: HistoryFilterTab; label: string }> = [
    { key: 'ALL', label: 'الكل' },
    { key: 'UPCOMING', label: 'القادمة' },
    { key: 'PAST', label: 'السابقة' },
    { key: 'CANCELLED', label: 'الملغاة' },
    { key: 'REQUESTS', label: 'الطلبات المرنة' },
  ];

  return (
    <div className="min-h-screen bg-canvas text-primary">
      <PortalHeader
        subtitle="سجل الحجوزات والطلبات"
        connectionState={isAuthenticated ? realtime.connectionState : undefined}
        onRetryConnection={realtime.reconnect}
        rightSlot={
          <Link
            href="/book"
            className="inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-3.5 text-sm font-medium text-accent-primary-fg hover:bg-accent-primary-hover"
          >
            حجز رحلة جديدة
          </Link>
        }
      />

      <main id="main-content" className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold leading-[1.3] text-primary">
            حجوزاتي وطلبات الرحلات
          </h1>
          <Link
            href="/trips"
            className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-card px-3.5 text-sm font-medium text-primary hover:bg-raised"
          >
            استعراض الخطوط الثابتة
          </Link>
        </div>

        {authLoading ? (
          <div className="mt-6 flex flex-col gap-3">
            <SkeletonBlock variant="card" />
            <SkeletonBlock variant="card" />
          </div>
        ) : !isAuthenticated ? (
          <section className="mt-6 rounded-card-lg border border-hairline bg-card p-6 shadow-card">
            <h2 className="text-lg font-semibold text-primary">تسجيل الدخول لعرض حجوزاتك</h2>
            <p className="mt-2 text-sm text-secondary">
              تحتاج إلى تسجيل الدخول بحساب العميل لعرض سجل الحجوزات، حالة المدفوعات، وتتبع
              المركبات المباشر.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link
                href="/login?redirect=/bookings"
                className="inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg hover:bg-accent-primary-hover"
              >
                تسجيل الدخول
              </Link>
              <Link
                href="/book"
                className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-raised px-4 text-sm font-medium text-primary hover:bg-card"
              >
                العودة للحجز
              </Link>
            </div>
          </section>
        ) : (
          <>
            <div
              role="tablist"
              aria-label="تصفية الحجوزات"
              className="mt-5 flex flex-wrap gap-2"
            >
              {TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={cn(
                    'inline-flex min-h-[44px] items-center rounded-control border px-3.5 text-sm font-medium transition-colors duration-fast ease-standard',
                    activeTab === tab.key
                      ? 'border-accent-primary bg-accent-primary text-accent-primary-fg'
                      : 'border-hairline bg-card text-secondary hover:bg-raised hover:text-primary',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {error ? (
              <div className="mt-5">
                <ErrorState
                  title="تعذر تحميل البيانات"
                  description={error}
                  onRetry={() => setReloadNonce((n) => n + 1)}
                />
              </div>
            ) : null}

            {loading ? (
              <div className="mt-5 flex flex-col gap-3">
                <SkeletonBlock variant="card" />
                <SkeletonBlock variant="card" />
              </div>
            ) : (
              <div className="mt-5 flex flex-col gap-6">
                {activeTab !== 'REQUESTS' ? (
                  <section aria-labelledby="bookings-list-heading" className="flex flex-col gap-3">
                    <h2 id="bookings-list-heading" className="text-lg font-semibold text-primary">
                      الحجوزات
                    </h2>

                    {filteredBookings.length === 0 ? (
                      <EmptyState
                        title="لا توجد حجوزات في هذا التصنيف"
                        description="يمكنك البحث عن رحلة ثابتة أو إرسال طلب رحلة مرنة جديدة."
                        actionLabel="حجز رحلة الآن"
                        onAction={() => {
                          router.push('/book');
                        }}
                      />
                    ) : (
                      <div className="flex flex-col gap-3">
                        {filteredBookings.map((booking) => (
                          <article
                            key={booking.id}
                            className="flex flex-col gap-3 rounded-card border border-hairline bg-card p-4 shadow-card"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Bdi mono ltr className="text-sm font-semibold text-primary">
                                    {booking.bookingCode}
                                  </Bdi>
                                  <span className="rounded-tag bg-raised px-2 py-0.5 text-[13px] text-secondary">
                                    {booking.bookingType === BookingType.FULL_VEHICLE
                                      ? 'حجز مركبة كاملة'
                                      : `حجز مقعد (${booking.seatCount})`}
                                  </span>
                                </div>
                                <h3 className="mt-1.5 text-base font-semibold text-primary">
                                  <Bdi>{booking.pickupAddress ?? booking.trip?.originNameAr ?? 'نقطة الانطلاق'}</Bdi>{' '}
                                  ←{' '}
                                  <Bdi>{booking.dropoffAddress ?? booking.trip?.destinationNameAr ?? 'الوجهة'}</Bdi>
                                </h3>
                              </div>

                              <div className="text-end">
                                <div className="text-base font-semibold text-primary tabular-nums">
                                  <Bdi mono>{formatEgpCurrency(booking.totalAmount, 'ar-EG')}</Bdi>
                                </div>
                                {booking.trip?.scheduledDepartureAt ? (
                                  <div className="mt-0.5 inline-flex items-center gap-1 text-[13px] text-muted">
                                    <DirectionalIcon icon={Calendar} size={14} />
                                    <Bdi mono ltr>
                                      {formatCairoDateTime(
                                        booking.trip.scheduledDepartureAt,
                                        'ar-EG',
                                      )}
                                    </Bdi>
                                  </div>
                                ) : null}
                              </div>
                            </div>

                            {/* Decoupled Status Pills: BookingStatus, PaymentStatus, TripStatus */}
                            <div className="flex flex-wrap items-center gap-3 border-t border-hairline pt-3">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="text-[13px] text-muted">الحجز:</span>
                                <StatusBadge domain="booking" status={booking.status} />
                              </span>
                              <span className="inline-flex items-center gap-1.5">
                                <span className="text-[13px] text-muted">الدفع:</span>
                                <StatusBadge domain="payment" status={booking.paymentStatus} />
                              </span>
                              {booking.trip ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="text-[13px] text-muted">الرحلة:</span>
                                  <StatusBadge domain="trip" status={booking.trip.status} />
                                </span>
                              ) : null}
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-2">
                              <Link
                                href={`/bookings/${booking.id}`}
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg hover:bg-accent-primary-hover"
                              >
                                <span>
                                  {booking.status === BookingStatus.PENDING
                                    ? 'إتمام الدفع والمتابعة'
                                    : 'التفاصيل والتتبع'}
                                </span>
                                <DirectionalIcon icon={ArrowRight} directional size={16} />
                              </Link>
                            </div>
                          </article>
                        ))}
                      </div>
                    )}
                  </section>
                ) : null}

                {activeTab === 'ALL' || activeTab === 'REQUESTS' ? (
                  <section aria-labelledby="requests-list-heading" className="flex flex-col gap-3">
                    <h2 id="requests-list-heading" className="text-lg font-semibold text-primary">
                      طلبات الرحلات المرنة
                    </h2>

                    {tripRequests.length === 0 ? (
                      <EmptyState
                        title="لا توجد طلبات رحلات مرنة"
                        description="عند إرسال طلب رحلة مرنة ستتمكن من متابعة حالة القبول هنا."
                      />
                    ) : (
                      <div className="flex flex-col gap-3">
                        {tripRequests.map((req) => (
                          <article
                            key={req.id}
                            className="flex flex-col gap-3 rounded-card border border-hairline bg-card p-4 shadow-card"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <StatusBadge domain="tripRequest" status={req.status} />
                                  <span className="rounded-tag bg-raised px-2 py-0.5 text-[13px] text-secondary">
                                    {req.bookingType === BookingType.FULL_VEHICLE
                                      ? 'مركبة كاملة'
                                      : formatArabicSeatCount(req.seatCount)}
                                  </span>
                                </div>
                                <h3 className="mt-1.5 text-base font-semibold text-primary">
                                  <Bdi>{req.pickupAddress}</Bdi> ←{' '}
                                  <Bdi>{req.destinationAddress}</Bdi>
                                </h3>
                              </div>

                              <div className="text-end">
                                <div className="text-base font-semibold text-primary tabular-nums">
                                  <Bdi mono>{formatEgpCurrency(req.quotedPrice, 'ar-EG')}</Bdi>
                                </div>
                                <div className="mt-0.5 inline-flex items-center gap-1 text-[13px] text-muted">
                                  <DirectionalIcon icon={Clock} size={14} />
                                  <Bdi mono ltr>
                                    {formatCairoDateTime(req.requestedPickupAt, 'ar-EG')}
                                  </Bdi>
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
                              <span className="text-[13px] text-secondary">
                                {req.driverAssigned
                                  ? 'تم تعيين سائق للطلب'
                                  : 'بانتظار استجابة السائقين'}
                              </span>

                              <div className="flex flex-wrap items-center gap-2">
                                {req.booking ? (
                                  <Link
                                    href={`/bookings/${req.booking.id}`}
                                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg"
                                  >
                                    <span>عرض الحجز</span>
                                    <DirectionalIcon icon={ArrowRight} directional size={16} />
                                  </Link>
                                ) : null}
                                {req.status === TripRequestStatus.OPEN ? (
                                  <Button
                                    variant="danger"
                                    size="sm"
                                    onClick={() => setCancelTargetId(req.id)}
                                  >
                                    إلغاء الطلب
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                          </article>
                        ))}
                      </div>
                    )}
                  </section>
                ) : null}
              </div>
            )}
          </>
        )}
      </main>

      <ConfirmDialog
        open={Boolean(cancelTargetId)}
        title="إلغاء طلب الرحلة المرنة"
        description="هل تريد تأكيد إلغاء هذا الطلب؟ لن يتمكن السائقون من قبوله بعد الإلغاء."
        confirmLabel="تأكيد الإلغاء"
        cancelLabel="تراجع"
        variant="danger"
        loading={cancellingRequest}
        onConfirm={handleConfirmCancelRequest}
        onCancel={() => setCancelTargetId(null)}
      />
    </div>
  );
}
