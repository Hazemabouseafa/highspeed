'use client';

import {
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  TRIP_REQUEST_STATUS_META,
  TripRequestStatus,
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
  isAdminAbortError,
  listAdminDrivers,
  listAdminTripRequests,
  listAdminVehicles,
  resolveAdminErrorMessage,
  type AdminTripRequestDto,
  type AdminVehicleDto,
} from '@/lib/admin-api';
import type { DriverDto } from '@/lib/driver-api';
import { AdminShellBoundary, useAdminPortal } from './AdminShell';
import { AdminFeedbackBanner, AdminFilterBar, AdminPagination } from './AdminUI';
import {
  TripRequestDispatchDialogs,
  useTripRequestDispatch,
} from './TripRequestDispatchDialogs';

function AdminTripRequestsContent() {
  const { subscribeRealtime } = useAdminPortal();
  const [requests, setRequests] = useState<AdminTripRequestDto[]>([]);
  const [drivers, setDrivers] = useState<DriverDto[]>([]);
  const [vehicles, setVehicles] = useState<AdminVehicleDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [statusFilter, setStatusFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [search, setSearch] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  const { openAssignDialog, openRejectDialog, dispatchDialogProps } = useTripRequestDispatch({
    drivers,
    vehicles,
    onStartSubmit: () => setFeedback(null),
    onSuccess: (message) => {
      setFeedback({ type: 'success', message });
      reload();
    },
  });

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [reqRes, driversRes, vehiclesRes] = await Promise.all([
          listAdminTripRequests(
            {
              ...(statusFilter ? { status: statusFilter as TripRequestStatus } : {}),
              ...(typeFilter ? { bookingType: typeFilter as BookingType } : {}),
              ...(search.trim() ? { search: search.trim() } : {}),
              page,
              limit: 20,
            },
            controller.signal,
          ),
          listAdminDrivers({ limit: 100 }, controller.signal).catch(() => null),
          listAdminVehicles({ limit: 100 }, controller.signal).catch(() => null),
        ]);
        if (!active) return;
        setRequests(reqRes.items);
        setTotal(reqRes.total);
        setTotalPages(reqRes.totalPages);
        if (driversRes) setDrivers(driversRes.items);
        if (vehiclesRes) setVehicles(vehiclesRes.items);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل طلبات الرحلات المرنة'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [page, reloadNonce, search, statusFilter, typeFilter]);

  useEffect(() => {
    return subscribeRealtime({
      onTripRequestUpdated: () => reload(),
    });
  }, [reload, subscribeRealtime]);

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      <AdminFilterBar
        onSubmit={() => {
          setPage(1);
          reload();
        }}
        onReset={() => {
          setStatusFilter('');
          setTypeFilter('');
          setSearch('');
          setPage(1);
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="req-search" className="text-sm font-medium text-primary">
            بحث بالعنوان أو العميل
          </label>
          <input
            id="req-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="العنوان أو الهاتف"
            className="sf-input px-3 text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="req-status" className="text-sm font-medium text-primary">
            الحالة
          </label>
          <select
            id="req-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            {Object.values(TripRequestStatus).map((st) => (
              <option key={st} value={st}>
                {TRIP_REQUEST_STATUS_META[st].labelAr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="req-type" className="text-sm font-medium text-primary">
            نوع الحجز
          </label>
          <select
            id="req-type"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            <option value={BookingType.SEAT}>مقاعد</option>
            <option value={BookingType.FULL_VEHICLE}>مركبة كاملة</option>
          </select>
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ تحميل الطلبات المرنة" />
      ) : error ? (
        <ErrorState title="تعذر تحميل الطلبات المرنة" description={error} onRetry={reload} />
      ) : (
        <>
          <ResponsiveDataView
            caption="قائمة طلبات الرحلات المرنة"
            getRowKey={(row) => row.id}
            rows={requests}
            columns={[
              {
                key: 'customer',
                header: 'العميل',
                primary: true,
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <span className="font-semibold text-primary">
                      <Bdi>{row.customer?.fullName ?? 'عميل'}</Bdi>
                    </span>
                    <Bdi ltr mono className="text-[13px] text-muted">
                      {row.customer?.phone ?? '—'}
                    </Bdi>
                  </div>
                ),
              },
              {
                key: 'route',
                header: 'الانطلاق والوجهة',
                render: (row) => (
                  <div className="text-sm">
                    <Bdi>{row.pickupAddress}</Bdi> ← <Bdi>{row.destinationAddress}</Bdi>
                  </div>
                ),
              },
              {
                key: 'pickupAt',
                header: 'الموعد المطلوب',
                render: (row) => (
                  <Bdi ltr mono className="text-[13px]">
                    {formatCairoDateTime(row.requestedPickupAt, 'ar-EG')}
                  </Bdi>
                ),
              },
              {
                key: 'quoted',
                header: 'التسعيرة',
                numeric: true,
                render: (row) => <Bdi mono>{formatEgpCurrency(row.quotedPrice, 'ar-EG')}</Bdi>,
              },
              {
                key: 'status',
                header: 'الحالة',
                render: (row) => <StatusBadge domain="tripRequest" status={row.status} />,
              },
            ]}
            emptyState={
              <EmptyState
                title="لا توجد طلبات رحلات مرنة"
                description="ستظهر هنا الطلبات المرنة الجديدة فور إرسالها من العملاء"
              />
            }
            renderRowActions={(row) =>
              row.status === TripRequestStatus.OPEN ? (
                <>
                  <Button size="sm" variant="primary" onClick={() => openAssignDialog(row)}>
                    تعيين يدوي
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => openRejectDialog(row)}>
                    رفض الطلب
                  </Button>
                </>
              ) : null
            }
          />

          <AdminPagination
            page={page}
            totalPages={totalPages}
            total={total}
            onPageChange={setPage}
          />
        </>
      )}

      <TripRequestDispatchDialogs
        {...dispatchDialogProps}
        assignTitle="تعيين سائق ومركبة للطلب المرن"
      />
    </div>
  );
}

export function AdminTripRequestsClient() {
  return (
    <AdminShellBoundary>
      <AdminTripRequestsContent />
    </AdminShellBoundary>
  );
}
