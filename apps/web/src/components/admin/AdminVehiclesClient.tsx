'use client';

import {
  CAIRO_HUB_PRESETS,
  formatCairoDateTime,
  VehicleStatus,
  type CairoHubPreset,
} from '@smart-fleet/shared';
import { MapPin, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bdi,
  Button,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  FreshnessBadge,
  ResponsiveDataView,
  SkeletonBlock,
} from '@/components/primitives';
import { ConfirmDialog } from '@/components/ui';
import {
  adminApi,
  assignDriverToVehicle,
  createAdminVehicle,
  isAdminAbortError,
  listAdminDrivers,
  listAdminVehicles,
  listVehicleAssignments,
  resolveAdminErrorMessage,
  unassignDriverFromVehicle,
  updateAdminVehicle,
  VEHICLE_TYPE_LABELS,
  type AdminVehicleAssignmentDto,
  type AdminVehicleDto,
} from '@/lib/admin-api';
import { cn } from '@/lib/cn';
import { VEHICLE_STATUS_META, type DriverDto } from '@/lib/driver-api';
import { AdminShellBoundary } from './AdminShell';
import {
  AdminBadge,
  AdminFeedbackBanner,
  AdminFilterBar,
  AdminFormDialog,
  AdminPagination,
} from './AdminUI';

