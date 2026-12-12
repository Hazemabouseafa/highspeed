'use client';

import {
  BookingStatus,
  DriverStatus,
  formatCairoDateTime,
  formatEgpCurrency,
  formatPiastersToDecimal,
  isManualGpsSource,
  PaymentMethod,
  PaymentStatus,
  TelemetryMode,
  TripKind,
  TripRequestStatus,
  TripStatus,
  VehicleStatus,
  type LocationFreshness,
} from '@smart-fleet/shared';
import { AlertTriangle, CheckCircle2, Circle, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  assignAdminTripRequest,
  computeNetPaymentPiasters,
  isAdminAbortError,
  listAdminBookings,
  listAdminDrivers,
  listAdminPayments,
  listAdminRoutes,
  listAdminTripRequests,
  listAdminTrips,
  listAdminVehicles,
  rejectAdminTripRequest,
  resolveAdminErrorMessage,
  sumDecimalAmounts,
  sumNetCollectedAmounts,
  type AdminBookingDto,
  type AdminPaymentDetailDto,
  type AdminTripDto,
  type AdminTripRequestDto,
  type AdminVehicleDto,
} from '@/lib/admin-api';
import type { DriverDto } from '@/lib/driver-api';
import { AdminShellBoundary, useAdminPortal } from './AdminShell';
import { AdminFeedbackBanner, AdminFormDialog } from './AdminUI';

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

const CAIRO_DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const CAIRO_SHORT_DATE_FORMATTER = new Intl.DateTimeFormat('ar-EG', {
  timeZone: 'Africa/Cairo',
  day: '2-digit',
  month: '2-digit',
});

function toCairoDayKey(input: Date | string | null | undefined): string | null {
  if (!input) return null;
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  return CAIRO_DAY_FORMATTER.format(d);
}

function addDaysToDayKey(dayKey: string, deltaDays: number): string {
  const [y, m, d] = dayKey.split('-').map((n) => Number.parseInt(n, 10));
  const utc = new Date(Date.UTC(y || 2026, (m || 1) - 1, (d || 1) + deltaDays, 12, 0, 0));
  return CAIRO_DAY_FORMATTER.format(utc);
}

function formatDayShortLabel(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map((n) => Number.parseInt(n, 10));
  const utc = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0));
  return CAIRO_SHORT_DATE_FORMATTER.format(utc);
}

interface DailyRevenueBucket {
  dayKey: string;
  label: string;
  cashPiasters: number;
  onlinePiasters: number;
  totalPiasters: number;
}

