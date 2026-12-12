'use client';

import {
  formatCairoDateTime,
  formatEgpCurrency,
  parseDecimalToPiasters,
  TRIP_STATUS_META,
  TRIP_STATUS_TRANSITIONS,
  TripKind,
  TripStatus,
} from '@smart-fleet/shared';
import { useCallback, useEffect, useId, useState } from 'react';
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
  listAdminTrips,
  listAdminVehicles,
  resolveAdminErrorMessage,
  transitionAdminTripStatus,
  TRIP_KIND_LABELS,
  updateAdminTrip,
  type AdminTripDto,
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

const EDITABLE_PRICE_CAPACITY_STATUSES = new Set<TripStatus>([
  TripStatus.SCHEDULED,
  TripStatus.ACCEPTING_REQUESTS,
]);

function hasMoneyValueChanged(nextRaw: string, prevRaw: string): boolean {
  const next = nextRaw.trim();
  const prev = prevRaw.trim();
  if (next === prev) return false;
  try {
    return parseDecimalToPiasters(next) !== parseDecimalToPiasters(prev);
  } catch {
    return true;
  }
}

function AdminTripsContent() {
  const { subscribeRealtime } = useAdminPortal();
  const editLockNoteId = useId();
  const [trips, setTrips] = useState<AdminTripDto[]>([]);
  const [vehicles, setVehicles] = useState<AdminVehicleDto[]>([]);
  const [drivers, setDrivers] = useState<DriverDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [statusFilter, setStatusFilter] = useState<string>('');
  const [kindFilter, setKindFilter] = useState<string>('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  // Edit trip dialog state
  const [editingTrip, setEditingTrip] = useState<AdminTripDto | null>(null);
  const [editVehicleId, setEditVehicleId] = useState('');
  const [editDriverId, setEditDriverId] = useState('');
  const [editSeatPrice, setEditSeatPrice] = useState('');
  const [editFullVehiclePrice, setEditFullVehiclePrice] = useState('');
  const [editCapacity, setEditCapacity] = useState('');
  const [editAllowSeat, setEditAllowSeat] = useState(true);
  const [editAllowFull, setEditAllowFull] = useState(true);
  const [editReason, setEditReason] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  // Status transition dialog state
  const [statusTrip, setStatusTrip] = useState<AdminTripDto | null>(null);
  const [nextStatus, setNextStatus] = useState<TripStatus>(TripStatus.READY);
  const [statusReason, setStatusReason] = useState('');
  const [statusFormError, setStatusFormError] = useState<string | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [tripsRes, vehiclesRes, driversRes] = await Promise.all([
          listAdminTrips(
            {
              ...(statusFilter ? { status: statusFilter as TripStatus } : {}),
              ...(kindFilter ? { tripKind: kindFilter as TripKind } : {}),
              ...(fromDate ? { from: fromDate } : {}),
              ...(toDate ? { to: toDate } : {}),
              page,
              limit: 20,
            },
            controller.signal,
          ),
          listAdminVehicles({ limit: 100 }, controller.signal).catch(() => null),
          listAdminDrivers({ limit: 100 }, controller.signal).catch(() => null),
        ]);
        if (!active) return;
        setTrips(tripsRes.items);
        setTotal(tripsRes.total);
        setTotalPages(tripsRes.totalPages);
        if (vehiclesRes) setVehicles(vehiclesRes.items);
        if (driversRes) setDrivers(driversRes.items);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل قائمة الرحلات'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [fromDate, kindFilter, page, reloadNonce, statusFilter, toDate]);

  useEffect(() => {
    return subscribeRealtime({
      onTripStatusUpdated: (payload) => {
        setTrips((prev) =>
          prev.map((t) => (t.id === payload.tripId ? { ...t, status: payload.status } : t)),
        );
      },
    });
  }, [subscribeRealtime]);

  const openEditDialog = (trip: AdminTripDto) => {
    setEditingTrip(trip);
    setEditVehicleId(trip.vehicleId ?? '');
    setEditDriverId(trip.driverId ?? '');
    setEditSeatPrice(trip.seatPrice);
    setEditFullVehiclePrice(trip.fullVehiclePrice);
    setEditCapacity(String(trip.totalSeatCapacity));
    setEditAllowSeat(trip.allowSeatBooking);
    setEditAllowFull(trip.allowFullVehicleBooking);
    setEditReason('');
    setEditError(null);
  };

  const openStatusDialog = (trip: AdminTripDto) => {
    const allowed = TRIP_STATUS_TRANSITIONS[trip.status] ?? [];
    setStatusTrip(trip);
    setNextStatus(allowed[0] ?? trip.status);
    setStatusReason('');
    setStatusFormError(null);
  };

  const isPriceCapLocked = Boolean(
    editingTrip && !EDITABLE_PRICE_CAPACITY_STATUSES.has(editingTrip.status),
  );

  const handleSaveEdit = async () => {
    if (!editingTrip) return;

    const payload: Parameters<typeof updateAdminTrip>[1] = {
      vehicleId: editVehicleId || null,
      driverId: editDriverId || null,
      allowSeatBooking: editAllowSeat,
      allowFullVehicleBooking: editAllowFull,
      ...(editReason.trim() ? { reason: editReason.trim() } : {}),
    };

    if (!isPriceCapLocked) {
      if (hasMoneyValueChanged(editSeatPrice, editingTrip.seatPrice)) {
        payload.seatPrice = editSeatPrice.trim();
      }
      if (hasMoneyValueChanged(editFullVehiclePrice, editingTrip.fullVehiclePrice)) {
        payload.fullVehiclePrice = editFullVehiclePrice.trim();
      }
      if (editCapacity.trim() !== String(editingTrip.totalSeatCapacity)) {
        const cap = Number.parseInt(editCapacity, 10);
        if (!Number.isFinite(cap) || cap < 1 || cap > 100) {
          setEditError('إجمالي سعة المقاعد يجب أن يكون بين 1 و 100');
          return;
        }
        payload.totalSeatCapacity = cap;
      }
    }

    setEditBusy(true);
    setEditError(null);
    setFeedback(null);
    try {
      await updateAdminTrip(editingTrip.id, payload);
      setEditingTrip(null);
      setEditError(null);
      setFeedback({ type: 'success', message: 'تم تحديث بيانات الرحلة بنجاح' });
      reload();
    } catch (err) {
      setEditError(resolveAdminErrorMessage(err, 'تعذر تحديث بيانات الرحلة'));
    } finally {
      setEditBusy(false);
    }
  };

  const handleSaveStatus = async () => {
    if (!statusTrip) return;
    const cleanReason = statusReason.trim();
    if (nextStatus === TripStatus.CANCELLED && !cleanReason) {
      setStatusFormError('سبب الإلغاء مطلوب عند إلغاء الرحلة');
      return;
    }

    setStatusBusy(true);
    setStatusFormError(null);
    setFeedback(null);
    try {
      await transitionAdminTripStatus(statusTrip.id, {
        status: nextStatus,
        ...(cleanReason ? { reason: cleanReason } : {}),
      });
      setStatusTrip(null);
      setFeedback({ type: 'success', message: 'تم تحديث حالة الرحلة بنجاح' });
      reload();
    } catch (err) {
      setStatusFormError(resolveAdminErrorMessage(err, 'تعذر تحديث حالة الرحلة'));
    } finally {
      setStatusBusy(false);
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
          setKindFilter('');
          setFromDate('');
          setToDate('');
          setPage(1);
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="trips-filter-status" className="text-sm font-medium text-primary">
            الحالة
          </label>
          <select
            id="trips-filter-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">جميع الحالات</option>
            {Object.values(TripStatus).map((st) => (
              <option key={st} value={st}>
                {TRIP_STATUS_META[st].labelAr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="trips-filter-kind" className="text-sm font-medium text-primary">
            نوع الرحلة
          </label>
          <select
            id="trips-filter-kind"
            value={kindFilter}
            onChange={(e) => {
              setKindFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">جميع الأنواع</option>
            <option value={TripKind.FIXED_ROUTE}>خط ثابت</option>
            <option value={TripKind.FLEXIBLE_TRIP}>رحلة مرنة</option>
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="trips-filter-from" className="text-sm font-medium text-primary">
            من تاريخ (القاهرة)
          </label>
          <input
            id="trips-filter-from"
            type="date"
            dir="ltr"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 font-mono text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="trips-filter-to" className="text-sm font-medium text-primary">
            إلى تاريخ (القاهرة)
          </label>
          <input
            id="trips-filter-to"
            type="date"
            dir="ltr"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 font-mono text-base"
          />
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ تحميل الرحلات" />
      ) : error ? (
        <ErrorState title="تعذر تحميل الرحلات" description={error} onRetry={reload} />
      ) : (
        <>
          <ResponsiveDataView
            caption="جدول إدارة الرحلات"
            getRowKey={(row) => row.id}
            rows={trips}
            columns={[
              {
                key: 'corridor',
                header: 'المسار والنوع',
                primary: true,
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <span className="font-semibold text-primary">
                      {row.route?.nameAr ?? (
                        <>
                          <Bdi>{row.originNameAr}</Bdi> ← <Bdi>{row.destinationNameAr}</Bdi>
                        </>
                      )}
                    </span>
                    <span className="text-[13px] text-secondary">
                      {TRIP_KIND_LABELS[row.tripKind]}
                    </span>
                  </div>
                ),
              },
              {
                key: 'departure',
                header: 'موعد الانطلاق',
                render: (row) => (
                  <Bdi ltr mono className="text-[13px]">
                    {formatCairoDateTime(row.scheduledDepartureAt, 'ar-EG')}
                  </Bdi>
                ),
              },
              {
                key: 'crew',
                header: 'المركبة والسائق',
                render: (row) => {
                  const isUnassignedScheduledFixed =
                    row.tripKind === TripKind.FIXED_ROUTE &&
                    !row.vehicle &&
                    !row.driver &&
                    (row.status === TripStatus.SCHEDULED ||
                      row.status === TripStatus.ACCEPTING_REQUESTS);
                  if (isUnassignedScheduledFixed) {
                    return (
                      <span className="text-[13px] font-medium text-status-warning">
                        رحلة مجدولة — بانتظار إسناد مركبة
                      </span>
                    );
                  }
                  return (
                    <div className="flex flex-col gap-0.5 text-[13px]">
                      <span>
                        <Bdi mono>{row.vehicle?.plateNumber ?? 'غير معينة'}</Bdi>
                      </span>
                      <span className="text-muted">
                        <Bdi>{row.driver?.user?.fullName ?? 'غير معين'}</Bdi>
                      </span>
                    </div>
                  );
                },
              },
              {
                key: 'seats',
                header: 'المقاعد',
                numeric: true,
                render: (row) => (
                  <Bdi ltr mono>
                    {row.bookedSeatsCount} / {row.totalSeatCapacity}
                  </Bdi>
                ),
              },
              {
                key: 'price',
                header: 'سعر المقعد',
                numeric: true,
                render: (row) => <Bdi mono>{formatEgpCurrency(row.seatPrice, 'ar-EG')}</Bdi>,
              },
              {
                key: 'status',
                header: 'الحالة',
                render: (row) => <StatusBadge domain="trip" status={row.status} />,
              },
            ]}
            emptyState={
              <EmptyState
                title="لا توجد رحلات مطابقة"
                description="جرّب تغيير معايير التصفية أو توليد رحلات جديدة من الخطوط الثابتة"
              />
            }
            renderRowActions={(row) => {
              const allowedNext = TRIP_STATUS_TRANSITIONS[row.status] ?? [];
              const isTerminal =
                row.status === TripStatus.COMPLETED || row.status === TripStatus.CANCELLED;
              return (
                <>
                  {!isTerminal ? (
                    <Button size="sm" variant="outline" onClick={() => openEditDialog(row)}>
                      تعديل
                    </Button>
                  ) : null}
                  {allowedNext.length > 0 ? (
                    <Button size="sm" variant="secondary" onClick={() => openStatusDialog(row)}>
                      تحديث الحالة
                    </Button>
                  ) : null}
                </>
              );
            }}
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
        open={Boolean(editingTrip)}
        title="تعديل بيانات الرحلة"
        submitLabel="حفظ التعديلات"
        loading={editBusy}
        onSubmit={handleSaveEdit}
        onClose={() => {
          setEditingTrip(null);
          setEditError(null);
        }}
      >
        {editError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {editError}
          </div>
        ) : null}

        {isPriceCapLocked ? (
          <p
            id={editLockNoteId}
            className="rounded-control border border-hairline bg-raised px-3 py-2 text-sm text-secondary"
          >
            لا يمكن تعديل الأسعار أو السعة بعد تعيين السائق أو بدء الرحلة؛ يمكن الاستمرار في تعديل
            المركبة والسائق وأنماط الحجز.
          </p>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="edit-trip-vehicle" className="text-sm font-medium text-primary">
              المركبة المعينة
            </label>
            <select
              id="edit-trip-vehicle"
              value={editVehicleId}
              onChange={(e) => {
                setEditVehicleId(e.target.value);
                if (editError) setEditError(null);
              }}
              className="sf-input px-3 text-base"
            >
              <option value="">بدون مركبة</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} ({v.fleetCode})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="edit-trip-driver" className="text-sm font-medium text-primary">
              السائق المعين
            </label>
            <select
              id="edit-trip-driver"
              value={editDriverId}
              onChange={(e) => {
                setEditDriverId(e.target.value);
                if (editError) setEditError(null);
              }}
              className="sf-input px-3 text-base"
            >
              <option value="">بدون سائق</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.user.fullName}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="edit-trip-seat-price" className="text-sm font-medium text-primary">
              سعر المقعد (ج.م)
            </label>
            <input
              id="edit-trip-seat-price"
              type="text"
              inputMode="decimal"
              dir="ltr"
              disabled={isPriceCapLocked}
              aria-describedby={isPriceCapLocked ? editLockNoteId : undefined}
              value={editSeatPrice}
              onChange={(e) => setEditSeatPrice(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums disabled:cursor-not-allowed disabled:bg-raised disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="edit-trip-full-price" className="text-sm font-medium text-primary">
              سعر المركبة كاملة (ج.م)
            </label>
            <input
              id="edit-trip-full-price"
              type="text"
              inputMode="decimal"
              dir="ltr"
              disabled={isPriceCapLocked}
              aria-describedby={isPriceCapLocked ? editLockNoteId : undefined}
              value={editFullVehiclePrice}
              onChange={(e) => setEditFullVehiclePrice(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums disabled:cursor-not-allowed disabled:bg-raised disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="edit-trip-capacity" className="text-sm font-medium text-primary">
              إجمالي سعة المقاعد
            </label>
            <input
              id="edit-trip-capacity"
              type="text"
              inputMode="numeric"
              dir="ltr"
              disabled={isPriceCapLocked}
              aria-describedby={isPriceCapLocked ? editLockNoteId : undefined}
              value={editCapacity}
              onChange={(e) => setEditCapacity(e.target.value.replace(/\D/g, ''))}
              className="sf-input px-3 font-mono text-base tabular-nums disabled:cursor-not-allowed disabled:bg-raised disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-2 pt-2">
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-primary">
              <input
                type="checkbox"
                checked={editAllowSeat}
                onChange={(e) => setEditAllowSeat(e.target.checked)}
              />
              <span>السماح بحجز المقاعد</span>
            </label>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-primary">
              <input
                type="checkbox"
                checked={editAllowFull}
                onChange={(e) => setEditAllowFull(e.target.checked)}
              />
              <span>السماح بحجز المركبة كاملة</span>
            </label>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="edit-trip-reason" className="text-sm font-medium text-primary">
            سبب التعديل
          </label>
          <input
            id="edit-trip-reason"
            type="text"
            value={editReason}
            onChange={(e) => setEditReason(e.target.value)}
            className="sf-input px-3 text-base"
          />
        </div>
      </AdminFormDialog>

      <AdminFormDialog
        open={Boolean(statusTrip)}
        title="تحديث حالة الرحلة"
        description={
          statusTrip
            ? `الحالة الحالية: ${TRIP_STATUS_META[statusTrip.status].labelAr}`
            : undefined
        }
        submitLabel="حفظ الحالة"
        loading={statusBusy}
        onSubmit={handleSaveStatus}
        onClose={() => setStatusTrip(null)}
      >
        {statusFormError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {statusFormError}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="trip-next-status" className="text-sm font-medium text-primary">
            الحالة الجديدة
          </label>
          <select
            id="trip-next-status"
            value={nextStatus}
            onChange={(e) => {
              setNextStatus(e.target.value as TripStatus);
              setStatusFormError(null);
            }}
            className="sf-input px-3 text-base"
          >
            {(statusTrip ? TRIP_STATUS_TRANSITIONS[statusTrip.status] : []).map((st) => (
              <option key={st} value={st}>
                {TRIP_STATUS_META[st].labelAr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="trip-status-reason" className="text-sm font-medium text-primary">
            {nextStatus === TripStatus.CANCELLED ? 'سبب الإلغاء (مطلوب)' : 'ملاحظات الانتقال'}
          </label>
          <textarea
            id="trip-status-reason"
            rows={3}
            value={statusReason}
            onChange={(e) => {
              setStatusReason(e.target.value);
              if (statusFormError) setStatusFormError(null);
            }}
            className="sf-input p-3 text-base"
          />
        </div>
      </AdminFormDialog>
    </div>
  );
}

export function AdminTripsClient() {
  return (
    <AdminShellBoundary>
      <AdminTripsContent />
    </AdminShellBoundary>
  );
}
