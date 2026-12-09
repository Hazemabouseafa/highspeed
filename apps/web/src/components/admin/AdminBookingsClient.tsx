'use client';

import {
  BOOKING_STATUS_META,
  BookingStatus,
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  PAYMENT_STATUS_META,
  PaymentStatus,
} from '@smart-fleet/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  Bdi,
  Button,
  EmptyState,
  ErrorState,
  ResponsiveDataView,
  SkeletonBlock,
  StatusBadge,
} from '@/components/primitives';
import {
  cancelAdminBooking,
  getAdminBookingById,
  isAdminAbortError,
  listAdminBookings,
  resolveAdminErrorMessage,
  type AdminBookingDto,
} from '@/lib/admin-api';
import { AdminShellBoundary, useAdminPortal } from './AdminShell';
import {
  AdminFeedbackBanner,
  AdminFilterBar,
  AdminFormDialog,
  AdminPagination,
} from './AdminUI';

const CANCELLABLE_BOOKING_STATUSES = new Set<BookingStatus>([
  BookingStatus.PENDING,
  BookingStatus.AWAITING_APPROVAL,
  BookingStatus.CONFIRMED,
  BookingStatus.IN_PROGRESS,
]);

function AdminBookingsContent() {
  const { subscribeRealtime } = useAdminPortal();
  const [bookings, setBookings] = useState<AdminBookingDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  const [detailBooking, setDetailBooking] = useState<AdminBookingDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<AdminBookingDto | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [waivePenalty, setWaivePenalty] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await listAdminBookings(
          {
            ...(search.trim() ? { search: search.trim() } : {}),
            ...(statusFilter ? { status: statusFilter as BookingStatus } : {}),
            ...(paymentFilter ? { paymentStatus: paymentFilter as PaymentStatus } : {}),
            ...(typeFilter ? { bookingType: typeFilter as BookingType } : {}),
            page,
            limit: 20,
          },
          controller.signal,
        );
        if (!active) return;
        setBookings(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل قائمة الحجوزات'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [page, paymentFilter, reloadNonce, search, statusFilter, typeFilter]);

  useEffect(() => {
    return subscribeRealtime({
      onBookingUpdated: () => reload(),
    });
  }, [reload, subscribeRealtime]);

  const openDetails = async (booking: AdminBookingDto) => {
    setDetailBooking(booking);
    setDetailLoading(true);
    try {
      const full = await getAdminBookingById(booking.id);
      setDetailBooking(full);
    } catch {
      // Keep summary data visible if detail fetch fails
    } finally {
      setDetailLoading(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    const cleanReason = cancelReason.trim();
    if (!cleanReason) {
      setCancelError('يرجى كتابة سبب الإلغاء');
      return;
    }

    setCancelBusy(true);
    setCancelError(null);
    setFeedback(null);
    try {
      await cancelAdminBooking(cancelTarget.id, {
        reason: cleanReason,
        waivePenalty,
      });
      setCancelTarget(null);
      setFeedback({ type: 'success', message: 'تم إلغاء الحجز وتحديث المقاعد بنجاح' });
      reload();
    } catch (err) {
      setCancelError(resolveAdminErrorMessage(err, 'تعذر إلغاء الحجز'));
    } finally {
      setCancelBusy(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      <AdminFilterBar
        onSubmit={() => {
          setPage(1);
          reload();
        }}
        onReset={() => {
          setSearch('');
          setStatusFilter('');
          setPaymentFilter('');
          setTypeFilter('');
          setPage(1);
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="bookings-search" className="text-sm font-medium text-primary">
            بحث بكود الحجز أو العميل
          </label>
          <input
            id="bookings-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="كود الحجز أو الهاتف"
            className="sf-input px-3 text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="bookings-status" className="text-sm font-medium text-primary">
            حالة الحجز
          </label>
          <select
            id="bookings-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            {Object.values(BookingStatus).map((st) => (
              <option key={st} value={st}>
                {BOOKING_STATUS_META[st].labelAr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="bookings-payment" className="text-sm font-medium text-primary">
            حالة السداد
          </label>
          <select
            id="bookings-payment"
            value={paymentFilter}
            onChange={(e) => {
              setPaymentFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            {Object.values(PaymentStatus).map((ps) => (
              <option key={ps} value={ps}>
                {PAYMENT_STATUS_META[ps].labelAr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="bookings-type" className="text-sm font-medium text-primary">
            نوع الحجز
          </label>
          <select
            id="bookings-type"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            <option value={BookingType.SEAT}>حجز مقاعد</option>
            <option value={BookingType.FULL_VEHICLE}>مركبة كاملة</option>
          </select>
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ تحميل الحجوزات" />
      ) : error ? (
        <ErrorState title="تعذر تحميل الحجوزات" description={error} onRetry={reload} />
      ) : (
        <>
          <ResponsiveDataView
            caption="سجل حجوزات الركاب والمركبات"
            getRowKey={(row) => row.id}
            rows={bookings}
            columns={[
              {
                key: 'code',
                header: 'كود الحجز',
                primary: true,
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <Bdi ltr mono className="font-semibold text-primary">
                      {row.bookingCode}
                    </Bdi>
                    <span className="text-[13px] text-secondary">
                      <Bdi>{row.customer?.fullName ?? 'عميل'}</Bdi>
                    </span>
                  </div>
                ),
              },
              {
                key: 'trip',
                header: 'الرحلة',
                render: (row) => (
                  <div className="flex flex-col gap-0.5 text-[13px]">
                    <span className="text-primary">
                      {row.trip?.route?.nameAr ??
                        (row.trip
                          ? `${row.trip.originNameAr} ← ${row.trip.destinationNameAr}`
                          : '—')}
                    </span>
                    {row.trip?.scheduledDepartureAt ? (
                      <Bdi ltr mono className="text-muted">
                        {formatCairoDateTime(row.trip.scheduledDepartureAt, 'ar-EG')}
                      </Bdi>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'type',
                header: 'النوع والمقاعد',
                render: (row) => (
                  <span className="text-sm">
                    {row.bookingType === BookingType.FULL_VEHICLE
                      ? 'مركبة كاملة'
                      : `مقاعد (${row.seatCount})`}
                  </span>
                ),
              },
              {
                key: 'amount',
                header: 'الإجمالي',
                numeric: true,
                render: (row) => (
                  <Bdi mono className="font-semibold">
                    {formatEgpCurrency(row.totalAmount, 'ar-EG')}
                  </Bdi>
                ),
              },
              {
                key: 'status',
                header: 'حالة الحجز',
                render: (row) => <StatusBadge domain="booking" status={row.status} />,
              },
              {
                key: 'paymentStatus',
                header: 'السداد',
                render: (row) => <StatusBadge domain="payment" status={row.paymentStatus} />,
              },
            ]}
            emptyState={
              <EmptyState
                title="لا توجد حجوزات مطابقة"
                description="جرّب تغيير نص البحث أو إعادة ضبط مرشحات الحالة"
              />
            }
            renderRowActions={(row) => (
              <>
                <Button size="sm" variant="outline" onClick={() => void openDetails(row)}>
                  التفاصيل والسجل
                </Button>
                {CANCELLABLE_BOOKING_STATUSES.has(row.status) ? (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      setCancelTarget(row);
                      setCancelReason('');
                      setWaivePenalty(false);
                      setCancelError(null);
                    }}
                  >
                    إلغاء الحجز
                  </Button>
                ) : null}
              </>
            )}
          />

          <AdminPagination
            page={page}
            totalPages={totalPages}
            total={total}
            onPageChange={setPage}
          />
        </>
      )}

      <AdminFormDialog
        open={Boolean(detailBooking)}
        title="تفاصيل الحجز وسجل التغييرات"
        hideFooter
        onClose={() => setDetailBooking(null)}
      >
        {detailBooking ? (
          <div className="flex flex-col gap-4 text-sm">
            {detailLoading ? <SkeletonBlock variant="text" lines={2} /> : null}
            <div className="grid gap-3 rounded-card border border-hairline bg-raised p-3 sm:grid-cols-2">
              <div>
                <div className="text-[13px] text-muted">كود الحجز</div>
                <Bdi ltr mono className="font-semibold text-primary">
                  {detailBooking.bookingCode}
                </Bdi>
              </div>
              <div>
                <div className="text-[13px] text-muted">العميل</div>
                <div className="font-medium text-primary">
                  <Bdi>{detailBooking.customer?.fullName ?? '—'}</Bdi> ·{' '}
                  <Bdi ltr mono>
                    {detailBooking.customer?.phone ?? '—'}
                  </Bdi>
                </div>
              </div>
              <div>
                <div className="text-[13px] text-muted">المقاعد المخصصة</div>
                <Bdi ltr mono>
                  {detailBooking.seatNumbers.length > 0
                    ? detailBooking.seatNumbers.join(', ')
                    : '—'}
                </Bdi>
              </div>
              <div>
                <div className="text-[13px] text-muted">سياسة الإلغاء</div>
                <div>
                  {detailBooking.cancellationQuote
                    ? `غرامة ${detailBooking.cancellationQuote.penaltyPercent}% (${detailBooking.cancellationQuote.penaltyEgp} ج.م)`
                    : '—'}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold text-primary">سجل الحالات</h2>
              {detailBooking.statusHistory && detailBooking.statusHistory.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {detailBooking.statusHistory.map((h) => (
                    <li
                      key={h.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-hairline bg-canvas px-3 py-2"
                    >
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium text-primary">
                          {h.fromStatus ? `${BOOKING_STATUS_META[h.fromStatus].labelAr} ← ` : ''}
                          {BOOKING_STATUS_META[h.toStatus].labelAr}
                        </span>
                        {h.reason ? (
                          <span className="text-[13px] text-secondary">{h.reason}</span>
                        ) : null}
                      </div>
                      <Bdi ltr mono className="text-[13px] text-muted">
                        {formatCairoDateTime(h.createdAt, 'ar-EG')}
                      </Bdi>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[13px] text-muted">لا توجد تغييرات مسجلة</p>
              )}
            </div>
          </div>
        ) : null}
      </AdminFormDialog>

      <AdminFormDialog
        open={Boolean(cancelTarget)}
        title="إلغاء الحجز إدارياً"
        description={
          cancelTarget
            ? `سيتم تحرير المقاعد الخاصة بالحجز ${cancelTarget.bookingCode}`
            : undefined
        }
        submitLabel="تأكيد إلغاء الحجز"
        loading={cancelBusy}
        onSubmit={handleConfirmCancel}
        onClose={() => setCancelTarget(null)}
      >
        {cancelError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {cancelError}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="admin-cancel-booking-reason" className="text-sm font-medium text-primary">
            سبب الإلغاء (مطلوب)
          </label>
          <textarea
            id="admin-cancel-booking-reason"
            rows={3}
            required
            value={cancelReason}
            onChange={(e) => {
              setCancelReason(e.target.value);
              if (cancelError) setCancelError(null);
            }}
            className="sf-input p-3 text-base"
          />
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-primary">
          <input
            type="checkbox"
            checked={waivePenalty}
            onChange={(e) => setWaivePenalty(e.target.checked)}
          />
          <span>إعفاء من غرامة الإلغاء (استرداد كامل)</span>
        </label>
      </AdminFormDialog>
    </div>
  );
}

export function AdminBookingsClient() {
  return (
    <AdminShellBoundary>
      <AdminBookingsContent />
    </AdminShellBoundary>
  );
}
