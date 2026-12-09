'use client';

import {
  BookingStatus,
  formatCairoDateTime,
  formatEgpCurrency,
  type LocationFreshness,
  PaymentMethod,
  PaymentStatus,
  TripKind,
  TripRequestStatus,
  TripStatus,
} from '@smart-fleet/shared';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bdi,
  Button,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  ResponsiveDataView,
  SkeletonBlock,
  StatusBadge,
  type DataColumn,
} from '@/components/primitives';
import {
  getAdminGpsHealth,
  isAdminAbortError,
  listAdminBookings,
  listAdminPayments,
  listAdminTripRequests,
  listAdminTrips,
  listAdminVehicles,
  resolveAdminErrorMessage,
  sumDecimalAmounts,
  sumNetCollectedAmounts,
  type AdminBookingDto,
  type AdminGpsHealthResponse,
  type AdminPaymentDetailDto,
  type AdminTripDto,
  type AdminTripRequestDto,
  type AdminVehicleDto,
} from '@/lib/admin-api';
import { AdminShellBoundary, useAdminPortal } from './AdminShell';
import { AdminKpiGrid, AdminStatCard } from './AdminUI';

const ACTIVE_TRIP_STATUSES = new Set<TripStatus>([
  TripStatus.SCHEDULED,
  TripStatus.ACCEPTING_REQUESTS,
  TripStatus.DRIVER_ASSIGNED,
  TripStatus.READY,
  TripStatus.IN_PROGRESS,
]);

const ACTIVE_BOOKING_STATUSES = new Set<BookingStatus>([
  BookingStatus.PENDING,
  BookingStatus.AWAITING_APPROVAL,
  BookingStatus.CONFIRMED,
  BookingStatus.IN_PROGRESS,
]);

const SETTLED_PAYMENT_STATUSES = new Set<PaymentStatus>([
  PaymentStatus.PAID,
  PaymentStatus.PARTIALLY_REFUNDED,
]);

