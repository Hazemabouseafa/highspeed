'use client';

import { formatEgpCurrency } from '@smart-fleet/shared';
import { CalendarPlus, Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  Bdi,
  Button,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  ResponsiveDataView,
  SkeletonBlock,
} from '@/components/primitives';
import { ConfirmDialog } from '@/components/ui';
import {
  archiveAdminRoute,
  createAdminRoute,
  generateTripsForRoute,
  isAdminAbortError,
  listAdminDrivers,
  listAdminRoutes,
  listAdminVehicles,
  resolveAdminErrorMessage,
  updateAdminRoute,
  WEEKDAY_OPTIONS,
  type AdminRouteDto,
  type AdminVehicleDto,
} from '@/lib/admin-api';
import type { DriverDto } from '@/lib/driver-api';
import { AdminShellBoundary } from './AdminShell';
import {
  AdminBadge,
  AdminFeedbackBanner,
  AdminFilterBar,
  AdminFormDialog,
  AdminPagination,
} from './AdminUI';

function AdminRoutesContent() {
  const [routes, setRoutes] = useState<AdminRouteDto[]>([]);
  const [vehicles, setVehicles] = useState<AdminVehicleDto[]>([]);
  const [drivers, setDrivers] = useState<DriverDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [search, setSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  // Create / Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingRoute, setEditingRoute] = useState<AdminRouteDto | null>(null);
  const [code, setCode] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [originNameAr, setOriginNameAr] = useState('');
  const [originLat, setOriginLat] = useState('29.9602');
  const [originLng, setOriginLng] = useState('31.2569');
  const [destinationNameAr, setDestinationNameAr] = useState('');
  const [destinationLat, setDestinationLat] = useState('30.0074');
  const [destinationLng, setDestinationLng] = useState('31.4913');
  const [estimatedDurationMinutes, setEstimatedDurationMinutes] = useState('');
  const [seatPrice, setSeatPrice] = useState('85.00');
  const [fullVehiclePrice, setFullVehiclePrice] = useState('720.00');
  const [defaultSeatCapacity, setDefaultSeatCapacity] = useState('14');
  const [scheduleDays, setScheduleDays] = useState<number[]>([0, 1, 2, 3, 4]);
  const [departureTimesText, setDepartureTimesText] = useState('08:00, 14:00');
  const [defaultVehicleId, setDefaultVehicleId] = useState('');
  const [defaultDriverId, setDefaultDriverId] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);

  // Archive confirm
  const [archiveTarget, setArchiveTarget] = useState<AdminRouteDto | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  // Generate trips dialog
  const [genTarget, setGenTarget] = useState<AdminRouteDto | null>(null);
  const [genFromDate, setGenFromDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [genDays, setGenDays] = useState('7');
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [rRes, vRes, dRes] = await Promise.all([
          listAdminRoutes(
            {
              ...(search.trim() ? { search: search.trim() } : {}),
              ...(activeFilter === 'true'
                ? { isActive: true }
                : activeFilter === 'false'
                  ? { isActive: false }
                  : {}),
              page,
              limit: 20,
            },
            controller.signal,
          ),
          listAdminVehicles({ limit: 100 }, controller.signal).catch(() => null),
          listAdminDrivers({ limit: 100 }, controller.signal).catch(() => null),
        ]);
        if (!active) return;
        setRoutes(rRes.items);
        setTotal(rRes.total);
        setTotalPages(rRes.totalPages);
        if (vRes) setVehicles(vRes.items);
        if (dRes) setDrivers(dRes.items);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل الخطوط الثابتة'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [activeFilter, page, reloadNonce, search]);

  const openCreate = () => {
    setEditingRoute(null);
    setCode('');
    setNameAr('');
    setNameEn('');
    setOriginNameAr('');
    setOriginLat('29.9602');
    setOriginLng('31.2569');
    setDestinationNameAr('');
    setDestinationLat('30.0074');
    setDestinationLng('31.4913');
    setEstimatedDurationMinutes('');
    setSeatPrice('85.00');
    setFullVehiclePrice('720.00');
    setDefaultSeatCapacity('14');
    setScheduleDays([0, 1, 2, 3, 4]);
    setDepartureTimesText('08:00, 14:00');
    setDefaultVehicleId('');
    setDefaultDriverId('');
    setIsActive(true);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (r: AdminRouteDto) => {
    setEditingRoute(r);
    setCode(r.code);
    setNameAr(r.nameAr);
    setNameEn(r.nameEn ?? '');
    setOriginNameAr(r.originNameAr);
    setOriginLat(String(r.originLat));
    setOriginLng(String(r.originLng));
    setDestinationNameAr(r.destinationNameAr);
    setDestinationLat(String(r.destinationLat));
    setDestinationLng(String(r.destinationLng));
    setEstimatedDurationMinutes(
      r.estimatedDurationMinutes !== null && r.estimatedDurationMinutes !== undefined
        ? String(r.estimatedDurationMinutes)
        : '',
    );
    setSeatPrice(r.seatPrice);
    setFullVehiclePrice(r.fullVehiclePrice);
    setDefaultSeatCapacity(String(r.defaultSeatCapacity));
    setScheduleDays(r.scheduleDays);
    setDepartureTimesText(r.departureTimes.join(', '));
    setDefaultVehicleId(r.defaultVehicleId ?? '');
    setDefaultDriverId(r.defaultDriverId ?? '');
    setIsActive(r.isActive);
    setFormError(null);
    setFormOpen(true);
  };

  const toggleScheduleDay = (day: number) => {
    setScheduleDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  };

  const handleSaveRoute = async () => {
    const times = departureTimesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (!code.trim() || !nameAr.trim() || !originNameAr.trim() || !destinationNameAr.trim()) {
      setFormError('يرجى إدخال كود المسار والاسم ونقطتي البداية والنهاية');
      return;
    }
    if (times.some((t) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) {
      setFormError('أوقات المغادرة يجب أن تكون بصيغة 24 ساعة مثل 08:00, 14:30');
      return;
    }

    const cleanDuration = estimatedDurationMinutes.trim();
    let parsedDurationMinutes: number | null = null;
    if (cleanDuration !== '') {
      const parsedDuration = Number.parseInt(cleanDuration, 10);
      if (!Number.isFinite(parsedDuration) || parsedDuration < 1 || parsedDuration > 10_080) {
        setFormError('المدة التقديرية يجب أن تكون بين 1 و 10080 دقيقة');
        return;
      }
      parsedDurationMinutes = parsedDuration;
    }

    const parsedCap = Number.parseInt(defaultSeatCapacity, 10);
    if (!Number.isFinite(parsedCap) || parsedCap < 1 || parsedCap > 100) {
      setFormError('سعة المقاعد الافتراضية يجب أن تكون بين 1 و 100');
      return;
    }

    const payload = {
      code: code.trim(),
      nameAr: nameAr.trim(),
      nameEn: nameEn.trim() || null,
      originNameAr: originNameAr.trim(),
      originLat: Number(originLat),
      originLng: Number(originLng),
      destinationNameAr: destinationNameAr.trim(),
      destinationLat: Number(destinationLat),
      destinationLng: Number(destinationLng),
      estimatedDurationMinutes: parsedDurationMinutes,
      seatPrice: seatPrice.trim(),
      fullVehiclePrice: fullVehiclePrice.trim(),
      defaultSeatCapacity: parsedCap,
      scheduleDays,
      departureTimes: Array.from(new Set(times)),
      defaultVehicleId: defaultVehicleId || null,
      defaultDriverId: defaultDriverId || null,
      isActive,
    };

    setFormBusy(true);
    setFormError(null);
    setFeedback(null);

    try {
      if (editingRoute) {
        await updateAdminRoute(editingRoute.id, payload);
        setFeedback({ type: 'success', message: 'تم تحديث الخط الثابت بنجاح' });
      } else {
        await createAdminRoute(payload);
        setFeedback({ type: 'success', message: 'تم إنشاء الخط الثابت بنجاح' });
      }
      setFormOpen(false);
      reload();
    } catch (err) {
      setFormError(resolveAdminErrorMessage(err, 'تعذر حفظ الخط الثابت'));
    } finally {
      setFormBusy(false);
    }
  };

  const openArchiveConfirm = (r: AdminRouteDto) => {
    setArchiveError(null);
    setArchiveTarget(r);
  };

  const handleArchiveConfirm = async () => {
    if (!archiveTarget) return;
    setArchiveBusy(true);
    setArchiveError(null);
    setFeedback(null);
    try {
      await archiveAdminRoute(archiveTarget.id, 'أرشفة الخط من الإدارة');
      setArchiveTarget(null);
      setArchiveError(null);
      setFeedback({ type: 'success', message: 'تمت أرشفة الخط الثابت' });
      reload();
    } catch (err) {
      setArchiveError(resolveAdminErrorMessage(err, 'تعذر أرشفة الخط'));
    } finally {
      setArchiveBusy(false);
    }
  };

  const handleGenerateTrips = async () => {
    if (!genTarget) return;
    const daysNum = Number.parseInt(genDays, 10);
    if (!genFromDate || !Number.isFinite(daysNum) || daysNum < 1 || daysNum > 31) {
      setGenError('يرجى إدخال تاريخ بداية صحيح وعدد أيام بين 1 و 31');
      return;
    }

    setGenBusy(true);
    setGenError(null);
    setFeedback(null);
    try {
      const res = await generateTripsForRoute(genTarget.id, {
        fromDate: genFromDate,
        days: daysNum,
      });
      setGenTarget(null);
      setFeedback({
        type: 'success',
        message: `تم توليد ${res.created} رحلة جديدة (تم تخطي ${res.skipped} رحلة موجودة مسبقاً)`,
      });
    } catch (err) {
      setGenError(resolveAdminErrorMessage(err, 'تعذر توليد الرحلات'));
    } finally {
      setGenBusy(false);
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
          setActiveFilter('');
          setPage(1);
          reload();
        }}
        onRefresh={reload}
        refreshing={loading}
        actions={
          <Button variant="primary" size="md" onClick={openCreate}>
            <DirectionalIcon icon={Plus} size={18} />
            <span>إضافة خط ثابت</span>
          </Button>
        }
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="routes-search" className="text-sm font-medium text-primary">
            بحث باسم الخط أو الكود
          </label>
          <input
            id="routes-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="الاسم أو الكود"
            className="sf-input px-3 text-base"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="routes-active" className="text-sm font-medium text-primary">
            الحالة
          </label>
          <select
            id="routes-active"
            value={activeFilter}
            onChange={(e) => {
              setActiveFilter(e.target.value);
              setPage(1);
            }}
            className="sf-input px-3 text-base"
          >
            <option value="">الكل</option>
            <option value="true">نشط</option>
            <option value="false">غير نشط</option>
          </select>
        </div>
      </AdminFilterBar>

      {loading ? (
        <SkeletonBlock variant="card" label="جارٍ تحميل الخطوط الثابتة" />
      ) : error ? (
        <ErrorState title="تعذر تحميل الخطوط الثابتة" description={error} onRetry={reload} />
      ) : (
        <>
          <ResponsiveDataView
            caption="الخطوط الثابتة وجداول التشغيل"
            getRowKey={(row) => row.id}
            rows={routes}
            columns={[
              {
                key: 'name',
                header: 'الخط الثابت',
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
                key: 'times',
                header: 'أوقات المغادرة',
                render: (row) => (
                  <Bdi ltr mono className="text-[13px]">
                    {row.departureTimes.join(' · ') || '—'}
                  </Bdi>
                ),
              },
              {
                key: 'seatPrice',
                header: 'سعر المقعد',
                numeric: true,
                render: (row) => <Bdi mono>{formatEgpCurrency(row.seatPrice, 'ar-EG')}</Bdi>,
              },
              {
                key: 'fullPrice',
                header: 'سعر المركبة',
                numeric: true,
                render: (row) => <Bdi mono>{formatEgpCurrency(row.fullVehiclePrice, 'ar-EG')}</Bdi>,
              },
              {
                key: 'status',
                header: 'الحالة',
                render: (row) => (
                  <AdminBadge
                    label={row.archivedAt ? 'مؤرشف' : row.isActive ? 'نشط' : 'متوقف'}
                    bgToken={
                      row.archivedAt
                        ? '--status-unknown-bg'
                        : row.isActive
                          ? '--status-positive-bg'
                          : '--status-warning-bg'
                    }
                    fgToken={
                      row.archivedAt
                        ? '--status-unknown'
                        : row.isActive
                          ? '--status-positive'
                          : '--status-warning'
                    }
                  />
                ),
              },
            ]}
            emptyState={
              <EmptyState
                title="لا توجد خطوط ثابتة"
                description="أضف مساراً ثابتاً وحدد أيام وأوقات التشغيل"
                actionLabel="إضافة خط ثابت"
                onAction={openCreate}
              />
            }
            renderRowActions={(row) => (
              <>
                <Button size="sm" variant="outline" onClick={() => openEdit(row)}>
                  تعديل
                </Button>
                {!row.archivedAt ? (
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setGenTarget(row);
                        setGenError(null);
                      }}
                    >
                      <DirectionalIcon icon={CalendarPlus} size={16} />
                      <span>توليد رحلات</span>
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => openArchiveConfirm(row)}>
                      أرشفة
                    </Button>
                  </>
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
        title={editingRoute ? 'تعديل الخط الثابت' : 'إضافة خط ثابت جديد'}
        submitLabel={editingRoute ? 'حفظ التعديلات' : 'إنشاء الخط'}
        loading={formBusy}
        maxWidthClassName="w-[min(44rem,calc(100vw-2rem))]"
        onSubmit={handleSaveRoute}
        onClose={() => {
          setFormOpen(false);
          setFormError(null);
        }}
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
            <label htmlFor="rt-code" className="text-sm font-medium text-primary">
              كود الخط
            </label>
            <input
              id="rt-code"
              type="text"
              dir="ltr"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="sf-input px-3 font-mono text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-name-ar" className="text-sm font-medium text-primary">
              الاسم بالعربية
            </label>
            <input
              id="rt-name-ar"
              type="text"
              required
              value={nameAr}
              onChange={(e) => setNameAr(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-name-en" className="text-sm font-medium text-primary">
              الاسم بالإنجليزية (اختياري)
            </label>
            <input
              id="rt-name-en"
              type="text"
              dir="ltr"
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-duration-min" className="text-sm font-medium text-primary">
              المدة التقديرية (بالدقائق)
            </label>
            <input
              id="rt-duration-min"
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={estimatedDurationMinutes}
              onChange={(e) => setEstimatedDurationMinutes(e.target.value.replace(/\D/g, ''))}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-origin-ar" className="text-sm font-medium text-primary">
              اسم نقطة الانطلاق
            </label>
            <input
              id="rt-origin-ar"
              type="text"
              required
              value={originNameAr}
              onChange={(e) => setOriginNameAr(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-dest-ar" className="text-sm font-medium text-primary">
              اسم نقطة الوصول
            </label>
            <input
              id="rt-dest-ar"
              type="text"
              required
              value={destinationNameAr}
              onChange={(e) => setDestinationNameAr(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-olat" className="text-sm font-medium text-primary">
              خط عرض البداية
            </label>
            <input
              id="rt-olat"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={originLat}
              onChange={(e) => setOriginLat(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-olng" className="text-sm font-medium text-primary">
              خط طول البداية
            </label>
            <input
              id="rt-olng"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={originLng}
              onChange={(e) => setOriginLng(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-dlat" className="text-sm font-medium text-primary">
              خط عرض النهاية
            </label>
            <input
              id="rt-dlat"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={destinationLat}
              onChange={(e) => setDestinationLat(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-dlng" className="text-sm font-medium text-primary">
              خط طول النهاية
            </label>
            <input
              id="rt-dlng"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={destinationLng}
              onChange={(e) => setDestinationLng(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-seat-price" className="text-sm font-medium text-primary">
              سعر المقعد (ج.م)
            </label>
            <input
              id="rt-seat-price"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={seatPrice}
              onChange={(e) => setSeatPrice(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-full-price" className="text-sm font-medium text-primary">
              سعر المركبة كاملة (ج.م)
            </label>
            <input
              id="rt-full-price"
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={fullVehiclePrice}
              onChange={(e) => setFullVehiclePrice(e.target.value)}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-cap" className="text-sm font-medium text-primary">
              سعة المقاعد الافتراضية
            </label>
            <input
              id="rt-cap"
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={defaultSeatCapacity}
              onChange={(e) => setDefaultSeatCapacity(e.target.value.replace(/\D/g, ''))}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-times" className="text-sm font-medium text-primary">
              أوقات المغادرة (مفصولة بفاصلة)
            </label>
            <input
              id="rt-times"
              type="text"
              dir="ltr"
              value={departureTimesText}
              onChange={(e) => setDepartureTimesText(e.target.value)}
              className="sf-input px-3 font-mono text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-def-veh" className="text-sm font-medium text-primary">
              المركبة الافتراضية
            </label>
            <select
              id="rt-def-veh"
              value={defaultVehicleId}
              onChange={(e) => setDefaultVehicleId(e.target.value)}
              className="sf-input px-3 text-base"
            >
              <option value="">بدون تحديد</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} ({v.fleetCode})
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rt-def-drv" className="text-sm font-medium text-primary">
              السائق الافتراضي
            </label>
            <select
              id="rt-def-drv"
              value={defaultDriverId}
              onChange={(e) => setDefaultDriverId(e.target.value)}
              className="sf-input px-3 text-base"
            >
              <option value="">بدون تحديد</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.user.fullName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium text-primary">أيام التشغيل الأسبوعية</legend>
          <div className="flex flex-wrap gap-2">
            {WEEKDAY_OPTIONS.map((w) => (
              <label
                key={w.day}
                className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-control border border-hairline bg-raised px-3 text-sm"
              >
                <input
                  type="checkbox"
                  checked={scheduleDays.includes(w.day)}
                  onChange={() => toggleScheduleDay(w.day)}
                />
                <span>{w.labelAr}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-primary">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          <span>الخط نشط ومتاح للحجز</span>
        </label>
      </AdminFormDialog>

      <AdminFormDialog
        open={Boolean(genTarget)}
        title="توليد رحلات مجدولة"
        description={genTarget ? `المسار: ${genTarget.nameAr}` : undefined}
        submitLabel="توليد الرحلات"
        loading={genBusy}
        onSubmit={handleGenerateTrips}
        onClose={() => {
          setGenTarget(null);
          setGenError(null);
        }}
      >
        {genError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {genError}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="gen-from-date" className="text-sm font-medium text-primary">
              تاريخ البداية (القاهرة)
            </label>
            <input
              id="gen-from-date"
              type="date"
              dir="ltr"
              required
              value={genFromDate}
              onChange={(e) => setGenFromDate(e.target.value)}
              className="sf-input px-3 font-mono text-base"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="gen-days" className="text-sm font-medium text-primary">
              عدد الأيام (1 إلى 31)
            </label>
            <input
              id="gen-days"
              type="text"
              inputMode="numeric"
              dir="ltr"
              required
              value={genDays}
              onChange={(e) => setGenDays(e.target.value.replace(/\D/g, ''))}
              className="sf-input px-3 font-mono text-base tabular-nums"
            />
          </div>
        </div>
      </AdminFormDialog>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="أرشفة الخط الثابت"
        description={
          archiveTarget
            ? `سيتم إيقاف الخط «${archiveTarget.nameAr}» وأرشفته دون حذف الرحلات السابقة.`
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
    </div>
  );
}

export function AdminRoutesClient() {
  return (
    <AdminShellBoundary>
      <AdminRoutesContent />
    </AdminShellBoundary>
  );
}