function AdminVehiclesContent() {
  const [vehicles, setVehicles] = useState<AdminVehicleDto[]>([]);
  const [drivers, setDrivers] = useState<DriverDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  // Create / Edit Vehicle Dialog
  const [formOpen, setFormOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<AdminVehicleDto | null>(null);
  const [plateNumber, setPlateNumber] = useState('');
  const [fleetCode, setFleetCode] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [modelYear, setModelYear] = useState('2024');
  const [color, setColor] = useState('');
  const [vehicleType, setVehicleType] = useState('MICROBUS');
  const [seatCapacity, setSeatCapacity] = useState('14');
  const [vehicleStatus, setVehicleStatus] = useState<VehicleStatus>(VehicleStatus.ACTIVE);
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);

  // Assign driver dialog
  const [assignTarget, setAssignTarget] = useState<AdminVehicleDto | null>(null);
  const [assignDriverId, setAssignDriverId] = useState('');
  const [assignNotes, setAssignNotes] = useState('');
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);

  // Unassign confirm
  const [unassignTarget, setUnassignTarget] = useState<AdminVehicleDto | null>(null);
  const [unassignError, setUnassignError] = useState<string | null>(null);
  const [unassignBusy, setUnassignBusy] = useState(false);

  // Archive confirm
  const [archiveTarget, setArchiveTarget] = useState<AdminVehicleDto | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  // History modal
  const [historyTarget, setHistoryTarget] = useState<AdminVehicleDto | null>(null);
  const [assignments, setAssignments] = useState<AdminVehicleAssignmentDto[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const historySeqRef = useRef(0);

  // Manual location pin modal
  const [pinTarget, setPinTarget] = useState<AdminVehicleDto | null>(null);
  const [pinLatitude, setPinLatitude] = useState('');
  const [pinLongitude, setPinLongitude] = useState('');
  const [pinZoneNameAr, setPinZoneNameAr] = useState('');
  const [pinNotes, setPinNotes] = useState('');
  const [pinDispatchEnabled, setPinDispatchEnabled] = useState(true);
  const [pinMarkActive, setPinMarkActive] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  const openManualPinModal = (v: AdminVehicleDto) => {
    setPinTarget(v);
    setPinLatitude(v.lastLatitude !== null ? v.lastLatitude.toFixed(5) : '');
    setPinLongitude(v.lastLongitude !== null ? v.lastLongitude.toFixed(5) : '');
    setPinZoneNameAr(v.manualZoneNameAr ?? '');
    setPinNotes('');
    setPinDispatchEnabled(v.isManualDispatchEnabled ?? true);
    setPinMarkActive(false);
    setPinError(null);
  };

  const applyPinPreset = (hub: CairoHubPreset) => {
    setPinLatitude(String(hub.latitude));
    setPinLongitude(String(hub.longitude));
    setPinZoneNameAr(hub.nameAr);
    setPinError(null);
  };

  const handleSaveManualPin = async () => {
    if (!pinTarget) return;
    const lat = Number(pinLatitude);
    const lng = Number(pinLongitude);
    if (
      pinLatitude.trim() === '' ||
      pinLongitude.trim() === '' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      (lat === 0 && lng === 0)
    ) {
      setPinError('يرجى إدخال إحداثيات صالحة (خط عرض بين 90- و 90، وخط طول غير صفري)');
      return;
    }

    setPinBusy(true);
    setPinError(null);
    setFeedback(null);
    try {
      await adminApi.updateVehicleManualLocation(pinTarget.id, {
        clearLocation: false,
        latitude: lat,
        longitude: lng,
        zoneNameAr: pinZoneNameAr.trim() || null,
        isManualDispatchEnabled: pinDispatchEnabled,
        notes: pinNotes.trim() || null,
        ...(pinMarkActive ? { markActive: true } : {}),
      });
      setPinTarget(null);
      setFeedback({ type: 'success', message: 'تم تثبيت الموقع اليدوي للمركبة بنجاح' });
      reload();
    } catch (err) {
      setPinError(resolveAdminErrorMessage(err, 'تعذر حفظ الموقع اليدوي للمركبة'));
    } finally {
      setPinBusy(false);
    }
  };

  const handleClearManualPin = async () => {
    if (!pinTarget) return;
    setPinBusy(true);
    setPinError(null);
    setFeedback(null);
    try {
      await adminApi.updateVehicleManualLocation(pinTarget.id, {
        clearLocation: true,
        isManualDispatchEnabled: pinDispatchEnabled,
        notes: pinNotes.trim() || null,
      });
      setPinTarget(null);
      setFeedback({ type: 'success', message: 'تم مسح الموقع اليدوي للمركبة بنجاح' });
      reload();
    } catch (err) {
      setPinError(resolveAdminErrorMessage(err, 'تعذر مسح الموقع اليدوي للمركبة'));
    } finally {
      setPinBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [vRes, dRes] = await Promise.all([
          listAdminVehicles(
            {
              ...(search.trim() ? { search: search.trim() } : {}),
              ...(statusFilter ? { status: statusFilter as VehicleStatus } : {}),
              ...(typeFilter ? { vehicleType: typeFilter } : {}),
              page,
              limit: 20,
            },
            controller.signal,
          ),
          listAdminDrivers({ limit: 100 }, controller.signal).catch(() => null),
        ]);
        if (!active) return;
        setVehicles(vRes.items);
        setTotal(vRes.total);
        setTotalPages(vRes.totalPages);
        if (dRes) setDrivers(dRes.items);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل قائمة المركبات'));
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

  const openCreateModal = () => {
    setEditingVehicle(null);
    setPlateNumber('');
    setFleetCode('');
    setMake('Toyota');
    setModel('HiAce');
    setModelYear('2024');
    setColor('أبيض');
    setVehicleType('MICROBUS');
    setSeatCapacity('14');
    setVehicleStatus(VehicleStatus.ACTIVE);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (v: AdminVehicleDto) => {
    setEditingVehicle(v);
    setPlateNumber(v.plateNumber);
    setFleetCode(v.fleetCode);
    setMake(v.make);
    setModel(v.model);
    setModelYear(v.modelYear ? String(v.modelYear) : '');
    setColor(v.color ?? '');
    setVehicleType(v.vehicleType);
    setSeatCapacity(String(v.seatCapacity));
    setVehicleStatus(v.status);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveVehicle = async () => {
    const cleanPlate = plateNumber.trim();
    const cleanFleet = fleetCode.trim();
    const cleanMake = make.trim();
    const cleanModel = model.trim();
    const cap = Number.parseInt(seatCapacity, 10);

    if (cleanPlate.length < 2 || cleanFleet.length < 2 || !cleanMake || !cleanModel) {
      setFormError('يرجى استيفاء رقم اللوحة وكود الأسطول والشركة والموديل');
      return;
    }
    if (!Number.isFinite(cap) || cap < 1 || cap > 100) {
      setFormError('سعة المقاعد يجب أن تكون بين 1 و 100');
      return;
    }

    const parsedYear = modelYear.trim() ? Number.parseInt(modelYear.trim(), 10) : null;
    setFormBusy(true);
    setFormError(null);
    setFeedback(null);

    try {
      if (editingVehicle) {
        await updateAdminVehicle(editingVehicle.id, {
          plateNumber: cleanPlate,
          fleetCode: cleanFleet,
          make: cleanMake,
          model: cleanModel,
          modelYear: parsedYear,
          color: color.trim() || null,
          vehicleType: vehicleType.trim(),
          seatCapacity: cap,
          status: vehicleStatus,
        });
        setFeedback({ type: 'success', message: 'تم تحديث بيانات المركبة بنجاح' });
      } else {
        await createAdminVehicle({
          plateNumber: cleanPlate,
          fleetCode: cleanFleet,
          make: cleanMake,
          model: cleanModel,
          modelYear: parsedYear,
          color: color.trim() || null,
          vehicleType: vehicleType.trim(),
          seatCapacity: cap,
          status: vehicleStatus === VehicleStatus.MAINTENANCE ? 'MAINTENANCE' : 'ACTIVE',
        });
        setFeedback({ type: 'success', message: 'تمت إضافة المركبة بنجاح' });
      }
      setFormOpen(false);
      reload();
    } catch (err) {
      setFormError(resolveAdminErrorMessage(err, 'تعذر حفظ بيانات المركبة'));
    } finally {
      setFormBusy(false);
    }
  };

  const openAssignModal = (v: AdminVehicleDto) => {
    setAssignTarget(v);
    setAssignDriverId(v.currentAssignment?.driverId ?? drivers[0]?.id ?? '');
    setAssignNotes('');
    setAssignError(null);
  };

  const handleAssignSubmit = async () => {
    if (!assignTarget || !assignDriverId) return;
    setAssignBusy(true);
    setAssignError(null);
    setFeedback(null);
    try {
      await assignDriverToVehicle(assignTarget.id, {
        driverId: assignDriverId,
        notes: assignNotes.trim() || null,
      });
      setAssignTarget(null);
      setAssignError(null);
      setFeedback({ type: 'success', message: 'تم تعيين السائق للمركبة بنجاح' });
      reload();
    } catch (err) {
      setAssignError(resolveAdminErrorMessage(err, 'تعذر تعيين السائق للمركبة'));
    } finally {
      setAssignBusy(false);
    }
  };

  const openUnassignConfirm = (v: AdminVehicleDto) => {
    setUnassignError(null);
    setUnassignTarget(v);
  };

  const handleUnassignConfirm = async () => {
    if (!unassignTarget) return;
    setUnassignBusy(true);
    setUnassignError(null);
    setFeedback(null);
    try {
      await unassignDriverFromVehicle(unassignTarget.id, { reason: 'إلغاء تعيين من الإدارة' });
      setUnassignTarget(null);
      setUnassignError(null);
      setFeedback({ type: 'success', message: 'تم إنهاء تعيين السائق عن المركبة' });
      reload();
    } catch (err) {
      setUnassignError(resolveAdminErrorMessage(err, 'تعذر إلغاء تعيين السائق'));
    } finally {
      setUnassignBusy(false);
    }
  };

  const openArchiveConfirm = (v: AdminVehicleDto) => {
    setArchiveError(null);
    setArchiveTarget(v);
  };

  const handleArchiveConfirm = async () => {
    if (!archiveTarget) return;
    setArchiveBusy(true);
    setArchiveError(null);
    setFeedback(null);
    try {
      await updateAdminVehicle(archiveTarget.id, {
        status: VehicleStatus.ARCHIVED,
        reason: 'أرشفة المركبة من لوحة الإدارة',
      });
      setArchiveTarget(null);
      setArchiveError(null);
      setFeedback({ type: 'success', message: 'تمت أرشفة المركبة بنجاح' });
      reload();
    } catch (err) {
      setArchiveError(resolveAdminErrorMessage(err, 'تعذر أرشفة المركبة'));
    } finally {
      setArchiveBusy(false);
    }
  };

  const openHistoryModal = async (v: AdminVehicleDto) => {
    const seq = ++historySeqRef.current;
    setHistoryTarget(v);
    setAssignments([]);
    setHistoryError(null);
    setHistoryLoading(true);
    try {
      const res = await listVehicleAssignments(v.id, { limit: 50 });
      if (historySeqRef.current !== seq) return;
      setAssignments(res.items);
    } catch (err) {
      if (historySeqRef.current !== seq) return;
      setHistoryError(resolveAdminErrorMessage(err, 'تعذر تحميل سجل التعيينات'));
    } finally {
      if (historySeqRef.current === seq) {
        setHistoryLoading(false);
      }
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
          setTypeFilter('');
          setPage(1);
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
        actions={
          <Button variant="primary" size="md" onClick={openCreateModal}>
            <DirectionalIcon icon={Plus} size={18} />
            <span>إضافة مركبة</span>
          </Button>
        }
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="veh-search" className="text-sm font-medium text-primary">
            بحث باللوحة أو كود الأسطول
          </label>
          <input
            id="veh-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="اللوحة أو الكود"
            className="sf-input px-3 text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="veh-status" className="text-sm font-medium text-primary">
            الحالة
          </label>
          <select
            id="veh-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            {Object.values(VehicleStatus).map((st) => (
              <option key={st} value={st}>
                {VEHICLE_STATUS_META[st].labelAr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="veh-type" className="text-sm font-medium text-primary">
            النوع
          </label>
          <select
            id="veh-type"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">جميع الأنواع</option>
            {Object.entries(VEHICLE_TYPE_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ تحميل المركبات" />
      ) : error ? (
        <ErrorState title="تعذر تحميل المركبات" description={error} onRetry={reload} />
      ) : (
        <>
          <ResponsiveDataView
            caption="سجل مركبات الأسطول"
            getRowKey={(row) => row.id}
            rows={vehicles}
            columns={[
              {
                key: 'plate',
                header: 'المركبة',
                primary: true,
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <Bdi mono className="font-semibold text-primary">
                      {row.plateNumber}
                    </Bdi>
                    <span className="text-[13px] text-secondary">
                      <Bdi ltr mono>
                        {row.fleetCode}
                      </Bdi>{' '}
                      · {row.make} {row.model}
                    </span>
                  </div>
                ),
              },
              {
                key: 'type',
                header: 'النوع والسعة',
                render: (row) => (
                  <span>
                    {VEHICLE_TYPE_LABELS[row.vehicleType] ?? row.vehicleType} —{' '}
                    <Bdi mono>{row.seatCapacity}</Bdi> مقعد
                  </span>
                ),
              },
              {
                key: 'driver',
                header: 'السائق المعين',
                render: (row) =>
                  row.currentAssignment?.driver ? (
                    <div className="flex flex-col gap-0.5 text-[13px]">
                      <span className="font-medium text-primary">
                        <Bdi>{row.currentAssignment.driver.user.fullName}</Bdi>
                      </span>
                      <Bdi ltr mono className="text-muted">
                        {row.currentAssignment.driver.user.phone}
                      </Bdi>
                    </div>
                  ) : (
                    <span className="text-[13px] text-muted">غير معين</span>
                  ),
              },
              {
                key: 'gps',
                header: 'موقع المركبة',
                render: (row) => (
                  <FreshnessBadge
                    freshness={row.locationFreshness}
                    recordedAt={row.lastGpsRecordedAt}
                    positionSource={row.positionSource}
                    manualZoneNameAr={row.manualZoneNameAr}
                    telemetryMode={row.telemetryMode}
                  />
                ),
              },
              {
                key: 'status',
                header: 'الحالة',
                render: (row) => {
                  const meta = VEHICLE_STATUS_META[row.status];
                  return <AdminBadge label={meta.labelAr} bgToken={meta.bgToken} fgToken={meta.fgToken} />;
                },
              },
            ]}
            emptyState={
              <EmptyState
                title="لا توجد مركبات مطابقة"
                description="أضف مركبة جديدة أو عدّل شروط البحث"
                actionLabel="إضافة مركبة"
                onAction={openCreateModal}
              />
            }
            renderRowActions={(row) => (
              <>
                <Button size="sm" variant="outline" onClick={() => openEditModal(row)}>
                  تعديل
                </Button>
                {row.status !== VehicleStatus.ARCHIVED ? (
                  <Button size="sm" variant="secondary" onClick={() => openManualPinModal(row)}>
                    <DirectionalIcon icon={MapPin} size={15} />
                    <span>تحديد الموقع اليدوي</span>
                  </Button>
                ) : null}
                {row.status !== VehicleStatus.ARCHIVED ? (
                  row.currentAssignment ? (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => openAssignModal(row)}>
                        تغيير السائق
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => openUnassignConfirm(row)}>
                        إلغاء التعيين
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="primary" onClick={() => openAssignModal(row)}>
                      تعيين سائق
                    </Button>
                  )
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => void openHistoryModal(row)}>
                  سجل التعيينات
                </Button>
                {row.status !== VehicleStatus.ARCHIVED ? (
                  <Button size="sm" variant="danger" onClick={() => openArchiveConfirm(row)}>
                    أرشفة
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
        open={formOpen}
        title={editingVehicle ? 'تعديل بيانات المركبة' : 'إضافة مركبة جديدة'}
        submitLabel={editingVehicle ? 'حفظ التعديلات' : 'إضافة المركبة'}
        loading={formBusy}
        onSubmit={handleSaveVehicle}
        onClose={() => setFormOpen(false)}
      >
        {formError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {formError}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="v-plate" className="text-sm font-medium text-primary">
              رقم اللوحة
            </label>
            <input
              id="v-plate"
              type="text"
              required
              value={plateNumber}
              onChange={(e) => setPlateNumber(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="v-fleet" className="text-sm font-medium text-primary">
              كود الأسطول
            </label>
            <input
              id="v-fleet"
              type="text"
              dir="ltr"
              required
              value={fleetCode}
              onChange={(e) => setFleetCode(e.target.value)}
              className="sf-input px-3 font-mono text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="v-make" className="text-sm font-medium text-primary">
              الشركة المصنعة
            </label>
            <input
              id="v-make"
              type="text"
              required
              value={make}
              onChange={(e) => setMake(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="v-model" className="text-sm font-medium text-primary">
              الموديل
            </label>
            <input
              id="v-model"
              type="text"
              required
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="v-type" className="text-sm font-medium text-primary">
              نوع المركبة
            </label>
            <select
              id="v-type"
              value={vehicleType}
              onChange={(e) => setVehicleType(e.target.value)}
              className="sf-input px-3 text-base"
            >
              {Object.entries(VEHICLE_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="v-seats" className="text-sm font-medium text-primary">
              سعة المقاعد
            </label>
            <input
              id="v-seats"
              type="text"
              inputMode="numeric"
              dir="ltr"
              required
              value={seatCapacity}
              onChange={(e) => setSeatCapacity(e.target.value.replace(/\D/g, ''))}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="v-year" className="text-sm font-medium text-primary">
              سنة الصنع
            </label>
            <input
              id="v-year"
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={modelYear}
              onChange={(e) => setModelYear(e.target.value.replace(/\D/g, ''))}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="v-color" className="text-sm font-medium text-primary">
              اللون
            </label>
            <input
              id="v-color"
              type="text"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="v-status" className="text-sm font-medium text-primary">
              الحالة التشغيلية
            </label>
            <select
              id="v-status"
              value={vehicleStatus}
              onChange={(e) => setVehicleStatus(e.target.value as VehicleStatus)}
              className="sf-input px-3 text-base"
            >
              <option value={VehicleStatus.ACTIVE}>نشطة</option>
              <option value={VehicleStatus.MAINTENANCE}>في الصيانة</option>
              {editingVehicle ? <option value={VehicleStatus.ARCHIVED}>مؤرشفة</option> : null}
            </select>
          </div>
        </div>
      </AdminFormDialog>

      <AdminFormDialog
        open={Boolean(assignTarget)}
        title="تعيين سائق للمركبة"
        description={assignTarget ? `${assignTarget.plateNumber} (${assignTarget.fleetCode})` : undefined}
        submitLabel="تأكيد التعيين"
        loading={assignBusy}
        onSubmit={handleAssignSubmit}
        onClose={() => {
          setAssignTarget(null);
          setAssignError(null);
        }}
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
          <label htmlFor="assign-v-driver" className="text-sm font-medium text-primary">
            اختر السائق
          </label>
          <select
            id="assign-v-driver"
            value={assignDriverId}
            onChange={(e) => {
              setAssignDriverId(e.target.value);
              if (assignError) setAssignError(null);
            }}
            className="sf-input px-3 text-base"
          >
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.user.fullName} — {d.licenseNumber}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="assign-v-notes" className="text-sm font-medium text-primary">
            ملاحظات التعيين
          </label>
          <input
            id="assign-v-notes"
            type="text"
            value={assignNotes}
            onChange={(e) => setAssignNotes(e.target.value)}
            className="sf-input px-3 text-base"
          />
        </div>
      </AdminFormDialog>

      <ConfirmDialog
        open={Boolean(unassignTarget)}
        title="إلغاء تعيين السائق"
        description={
          unassignTarget
            ? `سيتم فك ارتباط السائق الحالي عن المركبة ${unassignTarget.plateNumber}.`
            : undefined
        }
        error={unassignError}
        confirmLabel="تأكيد إلغاء التعيين"
        variant="signal"
        loading={unassignBusy}
        onConfirm={handleUnassignConfirm}
        onCancel={() => {
          setUnassignTarget(null);
          setUnassignError(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="أرشفة المركبة"
        description={
          archiveTarget
            ? `سيتم إيقاف المركبة ${archiveTarget.plateNumber} وأرشفتها وإغلاق أي تعيين حالي لها.`
            : undefined
        }
        error={archiveError}
        confirmLabel="تأكيد الأرشفة"
        variant="danger"
        loading={archiveBusy}
        onConfirm={handleArchiveConfirm}
        onCancel={() => {
          setArchiveTarget(null);
          setArchiveError(null);
        }}
      />

      <AdminFormDialog
        open={Boolean(historyTarget)}
        title="سجل تعيينات المركبة"
        description={historyTarget ? `${historyTarget.plateNumber} (${historyTarget.fleetCode})` : undefined}
        hideFooter
        onClose={() => {
          historySeqRef.current += 1;
          setHistoryTarget(null);
          setHistoryError(null);
        }}
      >
        {historyLoading ? (
          <SkeletonBlock variant="text" lines={3} />
        ) : historyError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {historyError}
          </div>
        ) : assignments.length === 0 ? (
          <p className="text-sm text-secondary">لا توجد تعيينات سابقة لهذه المركبة</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {assignments.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-hairline bg-canvas p-3"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="font-semibold text-primary">
                    <Bdi>{item.driver?.user?.fullName ?? item.driverId}</Bdi>
                  </span>
                  {item.notes ? <span className="text-[13px] text-secondary">{item.notes}</span> : null}
                </div>
                <div className="text-end text-[13px] text-muted">
                  <div>
                    من: <Bdi ltr mono>{formatCairoDateTime(item.assignedAt, 'ar-EG')}</Bdi>
                  </div>
                  <div>
                    {item.isCurrent ? (
                      <span className="font-medium text-status-positive">التعيين الحالي</span>
                    ) : item.unassignedAt ? (
                      <>
                        إلى: <Bdi ltr mono>{formatCairoDateTime(item.unassignedAt, 'ar-EG')}</Bdi>
                      </>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </AdminFormDialog>

      <AdminFormDialog
        open={Boolean(pinTarget)}
        title="تحديد الموقع اليدوي للمركبة"
        description={pinTarget ? `${pinTarget.plateNumber} (${pinTarget.fleetCode})` : undefined}
        submitLabel="حفظ الموقع اليدوي"
        loading={pinBusy}
        onSubmit={handleSaveManualPin}
        onClose={() => {
          setPinTarget(null);
          setPinError(null);
        }}
      >
        {pinError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {pinError}
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium text-secondary">محطات القاهرة السريعة</span>
          <div className="flex flex-wrap gap-1.5">
            {CAIRO_HUB_PRESETS.map((hub) => (
              <button
                key={hub.code}
                type="button"
                onClick={() => applyPinPreset(hub)}
                className={cn(
                  'inline-flex min-h-[44px] items-center rounded-control border px-2.5 text-[13px] font-medium transition-colors duration-fast ease-standard',
                  pinZoneNameAr === hub.nameAr
                    ? 'border-accent-primary bg-accent-primary text-accent-primary-fg'
                    : 'border-hairline bg-raised text-primary hover:bg-card',
                )}
              >
                {hub.nameAr}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="v-pin-lat" className="mb-1 block text-sm font-medium text-primary">
              خط العرض
            </label>
            <input
              id="v-pin-lat"
              type="number"
              step="any"
              dir="ltr"
              value={pinLatitude}
              onChange={(e) => setPinLatitude(e.target.value)}
              placeholder="30.0561"
              className="sf-input w-full px-3 text-base font-mono tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="v-pin-lng" className="mb-1 block text-sm font-medium text-primary">
              خط الطول
            </label>
            <input
              id="v-pin-lng"
              type="number"
              step="any"
              dir="ltr"
              value={pinLongitude}
              onChange={(e) => setPinLongitude(e.target.value)}
              placeholder="31.3301"
              className="sf-input w-full px-3 text-base font-mono tabular-nums"
            />
          </div>
        </div>

        <div>
          <label htmlFor="v-pin-zone" className="mb-1 block text-sm font-medium text-primary">
            اسم المنطقة / المحطة
          </label>
          <input
            id="v-pin-zone"
            type="text"
            value={pinZoneNameAr}
            onChange={(e) => setPinZoneNameAr(e.target.value)}
            placeholder="مثال: مدينة نصر / المعادي"
            className="sf-input w-full px-3 text-base"
          />
        </div>

        <div>
          <label htmlFor="v-pin-notes" className="mb-1 block text-sm font-medium text-primary">
            ملاحظات (اختياري)
          </label>
          <input
            id="v-pin-notes"
            type="text"
            value={pinNotes}
            onChange={(e) => setPinNotes(e.target.value)}
            placeholder="سبب التحديث اليدوي"
            className="sf-input w-full px-3 text-base"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-primary">
            <input
              type="checkbox"
              checked={pinDispatchEnabled}
              onChange={(e) => setPinDispatchEnabled(e.target.checked)}
              className="h-4 w-4 accent-[#0D6B4F]"
            />
            <span>السماح بالتوجيه اليدوي لهذه المركبة</span>
          </label>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-primary">
            <input
              type="checkbox"
              checked={pinMarkActive}
              onChange={(e) => setPinMarkActive(e.target.checked)}
              className="h-4 w-4 accent-[#0D6B4F]"
            />
            <span>تفعيل المركبة كمتاحة للتشغيل الآن</span>
          </label>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-control border border-hairline bg-canvas px-3 py-2">
          <span className="text-[13px] text-secondary">إزالة الإحداثيات اليدوية الحالية</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pinBusy}
            onClick={() => void handleClearManualPin()}
          >
            مسح الموقع
          </Button>
        </div>
      </AdminFormDialog>
    </div>
  );
}

export function AdminVehiclesClient() {
  return (
    <AdminShellBoundary>
      <AdminVehiclesContent />
    </AdminShellBoundary>
  );
}