function AdminOverviewContent() {
  const {
    subscribeRealtime,
    gpsHealth,
    gpsHealthLoading,
    gpsHealthError,
    refreshShellPulse,
  } = useAdminPortal();

  const [vehicles, setVehicles] = useState<AdminVehicleDto[]>([]);
  const [vehiclesTotal, setVehiclesTotal] = useState(0);
  const [drivers, setDrivers] = useState<DriverDto[]>([]);
  const [driversTotal, setDriversTotal] = useState(0);
  const [routesTotal, setRoutesTotal] = useState(0);
  const [trips, setTrips] = useState<AdminTripDto[]>([]);
  const [tripsTotal, setTripsTotal] = useState(0);
  const [bookings, setBookings] = useState<AdminBookingDto[]>([]);
  const [openRequests, setOpenRequests] = useState<AdminTripRequestDto[]>([]);
  const [payments, setPayments] = useState<AdminPaymentDetailDto[]>([]);

  const [ownLoading, setOwnLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [partialFailureWarning, setPartialFailureWarning] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const [activeChartDayKey, setActiveChartDayKey] = useState<string | null>(null);

  // Inline OPEN TripRequest assign modal
  const [assignTarget, setAssignTarget] = useState<AdminTripRequestDto | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);

  // Inline OPEN TripRequest reject modal
  const [rejectTarget, setRejectTarget] = useState<AdminTripRequestDto | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [rejectBusy, setRejectBusy] = useState(false);

  const triggerReload = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadOverview() {
      if (!hasLoadedRef.current) {
        setOwnLoading(true);
      } else {
        setRefreshing(true);
      }
      setError(null);
      setPartialFailureWarning(null);

      if (reloadNonce > 0) {
        void refreshShellPulse();
      }

      const results = await Promise.allSettled([
        listAdminVehicles({ limit: 100 }, controller.signal),
        listAdminDrivers({ limit: 100 }, controller.signal),
        listAdminRoutes({ limit: 100 }, controller.signal),
        listAdminTrips({ limit: 100 }, controller.signal),
        listAdminBookings({ limit: 100 }, controller.signal),
        listAdminTripRequests({ status: TripRequestStatus.OPEN, limit: 100 }, controller.signal),
        listAdminPayments({ limit: 100 }, controller.signal),
      ]);

      if (!active) return;

      const allOwnFailed = results.every((r) => r.status === 'rejected');
      if (allOwnFailed) {
        const firstFailure = results.find(
          (r): r is PromiseRejectedResult => r.status === 'rejected' && !isAdminAbortError(r.reason),
        );
        if (firstFailure) {
          setError(resolveAdminErrorMessage(firstFailure.reason, 'تعذر تحميل ملخص العمليات'));
        }
        setOwnLoading(false);
        setRefreshing(false);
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

      if (results[0].status === 'fulfilled') {
        setVehicles(results[0].value.items);
        setVehiclesTotal(results[0].value.total);
      }
      if (results[1].status === 'fulfilled') {
        setDrivers(results[1].value.items);
        setDriversTotal(results[1].value.total);
      }
      if (results[2].status === 'fulfilled') {
        setRoutesTotal(results[2].value.total);
      }
      if (results[3].status === 'fulfilled') {
        setTrips(results[3].value.items);
        setTripsTotal(results[3].value.total);
      }
      if (results[4].status === 'fulfilled') {
        setBookings(results[4].value.items);
      }
      if (results[5].status === 'fulfilled') {
        setOpenRequests(results[5].value.items);
      }
      if (results[6].status === 'fulfilled') {
        setPayments(results[6].value.items);
      }
      hasLoadedRef.current = true;
      setOwnLoading(false);
      setRefreshing(false);
    }

    void loadOverview();
    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshShellPulse, reloadNonce]);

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
    let activeVehicles = 0;
    let maintenanceVehicles = 0;
    let manualPinned = 0;
    let gpsPinned = 0;
    let unpinnedActive = 0;

    for (const v of vehicles) {
      freshnessCounts[v.locationFreshness] = (freshnessCounts[v.locationFreshness] ?? 0) + 1;
      const hasCoords = v.lastLatitude !== null && v.lastLongitude !== null;
      const isManual =
        isManualGpsSource(v.positionSource) || v.telemetryMode === TelemetryMode.MANUAL;

      if (v.status === VehicleStatus.ACTIVE) {
        activeVehicles += 1;
        if (hasCoords && isManual) {
          manualPinned += 1;
        } else if (hasCoords) {
          gpsPinned += 1;
        } else {
          unpinnedActive += 1;
        }
      } else if (v.status === VehicleStatus.MAINTENANCE) {
        maintenanceVehicles += 1;
      }
    }

    const activeTrips = trips.filter((t) => ACTIVE_TRIP_STATUSES.has(t.status));
    const totalActiveCapacity = activeTrips.reduce((sum, t) => sum + t.totalSeatCapacity, 0);
    const totalActiveBooked = activeTrips.reduce((sum, t) => sum + t.bookedSeatsCount, 0);
    const seatUtilizationPct =
      totalActiveCapacity > 0 ? Math.round((totalActiveBooked / totalActiveCapacity) * 100) : 0;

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
      activeVehicles,
      maintenanceVehicles,
      manualPinned,
      gpsPinned,
      unpinnedActive,
      freshnessCounts,
      activeTrips: activeTrips.length,
      totalTrips: trips.length,
      seatUtilizationPct,
      activeBookings,
      awaitingApproval,
      openRequestsCount: openRequests.length,
      cashTotal,
      onlineTotal,
      grandTotal,
      settledPayments,
    };
  }, [bookings, openRequests.length, payments, trips, vehicles]);

  const revenueChartData = useMemo(() => {
    const byDay = new Map<string, { cashPiasters: number; onlinePiasters: number }>();
    let latestDayKey: string | null = null;

    for (const payment of metrics.settledPayments) {
      const dayKey = toCairoDayKey(payment.paidAt ?? payment.collectedAt ?? payment.createdAt);
      if (!dayKey) continue;
      if (!latestDayKey || dayKey > latestDayKey) {
        latestDayKey = dayKey;
      }
      const net = computeNetPaymentPiasters(payment);
      const entry = byDay.get(dayKey) ?? { cashPiasters: 0, onlinePiasters: 0 };
      if (payment.method === PaymentMethod.CASH) {
        entry.cashPiasters += net;
      } else {
        entry.onlinePiasters += net;
      }
      byDay.set(dayKey, entry);
    }

    const todayKey = toCairoDayKey(new Date()) ?? '2026-12-12';
    const windowStartToday = addDaysToDayKey(todayKey, -6);
    const hasRecentPayment = Array.from(byDay.keys()).some(
      (k) => k >= windowStartToday && k <= todayKey,
    );
    const endDayKey =
      metrics.settledPayments.length === 0 || hasRecentPayment
        ? todayKey
        : (latestDayKey ?? todayKey);

    const days: DailyRevenueBucket[] = [];
    for (let offset = -6; offset <= 0; offset += 1) {
      const dayKey = addDaysToDayKey(endDayKey, offset);
      const bucket = byDay.get(dayKey) ?? { cashPiasters: 0, onlinePiasters: 0 };
      days.push({
        dayKey,
        label: formatDayShortLabel(dayKey),
        cashPiasters: bucket.cashPiasters,
        onlinePiasters: bucket.onlinePiasters,
        totalPiasters: bucket.cashPiasters + bucket.onlinePiasters,
      });
    }

    const maxBarPiasters = Math.max(
      ...days.map((d) => Math.max(d.cashPiasters, d.onlinePiasters)),
      0,
    );
    const totalWindowPiasters = days.reduce((sum, d) => sum + d.totalPiasters, 0);

    return {
      days,
      maxBarPiasters,
      totalWindowPiasters,
    };
  }, [metrics.settledPayments]);

  const activeDrivers = useMemo(
    () => drivers.filter((d) => d.status === DriverStatus.ACTIVE),
    [drivers],
  );
  const activeVehiclesList = useMemo(
    () => vehicles.filter((v) => v.status === VehicleStatus.ACTIVE),
    [vehicles],
  );

  const openAssignDialog = useCallback(
    (req: AdminTripRequestDto) => {
      const firstDriver = activeDrivers[0] ?? drivers[0];
      const defaultDriverId = firstDriver?.id ?? '';
      const assignedVehicleId = firstDriver?.currentAssignment?.vehicleId ?? '';
      const fallbackVehicleId = activeVehiclesList[0]?.id ?? vehicles[0]?.id ?? '';

      setAssignTarget(req);
      setSelectedDriverId(defaultDriverId);
      setSelectedVehicleId(assignedVehicleId || fallbackVehicleId);
      setAssignError(null);
    },
    [activeDrivers, activeVehiclesList, drivers, vehicles],
  );

  const handleAssignSubmit = async () => {
    if (!assignTarget) return;
    if (!selectedDriverId || !selectedVehicleId) {
      setAssignError('يرجى اختيار السائق والمركبة');
      return;
    }

    setAssignBusy(true);
    setAssignError(null);
    setFeedback(null);
    try {
      await assignAdminTripRequest(assignTarget.id, {
        driverId: selectedDriverId,
        vehicleId: selectedVehicleId,
      });
      setAssignTarget(null);
      setFeedback({ type: 'success', message: 'تم توجيه الطلب وتوليد الرحلة والحجز بنجاح' });
      void refreshShellPulse();
      triggerReload();
    } catch (err) {
      setAssignError(resolveAdminErrorMessage(err, 'تعذر توجيه الطلب'));
    } finally {
      setAssignBusy(false);
    }
  };

  const handleRejectSubmit = async () => {
    if (!rejectTarget) return;
    const cleanReason = rejectReason.trim();
    if (!cleanReason) {
      setRejectError('يرجى إدخال سبب الرفض');
      return;
    }

    setRejectBusy(true);
    setRejectError(null);
    setFeedback(null);
    try {
      await rejectAdminTripRequest(rejectTarget.id, { reason: cleanReason });
      setRejectTarget(null);
      setFeedback({ type: 'success', message: 'تم رفض طلب الرحلة المرنة' });
      void refreshShellPulse();
      triggerReload();
    } catch (err) {
      setRejectError(resolveAdminErrorMessage(err, 'تعذر رفض الطلب'));
    } finally {
      setRejectBusy(false);
    }
  };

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

  const loading = ownLoading || (gpsHealthLoading && !gpsHealth && !gpsHealthError);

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

  const showSetupStrip = vehiclesTotal === 0 || driversTotal === 0 || routesTotal === 0;
  const setupChecklist = [
    { label: 'إضافة سائق', href: '/admin/drivers', done: driversTotal > 0, count: driversTotal },
    { label: 'إضافة مركبة', href: '/admin/vehicles', done: vehiclesTotal > 0, count: vehiclesTotal },
    { label: 'تعريف خط ثابت', href: '/admin/routes', done: routesTotal > 0, count: routesTotal },
    { label: 'توليد رحلات', href: '/admin/routes', done: tripsTotal > 0, count: tripsTotal },
  ];

  const fleetReadinessTotal = metrics.totalVehicles;
  const readinessSegments = [
    {
      key: 'manual',
      label: 'نشطة — تمركز يدوي',
      count: metrics.manualPinned,
      color: 'var(--accent-primary)',
    },
    {
      key: 'gps',
      label: 'نشطة — تتبع GPS',
      count: metrics.gpsPinned,
      color: 'var(--status-live)',
    },
    {
      key: 'unpinned',
      label: 'نشطة — غير محددة الموقع',
      count: metrics.unpinnedActive,
      color: 'var(--text-secondary)',
    },
    {
      key: 'maintenance',
      label: 'في الصيانة',
      count: metrics.maintenanceVehicles,
      color: 'var(--status-warning)',
    },
  ];

  const selectedDayBucket =
    revenueChartData.days.find((d) => d.dayKey === activeChartDayKey) ??
    revenueChartData.days[revenueChartData.days.length - 1];

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold leading-[1.35] text-primary">
            نظرة عامة على التشغيل
          </h2>
          <p className="text-sm text-secondary">
            مركز متابعة الأسطول والتشغيل اليدوي والرحلات والتحصيل الفعلي بالجنيه المصري
          </p>
        </div>

        <Button variant="outline" size="sm" disabled={refreshing} onClick={triggerReload}>
          <DirectionalIcon icon={RefreshCw} size={16} />
          <span>{refreshing ? 'جارٍ التحديث...' : 'تحديث البيانات'}</span>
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

      {/* First-Run Setup Progress Strip */}
      {showSetupStrip ? (
        <section
          aria-label="خطوات تهيئة التشغيل الأولى"
          className="flex flex-col gap-3 rounded-card-lg border border-hairline bg-card p-5 shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-primary">خطوات تهيئة التشغيل الأولى</h3>
              <p className="text-[13px] text-secondary">
                أكمل خطوات التأسيس الأساسية لبدء استقبال حجوزات الخطوط الثابتة والرحلات المرنة
              </p>
            </div>
            <span className="rounded-tag bg-raised px-2.5 py-1 text-[13px] font-medium text-secondary tabular-nums">
              <Bdi mono>
                {setupChecklist.filter((s) => s.done).length} / {setupChecklist.length}
              </Bdi>
            </span>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {setupChecklist.map((step) => (
              <Link
                key={step.label}
                href={step.href}
                className="flex min-h-[48px] items-center justify-between gap-2 rounded-control border border-hairline bg-canvas px-3.5 py-2.5 text-sm font-medium text-primary transition-colors duration-fast ease-standard hover:bg-raised"
              >
                <span className="inline-flex items-center gap-2">
                  <DirectionalIcon
                    icon={step.done ? CheckCircle2 : Circle}
                    size={18}
                    className={step.done ? 'text-status-positive' : 'text-muted'}
                  />
                  <span>{step.label}</span>
                </span>
                <Bdi mono className="text-[13px] text-muted tabular-nums">
                  {step.count}
                </Bdi>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* Tiered Asymmetric Headline Metrics Strip */}
      <section
        aria-label="ملخص المؤشرات التشغيلية"
        className="grid min-w-0 divide-y divide-hairline rounded-card-lg border border-hairline bg-card shadow-card sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-4 xl:divide-x xl:divide-x-reverse"
      >
        <article className="flex min-w-0 flex-col justify-between gap-2 p-5">
          <div className="text-sm font-medium text-secondary">الأسطول الجاهز</div>
          <div className="flex items-baseline gap-2 text-[28px] font-semibold leading-[1.15] text-primary tabular-nums">
            <Bdi mono>{metrics.activeVehicles}</Bdi>
            <span className="text-sm font-normal text-muted">
              من <Bdi mono>{metrics.totalVehicles}</Bdi>
            </span>
          </div>
          <div className="text-[13px] text-muted">
            يدوي <Bdi mono>{metrics.manualPinned}</Bdi> · مباشر <Bdi mono>{metrics.freshnessCounts.LIVE}</Bdi> · صيانة{' '}
            <Bdi mono>{metrics.maintenanceVehicles}</Bdi>
          </div>
        </article>

        <article className="flex min-w-0 flex-col justify-between gap-2 p-5">
          <div className="text-sm font-medium text-secondary">الطلبات والتنبيهات التشغيلية</div>
          <div className="text-[28px] font-semibold leading-[1.15] text-primary tabular-nums">
            <Bdi mono>{metrics.openRequestsCount}</Bdi>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
            <span>
              حجوزات بانتظار موافقة <Bdi mono>{metrics.awaitingApproval}</Bdi>
            </span>
            <a
              href="#overview-requests-heading"
              className="inline-flex min-h-[44px] items-center font-medium text-accent-primary hover:underline"
            >
              انتقال للطابور
            </a>
          </div>
        </article>

        <article className="flex min-w-0 flex-col justify-between gap-2 p-5">
          <div className="text-sm font-medium text-secondary">الرحلات الجارية والمجدولة</div>
          <div className="flex items-baseline gap-2 text-[28px] font-semibold leading-[1.15] text-accent-primary tabular-nums">
            <Bdi mono>{metrics.activeTrips}</Bdi>
            <span className="text-sm font-normal text-secondary">
              إشغال <Bdi mono>{metrics.seatUtilizationPct}%</Bdi>
            </span>
          </div>
          <div className="text-[13px] text-muted">
            من أصل <Bdi mono>{metrics.totalTrips}</Bdi> رحلة مسجلة
          </div>
        </article>

        <article className="flex min-w-0 flex-col justify-between gap-2 p-5">
          <div className="text-sm font-medium text-secondary">صافي التحصيل المالي</div>
          <div className="flex items-baseline gap-1 text-[28px] font-semibold leading-[1.15] text-primary tabular-nums">
            <Bdi mono>{metrics.grandTotal}</Bdi>
            <span className="text-base font-medium text-secondary">ج.م</span>
          </div>
          <div className="text-[13px] text-muted">
            نقدي <Bdi mono>{metrics.cashTotal}</Bdi> · إلكتروني <Bdi mono>{metrics.onlineTotal}</Bdi>
          </div>
        </article>
      </section>

      {/* Primary Visualization (8 cols) + Fleet Readiness Breakdown (4 cols) */}
      <div className="grid min-w-0 gap-5 lg:grid-cols-12">
        <section
          aria-labelledby="overview-revenue-chart-heading"
          className="flex min-w-0 flex-col justify-between gap-4 rounded-card-lg border border-hairline bg-card p-5 shadow-card lg:col-span-8"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 id="overview-revenue-chart-heading" className="text-base font-semibold text-primary">
                التحصيل النقدي مقابل الإلكتروني (آخر 7 أيام)
              </h3>
              <p className="mt-0.5 text-[13px] text-secondary">
                {revenueChartData.totalWindowPiasters === 0
                  ? 'لا توجد مدفوعات محصلة خلال هذه الفترة'
                  : selectedDayBucket
                    ? `يوم ${selectedDayBucket.label}: نقدي ${formatPiastersToDecimal(selectedDayBucket.cashPiasters)} ج.م · إلكتروني ${formatPiastersToDecimal(selectedDayBucket.onlinePiasters)} ج.م`
                    : 'صافي المدفوعات المحصلة بعد خصم المستردات'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[13px] text-secondary">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: 'var(--accent-primary)' }}
                />
                <span>نقدي</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: 'var(--text-secondary)' }}
                />
                <span>إلكتروني</span>
              </span>
            </div>
          </div>

          <div className="w-full overflow-hidden">
            <svg
              role="img"
              aria-label="مخطط التحصيل النقدي والإلكتروني لآخر 7 أيام"
              viewBox="0 0 560 210"
              className="h-52 w-full"
            >
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = 172 - ratio * 140;
                const labelVal =
                  revenueChartData.maxBarPiasters > 0
                    ? Math.round((revenueChartData.maxBarPiasters / 100) * ratio)
                    : 0;
                return (
                  <g key={ratio}>
                    <line
                      x1={48}
                      y1={y}
                      x2={548}
                      y2={y}
                      stroke="var(--border-hairline)"
                      strokeWidth={1}
                    />
                    {ratio === 0 || ratio === 0.5 || ratio === 1 ? (
                      <text
                        x={40}
                        y={y + 4}
                        fill="var(--text-muted)"
                        fontSize={11}
                        textAnchor="end"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {labelVal}
                      </text>
                    ) : null}
                  </g>
                );
              })}

              {revenueChartData.days.map((day, idx) => {
                const slotWidth = 500 / 7;
                const baseX = 48 + idx * slotWidth + slotWidth / 2;
                const maxP = revenueChartData.maxBarPiasters || 1;
                const cashH =
                  revenueChartData.maxBarPiasters > 0
                    ? Math.max(day.cashPiasters > 0 ? 4 : 0, (day.cashPiasters / maxP) * 140)
                    : 0;
                const onlineH =
                  revenueChartData.maxBarPiasters > 0
                    ? Math.max(day.onlinePiasters > 0 ? 4 : 0, (day.onlinePiasters / maxP) * 140)
                    : 0;

                return (
                  <g
                    key={day.dayKey}
                    tabIndex={0}
                    onMouseEnter={() => setActiveChartDayKey(day.dayKey)}
                    onFocus={() => setActiveChartDayKey(day.dayKey)}
                    onClick={() => setActiveChartDayKey(day.dayKey)}
                    className="cursor-pointer outline-none"
                  >
                    <title>
                      {`${day.label} — نقدي ${formatPiastersToDecimal(day.cashPiasters)} ج.م | إلكتروني ${formatPiastersToDecimal(day.onlinePiasters)} ج.م`}
                    </title>
                    <rect
                      x={baseX - 15}
                      y={172 - cashH}
                      width={13}
                      height={cashH}
                      rx={3}
                      fill="var(--accent-primary)"
                    />
                    <rect
                      x={baseX + 2}
                      y={172 - onlineH}
                      width={13}
                      height={onlineH}
                      rx={3}
                      fill="var(--text-secondary)"
                    />
                    <text
                      x={baseX}
                      y={192}
                      fill={
                        selectedDayBucket?.dayKey === day.dayKey
                          ? 'var(--text-primary)'
                          : 'var(--text-muted)'
                      }
                      fontSize={11}
                      fontWeight={selectedDayBucket?.dayKey === day.dayKey ? 600 : 400}
                      textAnchor="middle"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {day.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>

        <section
          data-testid="fleet-readiness-breakdown"
          aria-labelledby="overview-readiness-heading"
          className="flex min-w-0 flex-col justify-between gap-4 rounded-card-lg border border-hairline bg-card p-5 shadow-card lg:col-span-4"
        >
          <div>
            <h3 id="overview-readiness-heading" className="text-base font-semibold text-primary">
              توزيع جاهزية الأسطول
            </h3>
            <p className="mt-0.5 text-[13px] text-secondary">
              إجمالي المركبات المسجلة: <Bdi mono>{fleetReadinessTotal}</Bdi>
            </p>
          </div>

          {fleetReadinessTotal === 0 ? (
            <p className="rounded-control bg-raised px-3 py-4 text-sm text-secondary">
              لا توجد مركبات مسجلة بعد — أضف أول مركبة لتفعيل الإسناد اليدوي.
            </p>
          ) : (
            <>
              <div
                className="flex h-3 w-full overflow-hidden rounded-tag bg-raised"
                role="img"
                aria-label="نسب جاهزية الأسطول الحالية"
              >
                {readinessSegments.map((seg) => {
                  const pct = (seg.count / fleetReadinessTotal) * 100;
                  if (pct <= 0) return null;
                  return (
                    <div
                      key={seg.key}
                      style={{ width: `${pct}%`, backgroundColor: seg.color }}
                      title={`${seg.label}: ${seg.count}`}
                    />
                  );
                })}
              </div>

              <ul className="flex flex-col gap-2.5 text-sm">
                {readinessSegments.map((seg) => {
                  const pct = Math.round((seg.count / fleetReadinessTotal) * 100);
                  return (
                    <li key={seg.key} className="flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-2 text-secondary">
                        <span
                          aria-hidden="true"
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: seg.color }}
                        />
                        <span className="truncate">{seg.label}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[13px] font-semibold text-primary tabular-nums">
                        <Bdi mono ltr>
                          {seg.count} ({pct}%)
                        </Bdi>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      </div>

      {/* Hardware GPS Outage Alert (ONLY when NOT in manual mode) */}
      {gpsHealth && gpsHealth.provider !== 'manual' && gpsHealth.activeOutage ? (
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

      {/* Inline OPEN TripRequests Dispatch Workbench */}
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
          renderRowActions={(row) => (
            <>
              <Button size="sm" variant="primary" onClick={() => openAssignDialog(row)}>
                إسناد مركبة وسائق
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  setRejectTarget(row);
                  setRejectReason('');
                  setRejectError(null);
                }}
              >
                رفض
              </Button>
            </>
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
                    {row.tripKind === TripKind.FIXED_ROUTE && !row.vehicleId
                      ? ' · بانتظار إسناد مركبة'
                      : ''}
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

      {/* Inline Assign Modal */}
      <AdminFormDialog
        open={Boolean(assignTarget)}
        title="إسناد مركبة وسائق للطلب المرن"
        description={
          assignTarget
            ? `${assignTarget.pickupAddress} ← ${assignTarget.destinationAddress}`
            : undefined
        }
        submitLabel="تأكيد التوجيه"
        loading={assignBusy}
        onSubmit={handleAssignSubmit}
        onClose={() => setAssignTarget(null)}
      >
        {assignError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {assignError}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="overview-assign-driver" className="text-sm font-medium text-primary">
            السائق
          </label>
          <select
            id="overview-assign-driver"
            value={selectedDriverId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedDriverId(nextId);
              const matched = drivers.find((d) => d.id === nextId);
              if (matched?.currentAssignment?.vehicleId) {
                setSelectedVehicleId(matched.currentAssignment.vehicleId);
              }
            }}
            className="sf-input px-3 text-base"
          >
            {(activeDrivers.length > 0 ? activeDrivers : drivers).map((d) => (
              <option key={d.id} value={d.id}>
                {d.user.fullName} ({d.user.phone})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="overview-assign-vehicle" className="text-sm font-medium text-primary">
            المركبة
          </label>
          <select
            id="overview-assign-vehicle"
            value={selectedVehicleId}
            onChange={(e) => setSelectedVehicleId(e.target.value)}
            className="sf-input px-3 text-base"
          >
            {(activeVehiclesList.length > 0 ? activeVehiclesList : vehicles).map((v) => (
              <option key={v.id} value={v.id}>
                {v.plateNumber} — {v.fleetCode}
                {v.manualZoneNameAr ? ` (${v.manualZoneNameAr})` : ''}
              </option>
            ))}
          </select>
        </div>
      </AdminFormDialog>

      {/* Inline Reject Modal */}
      <AdminFormDialog
        open={Boolean(rejectTarget)}
        title="رفض طلب الرحلة المرنة"
        submitLabel="تأكيد الرفض"
        loading={rejectBusy}
        onSubmit={handleRejectSubmit}
        onClose={() => setRejectTarget(null)}
      >
        {rejectError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {rejectError}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="overview-reject-reason" className="text-sm font-medium text-primary">
            سبب الرفض (مطلوب)
          </label>
          <textarea
            id="overview-reject-reason"
            rows={3}
            required
            value={rejectReason}
            onChange={(e) => {
              setRejectReason(e.target.value);
              if (rejectError) setRejectError(null);
            }}
            className="sf-input p-3 text-base"
          />
        </div>
      </AdminFormDialog>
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
