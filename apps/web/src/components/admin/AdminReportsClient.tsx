'use client';

import {
  BOOKING_STATUS_META,
  BookingStatus,
  formatEgpCurrency,
  LocationFreshness,
  parseDecimalToPiasters,
  PaymentMethod,
  PaymentStatus,
  VehicleStatus,
} from '@smart-fleet/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bdi,
  EmptyState,
  ErrorState,
  ResponsiveDataView,
  SkeletonBlock,
} from '@/components/primitives';
import {
  isAdminAbortError,
  listAdminBookings,
  listAdminPayments,
  listAdminRoutes,
  listAdminTrips,
  listAdminVehicles,
  resolveAdminErrorMessage,
  sumDecimalAmounts,
  type AdminBookingDto,
  type AdminPaymentDetailDto,
  type AdminRouteDto,
  type AdminTripDto,
  type AdminVehicleDto,
} from '@/lib/admin-api';
import { AdminShellBoundary } from './AdminShell';
import { AdminFilterBar, AdminKpiGrid, AdminStatCard } from './AdminUI';

function AdminReportsContent() {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [payments, setPayments] = useState<AdminPaymentDetailDto[]>([]);
  const [bookings, setBookings] = useState<AdminBookingDto[]>([]);
  const [routes, setRoutes] = useState<AdminRouteDto[]>([]);
  const [trips, setTrips] = useState<AdminTripDto[]>([]);
  const [vehicles, setVehicles] = useState<AdminVehicleDto[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      const dateQuery = {
        ...(fromDate ? { from: fromDate } : {}),
        ...(toDate ? { to: toDate } : {}),
        limit: 100,
      };
      try {
        const [pRes, bRes, rRes, tRes, vRes] = await Promise.all([
          listAdminPayments(dateQuery, controller.signal),
          listAdminBookings(dateQuery, controller.signal),
          listAdminRoutes({ limit: 100 }, controller.signal),
          listAdminTrips(dateQuery, controller.signal),
          listAdminVehicles({ limit: 100 }, controller.signal),
        ]);
        if (!active) return;
        setPayments(pRes.items);
        setBookings(bRes.items);
        setRoutes(rRes.items);
        setTrips(tRes.items);
        setVehicles(vRes.items);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تجميع بيانات التقارير'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [fromDate, reloadNonce, toDate]);

  const report = useMemo(() => {
    const paid = payments.filter(
      (p) => p.status === PaymentStatus.PAID || p.status === PaymentStatus.PARTIALLY_REFUNDED,
    );
    const cashSum = sumDecimalAmounts(
      paid.filter((p) => p.method === PaymentMethod.CASH).map((p) => p.amount),
    );
    const onlineSum = sumDecimalAmounts(
      paid.filter((p) => p.method === PaymentMethod.ONLINE).map((p) => p.amount),
    );
    const refundedSum = sumDecimalAmounts(payments.map((p) => p.refundedAmount));
    const totalCollected = sumDecimalAmounts([cashSum, onlineSum]);

    const cashPiasters = parseDecimalToPiasters(cashSum);
    const onlinePiasters = parseDecimalToPiasters(onlineSum);
    const totalPiasters = cashPiasters + onlinePiasters;
    const cashSharePct = totalPiasters > 0 ? Math.round((cashPiasters / totalPiasters) * 100) : 0;

    const bookingCounts = Object.values(BookingStatus).map((status) => ({
      status,
      label: BOOKING_STATUS_META[status].labelAr,
      count: bookings.filter((b) => b.status === status).length,
    }));

    const routeUtilization = routes.map((route) => {
      const routeTrips = trips.filter((t) => t.routeId === route.id);
      const totalCapacity = routeTrips.reduce((sum, t) => sum + t.totalSeatCapacity, 0);
      const bookedSeats = routeTrips.reduce((sum, t) => sum + t.bookedSeatsCount, 0);
      const occupancyPct =
        totalCapacity > 0 ? Math.round((bookedSeats / totalCapacity) * 100) : 0;
      return {
        id: route.id,
        nameAr: route.nameAr,
        code: route.code,
        tripsCount: routeTrips.length,
        totalCapacity,
        bookedSeats,
        occupancyPct,
      };
    });

    const activeVehicles = vehicles.filter((v) => v.status === VehicleStatus.ACTIVE).length;
    const maintenanceVehicles = vehicles.filter(
      (v) => v.status === VehicleStatus.MAINTENANCE,
    ).length;
    const liveVehicles = vehicles.filter(
      (v) => v.locationFreshness === LocationFreshness.LIVE,
    ).length;

    return {
      cashSum,
      onlineSum,
      refundedSum,
      totalCollected,
      cashSharePct,
      onlineSharePct: totalPiasters > 0 ? 100 - cashSharePct : 0,
      bookingCounts,
      routeUtilization,
      activeVehicles,
      maintenanceVehicles,
      liveVehicles,
    };
  }, [bookings, payments, routes, trips, vehicles]);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <AdminFilterBar
        onSubmit={() => reload()}
        onReset={() => {
          setFromDate('');
          setToDate('');
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rep-from" className="text-sm font-medium text-primary">
            من تاريخ (القاهرة)
          </label>
          <input
            id="rep-from"
            type="date"
            dir="ltr"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="sf-input px-3 font-mono text-base"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rep-to" className="text-sm font-medium text-primary">
            إلى تاريخ (القاهرة)
          </label>
          <input
            id="rep-to"
            type="date"
            dir="ltr"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="sf-input px-3 font-mono text-base"
          />
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ حساب التقارير" />
      ) : error ? (
        <ErrorState title="تعذر تحميل التقارير" description={error} onRetry={reload} />
      ) : (
        <>
          <AdminKpiGrid>
            <AdminStatCard
              label="إجمالي الإيراد المحصل"
              value={
                <span className="inline-flex items-baseline gap-1">
                  <Bdi mono>{report.totalCollected}</Bdi>
                  <span className="text-base font-medium text-secondary">ج.م</span>
                </span>
              }
              accent
              comparison={`إجمالي المستردات ${report.refundedSum} ج.م`}
            />
            <AdminStatCard
              label="التحصيل النقدي"
              value={<Bdi mono>{formatEgpCurrency(report.cashSum, 'ar-EG')}</Bdi>}
              comparison={`نسبة ${report.cashSharePct}% من المدفوعات`}
            />
            <AdminStatCard
              label="الدفع الإلكتروني"
              value={<Bdi mono>{formatEgpCurrency(report.onlineSum, 'ar-EG')}</Bdi>}
              comparison={`نسبة ${report.onlineSharePct}% من المدفوعات`}
            />
            <AdminStatCard
              label="جاهزية الأسطول"
              value={
                <Bdi ltr mono>
                  {report.activeVehicles} / {vehicles.length}
                </Bdi>
              }
              comparison={`متصل مباشر ${report.liveVehicles} · صيانة ${report.maintenanceVehicles}`}
            />
          </AdminKpiGrid>

          <div className="grid min-w-0 gap-5 lg:grid-cols-12">
            <section
              aria-labelledby="rep-channel-share"
              className="flex min-w-0 flex-col gap-4 rounded-card border border-hairline bg-card p-5 shadow-card lg:col-span-5"
            >
              <h2 id="rep-channel-share" className="text-base font-semibold text-primary">
                توزيع الحجوزات حسب الحالة
              </h2>
              <ul className="flex flex-col gap-3">
                {report.bookingCounts.map((row) => {
                  const share =
                    bookings.length > 0 ? Math.round((row.count / bookings.length) * 100) : 0;
                  return (
                    <li key={row.status} className="flex flex-col gap-1.5 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-primary">{row.label}</span>
                        <span className="tabular-nums text-secondary">
                          <Bdi mono>{row.count}</Bdi> (<Bdi mono ltr>{share}%</Bdi>)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-tag bg-raised">
                        <div
                          className="h-full bg-accent-primary"
                          style={{ width: `${share}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section aria-labelledby="rep-routes-util" className="min-w-0 lg:col-span-7">
              <ResponsiveDataView
                caption="استغلال السعة في الخطوط الثابتة"
                getRowKey={(row) => row.id}
                rows={report.routeUtilization}
                columns={[
                  {
                    key: 'route',
                    header: 'الخط',
                    primary: true,
                    render: (row) => (
                      <div className="flex flex-col gap-0.5">
                        <span className="font-semibold text-primary">{row.nameAr}</span>
                        <Bdi ltr mono className="text-[13px] text-muted">
                          {row.code}
                        </Bdi>
                      </div>
                    ),
                  },
                  {
                    key: 'trips',
                    header: 'الرحلات',
                    numeric: true,
                    render: (row) => <Bdi mono>{row.tripsCount}</Bdi>,
                  },
                  {
                    key: 'seats',
                    header: 'المقاعد المحجوزة',
                    numeric: true,
                    render: (row) => (
                      <Bdi ltr mono>
                        {row.bookedSeats} / {row.totalCapacity}
                      </Bdi>
                    ),
                  },
                  {
                    key: 'occupancy',
                    header: 'نسبة الإشغال',
                    numeric: true,
                    render: (row) => <Bdi ltr mono>{row.occupancyPct}%</Bdi>,
                  },
                ]}
                emptyState={
                  <EmptyState
                    title="لا توجد بيانات خطوط ثابتة"
                    description="ستظهر نسب الإشغال فور إضافة خطوط ورحلات"
                  />
                }
              />
            </section>
          </div>
        </>
      )}
    </div>
  );
}

export function AdminReportsClient() {
  return (
    <AdminShellBoundary>
      <AdminReportsContent />
    </AdminShellBoundary>
  );
}
