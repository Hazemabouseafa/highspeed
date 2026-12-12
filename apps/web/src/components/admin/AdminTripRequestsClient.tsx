'use client';

import {
  BookingType,
  DriverStatus,
  formatCairoDateTime,
  formatEgpCurrency,
  TRIP_REQUEST_STATUS_META,
  TripRequestStatus,
  VehicleStatus,
} from '@smart-fleet/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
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
  assignAdminTripRequest,
  isAdminAbortError,
  listAdminDrivers,
  listAdminTripRequests,
  listAdminVehicles,
  rejectAdminTripRequest,
  resolveAdminErrorMessage,
  type AdminTripRequestDto,
  type AdminVehicleDto,
} from '@/lib/admin-api';
import type { DriverDto } from '@/lib/driver-api';
import { AdminShellBoundary, useAdminPortal } from './AdminShell';
import {
  AdminFeedbackBanner,
  AdminFilterBar,
  AdminFormDialog,
  AdminPagination,
} from './AdminUI';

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

  // Manual dispatch dialog
  const [assignTarget, setAssignTarget] = useState<AdminTripRequestDto | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);

  // Reject dialog
  const [rejectTarget, setRejectTarget] = useState<AdminTripRequestDto | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [rejectBusy, setRejectBusy] = useState(false);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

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

  const activeDrivers = useMemo(
    () => drivers.filter((d) => d.status === DriverStatus.ACTIVE),
    [drivers],
  );
  const activeVehicles = useMemo(
    () => vehicles.filter((v) => v.status === VehicleStatus.ACTIVE),
    [vehicles],
  );

  const openAssignDialog = (req: AdminTripRequestDto) => {
    const firstDriver = activeDrivers[0] ?? drivers[0];
    const defaultDriverId = firstDriver?.id ?? '';
    const assignedVehicleId = firstDriver?.currentAssignment?.vehicleId ?? '';
    const fallbackVehicleId = activeVehicles[0]?.id ?? vehicles[0]?.id ?? '';

    setAssignTarget(req);
    setSelectedDriverId(defaultDriverId);
    setSelectedVehicleId(assignedVehicleId || fallbackVehicleId);
    setAssignError(null);
  };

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
      reload();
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
      reload();
    } catch (err) {
      setRejectError(resolveAdminErrorMessage(err, 'تعذر رفض الطلب'));
    } finally {
      setRejectBusy(false);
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
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      setRejectTarget(row);
                      setRejectReason('');
                      setRejectError(null);
                    }}
                  >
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

      <AdminFormDialog
        open={Boolean(assignTarget)}
        title="تعيين سائق ومركبة للطلب المرن"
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
          <label htmlFor="assign-req-driver" className="text-sm font-medium text-primary">
            السائق
          </label>
          <select
            id="assign-req-driver"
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
          <label htmlFor="assign-req-vehicle" className="text-sm font-medium text-primary">
            المركبة
          </label>
          <select
            id="assign-req-vehicle"
            value={selectedVehicleId}
            onChange={(e) => setSelectedVehicleId(e.target.value)}
            className="sf-input px-3 text-base"
          >
            {(activeVehicles.length > 0 ? activeVehicles : vehicles).map((v) => (
              <option key={v.id} value={v.id}>
                {v.plateNumber} — {v.fleetCode}
                {v.manualZoneNameAr ? ` (${v.manualZoneNameAr})` : ''}
              </option>
            ))}
          </select>
        </div>
      </AdminFormDialog>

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
          <label htmlFor="reject-req-reason" className="text-sm font-medium text-primary">
            سبب الرفض (مطلوب)
          </label>
          <textarea
            id="reject-req-reason"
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

export function AdminTripRequestsClient() {
  return (
    <AdminShellBoundary>
      <AdminTripRequestsContent />
    </AdminShellBoundary>
  );
}