function AdminOverviewContent() {
  const { subscribeRealtime } = useAdminPortal();
  const [gpsHealth, setGpsHealth] = useState<AdminGpsHealthResponse | null>(null);
  const [vehicles, setVehicles] = useState<AdminVehicleDto[]>([]);
  const [trips, setTrips] = useState<AdminTripDto[]>([]);
  const [bookings, setBookings] = useState<AdminBookingDto[]>([]);
  const [openRequests, setOpenRequests] = useState<AdminTripRequestDto[]>([]);
  const [payments, setPayments] = useState<AdminPaymentDetailDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [partialFailureWarning, setPartialFailureWarning] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const triggerReload = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadOverview() {
      setLoading(true);
      setError(null);
      setPartialFailureWarning(null);

      const results = await Promise.allSettled([
        getAdminGpsHealth(controller.signal),
        listAdminVehicles({ limit: 100 }, controller.signal),
        listAdminTrips({ limit: 100 }, controller.signal),
        listAdminBookings({ limit: 100 }, controller.signal),
        listAdminTripRequests({ status: TripRequestStatus.OPEN, limit: 100 }, controller.signal),
        listAdminPayments({ limit: 100 }, controller.signal),
      ]);

      if (!active) return;

      const allFailed = results.every((r) => r.status === 'rejected');
      if (allFailed) {
        const firstFailure = results.find(
          (r): r is PromiseRejectedResult => r.status === 'rejected' && !isAdminAbortError(r.reason),
        );
        if (firstFailure) {
          setError(resolveAdminErrorMessage(firstFailure.reason, 'تعذر تحميل ملخص العمليات'));
        }
        setLoading(false);
        return;
      }

      const hasPartialFailure = results.some(
        (r) => r.status === 'rejected' && !isAdminAbortError(r.reason),
      );
      if (hasPartialFailure) {
        setPartialFailureWarning(
          'تعذر تحميل بعض أقسام المؤشرات؛ قد تكون البيانات المعروضة غير مكتملة، جرّب التحديث.',
        );
      }

      if (results[0].status === 'fulfilled') setGpsHealth(results[0].value);
      if (results[1].status === 'fulfilled') setVehicles(results[1].value.items);
      if (results[2].status === 'fulfilled') setTrips(results[2].value.items);
      if (results[3].status === 'fulfilled') setBookings(results[3].value.items);
      if (results[4].status === 'fulfilled') setOpenRequests(results[4].value.items);
      if (results[5].status === 'fulfilled') setPayments(results[5].value.items);
      setLoading(false);
    }

    void loadOverview();
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadNonce]);

  useEffect(() => {
    return subscribeRealtime({
      onTripStatusUpdated: () => triggerReload(),
      onBookingUpdated: () => triggerReload(),
      onTripRequestUpdated: () => triggerReload(),
      onGpsOutageEvent: () => triggerReload(),
    });
  }, [subscribeRealtime, triggerReload]);

  const metrics = useMemo(() => {
    const freshnessCounts: Record<LocationFreshness, number> = {
      LIVE: 0,
      STALE: 0,
      OFFLINE: 0,
      UNKNOWN: 0,
    };
    for (const v of vehicles) {
      freshnessCounts[v.locationFreshness] = (freshnessCounts[v.locationFreshness] ?? 0) + 1;
    }

    const activeTrips = trips.filter((t) => ACTIVE_TRIP_STATUSES.has(t.status)).length;
    const activeBookings = bookings.filter((b) => ACTIVE_BOOKING_STATUSES.has(b.status)).length;
    const awaitingApproval = bookings.filter(
      (b) => b.status === BookingStatus.AWAITING_APPROVAL,
    ).length;

    const settledPayments = payments.filter((p) => SETTLED_PAYMENT_STATUSES.has(p.status));
    const cashTotal = sumNetCollectedAmounts(
      settledPayments.filter((p) => p.method === PaymentMethod.CASH),
    );
    const onlineTotal = sumNetCollectedAmounts(
      settledPayments.filter((p) => p.method === PaymentMethod.ONLINE),
    );
    const grandTotal = sumDecimalAmounts([cashTotal, onlineTotal]);

    return {
      totalVehicles: vehicles.length,
      freshnessCounts,
      activeTrips,
      totalTrips: trips.length,
      activeBookings,
      awaitingApproval,
      openRequestsCount: openRequests.length,
      cashTotal,
      onlineTotal,
      grandTotal,
    };
  }, [bookings, openRequests.length, payments, trips, vehicles]);

  const requestColumns = useMemo<readonly DataColumn<AdminTripRequestDto>[]>(
    () => [
      {
        key: 'customer',
        header: 'العميل',
        primary: true,
        render: (row) => (
          <div className="flex flex-col gap-0.5">
            <span className="font-medium text-primary">
              <Bdi>{row.customer?.fullName ?? 'عميل'}</Bdi>
            </span>
            <Bdi ltr mono className="text-[13px] text-muted">
              {row.customer?.phone ?? '—'}
            </Bdi>
          </div>
        ),
      },
      {
        key: 'corridor',
        header: 'المسار المطلوب',
        render: (row) => (
          <div className="text-sm text-primary">
            <Bdi>{row.pickupAddress}</Bdi> ← <Bdi>{row.destinationAddress}</Bdi>
          </div>
        ),
      },
      {
        key: 'pickupAt',
        header: 'موعد الانطلاق',
        render: (row) => (
          <Bdi ltr mono className="text-[13px] text-secondary">
            {formatCairoDateTime(row.requestedPickupAt, 'ar-EG')}
          </Bdi>
        ),
      },
      {
        key: 'price',
        header: 'السعر المقدر',
        numeric: true,
        render: (row) => (
          <Bdi mono className="font-semibold text-primary">
            {formatEgpCurrency(row.quotedPrice, 'ar-EG')}
          </Bdi>
        ),
      },
      {
        key: 'status',
        header: 'الحالة',
        render: (row) => <StatusBadge domain="tripRequest" status={row.status} />,
      },
    ],
    [],
  );

  if (loading) {
    return (
      <div className="flex flex-col gap-5">
        <SkeletonBlock variant="card" label="جارٍ تحميل مؤشرات الأسطول" />
        <SkeletonBlock variant="card" label="جارٍ تحميل الرحلات والطلبات" />
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        title="تعذر تحميل ملخص العمليات"
        description={error}
        retryLabel="إعادة التحميل"
        onRetry={triggerReload}
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold leading-[1.35] text-primary">
            نظرة عامة على التشغيل
          </h2>
          <p className="text-sm text-secondary">
            مؤشرات حية لحالة الأسطول والرحلات والحجوزات والتحصيل بالجنيه المصري
          </p>
        </div>

        <Button variant="outline" size="sm" onClick={triggerReload}>
          <DirectionalIcon icon={RefreshCw} size={16} />
          <span>تحديث البيانات</span>
        </Button>
      </div>

      {partialFailureWarning ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-hairline px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            color: 'var(--status-warning)',
          }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <DirectionalIcon icon={AlertTriangle} size={18} className="shrink-0" />
            <span>{partialFailureWarning}</span>
          </div>
          <Button variant="outline" size="sm" onClick={triggerReload}>
            إعادة المحاولة
          </Button>
        </div>
      ) : null}

      <AdminKpiGrid>
        <AdminStatCard
          label="إجمالي المركبات"
          value={<Bdi mono>{metrics.totalVehicles}</Bdi>}
          comparison={
            <span>
              مباشر <Bdi mono>{metrics.freshnessCounts.LIVE}</Bdi> · متأخر{' '}
              <Bdi mono>{metrics.freshnessCounts.STALE}</Bdi> · غير متصل{' '}
              <Bdi mono>{metrics.freshnessCounts.OFFLINE}</Bdi>
            </span>
          }
        />
        <AdminStatCard
          label="الرحلات النشطة"
          value={<Bdi mono>{metrics.activeTrips}</Bdi>}
          accent
          comparison={
            <span>
              من أصل <Bdi mono>{metrics.totalTrips}</Bdi> رحلة محملة
            </span>
          }
        />
        <AdminStatCard
          label="الحجوزات والطلبات المرنة"
          value={<Bdi mono>{metrics.activeBookings}</Bdi>}
          comparison={
            <span>
              طلبات مرنة مفتوحة <Bdi mono>{metrics.openRequestsCount}</Bdi> · بانتظار موافقة{' '}
              <Bdi mono>{metrics.awaitingApproval}</Bdi>
            </span>
          }
        />
        <AdminStatCard
          label="إجمالي المدفوعات المحصلة"
          value={
            <span className="inline-flex items-baseline gap-1">
              <Bdi mono>{metrics.grandTotal}</Bdi>
              <span className="text-base font-medium text-secondary">ج.م</span>
            </span>
          }
          comparison={
            <span>
              نقدي <Bdi mono>{metrics.cashTotal}</Bdi> · إلكتروني{' '}
              <Bdi mono>{metrics.onlineTotal}</Bdi>
            </span>
          }
        />
      </AdminKpiGrid>

      {gpsHealth?.activeOutage ? (
        <section
          role="alert"
          aria-label="تنبيهات انقطاع GPS"
          className="flex flex-wrap items-start justify-between gap-4 rounded-card border border-hairline p-4"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            color: 'var(--status-warning)',
          }}
        >
          <div className="flex min-w-0 items-start gap-3">
            <DirectionalIcon icon={AlertTriangle} size={20} className="mt-0.5 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-base font-semibold">
                تنبيه مزود التتبع (<Bdi ltr>{gpsHealth.provider}</Bdi>)
              </h3>
              <p className="mt-1 text-sm">{gpsHealth.activeOutage.message}</p>
            </div>
          </div>
          <Link
            href="/admin/gps-integration"
            className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-card px-4 text-sm font-medium text-primary hover:bg-raised"
          >
            فحص تكامل GPS
          </Link>
        </section>
      ) : null}

      <section aria-labelledby="overview-requests-heading" className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="overview-requests-heading" className="text-base font-semibold text-primary">
            طلبات الرحلات المرنة المفتوحة للتوجيه
          </h3>
          <Link
            href="/admin/trip-requests"
            className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-accent-primary hover:bg-raised"
          >
            إدارة جميع الطلبات
          </Link>
        </div>

        <ResponsiveDataView
          caption="طلبات الرحلات المرنة المفتوحة"
          columns={requestColumns}
          rows={openRequests.slice(0, 6)}
          getRowKey={(row) => row.id}
          emptyState={
            <EmptyState
              title="لا توجد طلبات مرنة مفتوحة حالياً"
              description="تظهر هنا طلبات الرحلات المرنة الجديدة التي تحتاج متابعة أو توجيه يدوي"
            />
          }
          renderRowActions={() => (
            <Link
              href="/admin/trip-requests"
              className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary hover:bg-card"
            >
              توجيه
            </Link>
          )}
        />
      </section>

      <section aria-labelledby="overview-trips-heading" className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="overview-trips-heading" className="text-base font-semibold text-primary">
            أحدث الرحلات المجدولة والجارية
          </h3>
          <Link
            href="/admin/trips"
            className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-accent-primary hover:bg-raised"
          >
            عرض كل الرحلات
          </Link>
        </div>

        <ResponsiveDataView
          caption="أحدث الرحلات التشغيلية"
          getRowKey={(row) => row.id}
          rows={trips.slice(0, 6)}
          columns={[
            {
              key: 'route',
              header: 'المسار',
              primary: true,
              render: (row) => (
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium text-primary">
                    {row.route?.nameAr ?? `${row.originNameAr} ← ${row.destinationNameAr}`}
                  </span>
                  <span className="text-[13px] text-secondary">
                    {row.tripKind === TripKind.FIXED_ROUTE ? 'خط ثابت' : 'رحلة مرنة'}
                  </span>
                </div>
              ),
            },
            {
              key: 'departure',
              header: 'موعد الانطلاق',
              render: (row) => (
                <Bdi ltr mono className="text-[13px] text-secondary">
                  {formatCairoDateTime(row.scheduledDepartureAt, 'ar-EG')}
                </Bdi>
              ),
            },
            {
              key: 'seats',
              header: 'الإشغال',
              numeric: true,
              render: (row) => (
                <Bdi mono ltr>
                  {row.bookedSeatsCount} / {row.totalSeatCapacity}
                </Bdi>
              ),
            },
            {
              key: 'status',
              header: 'الحالة',
              render: (row) => <StatusBadge domain="trip" status={row.status} />,
            },
          ]}
          emptyState={
            <EmptyState
              title="لا توجد رحلات مسجلة"
              description="أنشئ جداول الخطوط الثابتة لتوليد الرحلات اليومية تلقائياً"
            />
          }
        />
      </section>
    </div>
  );
}

export function AdminOverviewClient() {
  return (
    <AdminShellBoundary>
      <AdminOverviewContent />
    </AdminShellBoundary>
  );
}
