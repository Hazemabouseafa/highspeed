'use client';

import {
  formatCairoDateTime,
  LocationFreshness,
} from '@smart-fleet/shared';
import { Plus, Radio } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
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
import {
  createGpsDevice,
  getVehicleGpsHistory,
  isAdminAbortError,
  listAdminVehicles,
  listGpsDevices,
  resolveAdminErrorMessage,
  triggerGpsPollNow,
  updateGpsDevice,
  type AdminVehicleDto,
  type GpsDeviceDto,
  type GpsPositionDto,
} from '@/lib/admin-api';
import { AdminShellBoundary, useAdminPortal } from './AdminShell';
import {
  AdminBadge,
  AdminFeedbackBanner,
  AdminFormDialog,
  AdminKpiGrid,
  AdminStatCard,
} from './AdminUI';

function AdminGpsIntegrationContent() {
  const {
    gpsHealth: health,
    gpsHealthLoading,
    gpsHealthError,
    refreshShellPulse,
  } = useAdminPortal();
  const [devices, setDevices] = useState<GpsDeviceDto[]>([]);
  const [vehicles, setVehicles] = useState<AdminVehicleDto[]>([]);

  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  // Device create / edit modal
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<GpsDeviceDto | null>(null);
  const [providerKey, setProviderKey] = useState<'itrack' | 'mock'>('itrack');
  const [externalDeviceId, setExternalDeviceId] = useState('');
  const [imei, setImei] = useState('');
  const [label, setLabel] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [deviceBusy, setDeviceBusy] = useState(false);

  // History viewer state
  const [historyVehicleId, setHistoryVehicleId] = useState('');
  const [includeSpikes, setIncludeSpikes] = useState(true);
  const [historyRows, setHistoryRows] = useState<GpsPositionDto[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const reload = useCallback(() => {
    setReloadNonce((n) => n + 1);
    void refreshShellPulse();
  }, [refreshShellPulse]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [dRes, vRes] = await Promise.all([
          listGpsDevices({ limit: 100 }, controller.signal),
          listAdminVehicles({ limit: 100 }, controller.signal),
        ]);
        if (!active) return;
        setDevices(dRes.items);
        setVehicles(vRes.items);
        setHistoryVehicleId((prev) => {
          if (prev && vRes.items.some((v) => v.id === prev)) {
            return prev;
          }
          return vRes.items[0]?.id ?? '';
        });
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل حالة تكامل GPS'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadNonce]);

  useEffect(() => {
    if (!historyVehicleId) return;
    let active = true;
    const controller = new AbortController();

    async function fetchHistory() {
      await Promise.resolve();
      if (!active) return;
      setHistoryLoading(true);
      try {
        const res = await getVehicleGpsHistory(
          historyVehicleId,
          { includeSpikes, limit: 50 },
          controller.signal,
        );
        if (!active) return;
        setHistoryRows(res.items);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setFeedback({
          type: 'error',
          message: resolveAdminErrorMessage(err, 'تعذر تحميل سجل قراءات المركبة'),
        });
      } finally {
        if (active) setHistoryLoading(false);
      }
    }

    void fetchHistory();
    return () => {
      active = false;
      controller.abort();
    };
  }, [historyVehicleId, includeSpikes]);

  const handlePollNow = async () => {
    setPolling(true);
    setFeedback(null);
    try {
      const res = await triggerGpsPollNow();
      if (res.ok) {
        const ingestedCount = res.ingestion.ingested;
        const spikesCount = res.ingestion.spikesFlagged;
        setFeedback({
          type: 'success',
          message:
            spikesCount > 0
              ? `تم جلب ${res.fetchedCount} قراءة (مقبولة: ${ingestedCount} · قفزات مرفوضة: ${spikesCount})`
              : `تم جلب ${res.fetchedCount} قراءة بنجاح (مقبولة: ${ingestedCount})`,
        });
      } else {
        setFeedback({
          type: 'error',
          message: res.message || 'تعذر جلب القراءات من المزود',
        });
      }
      reload();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: resolveAdminErrorMessage(err, 'تعذر تنفيذ فحص GPS'),
      });
    } finally {
      setPolling(false);
    }
  };

  const openCreateDevice = () => {
    setEditingDevice(null);
    setProviderKey(health?.provider === 'mock' ? 'mock' : 'itrack');
    setExternalDeviceId('');
    setImei('');
    setLabel('');
    setVehicleId('');
    setIsActive(true);
    setDeviceError(null);
    setDeviceOpen(true);
  };

  const openEditDevice = (d: GpsDeviceDto) => {
    setEditingDevice(d);
    setProviderKey(d.providerKey === 'mock' ? 'mock' : 'itrack');
    setExternalDeviceId(d.externalDeviceId);
    setImei(d.imei ?? '');
    setLabel(d.label ?? '');
    setVehicleId(d.vehicleId ?? '');
    setIsActive(d.isActive);
    setDeviceError(null);
    setDeviceOpen(true);
  };

  const handleSaveDevice = async () => {
    if (!editingDevice && !externalDeviceId.trim()) {
      setDeviceError('معرف الجهاز الخارجي مطلوب');
      return;
    }

    setDeviceBusy(true);
    setDeviceError(null);
    setFeedback(null);
    try {
      if (editingDevice) {
        await updateGpsDevice(editingDevice.id, {
          imei: imei.trim() || null,
          label: label.trim() || null,
          vehicleId: vehicleId || null,
          isActive,
          reason: 'تحديث بيانات جهاز التتبع من الإدارة',
        });
        setFeedback({ type: 'success', message: 'تم تحديث بيانات جهاز التتبع' });
      } else {
        await createGpsDevice({
          providerKey,
          externalDeviceId: externalDeviceId.trim(),
          imei: imei.trim() || null,
          label: label.trim() || null,
          vehicleId: vehicleId || null,
          isActive,
        });
        setFeedback({ type: 'success', message: 'تم تسجيل جهاز التتبع بنجاح' });
      }
      setDeviceOpen(false);
      reload();
    } catch (err) {
      setDeviceError(resolveAdminErrorMessage(err, 'تعذر حفظ بيانات الجهاز'));
    } finally {
      setDeviceBusy(false);
    }
  };

  const resolvedError =
    error ??
    (!health && gpsHealthError
      ? resolveAdminErrorMessage(gpsHealthError, 'تعذر تحميل حالة تكامل GPS')
      : null);

  if (loading || (gpsHealthLoading && !health)) {
    return (
      <div className="flex flex-col gap-4">
        <SkeletonBlock variant="card" label="جارٍ تحميل تكامل GPS" />
        <SkeletonBlock variant="card" label="جارٍ تحميل سجل الأجهزة" />
      </div>
    );
  }

  if (resolvedError || !health) {
    return (
      <ErrorState
        title="تعذر تحميل تكامل GPS"
        description={resolvedError ?? 'بيانات التتبع غير متاحة'}
        onRetry={reload}
      />
    );
  }

  const isManualMode = health.provider === 'manual';

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      {isManualMode ? (
        <section
          role="status"
          aria-label="حالة التشغيل اليدوي للأسطول"
          className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-accent-primary/25 bg-accent-primary/10 p-4 text-sm"
        >
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-primary">وضع التشغيل اليدوي مفعّل</h2>
              <AdminBadge
                label="manual"
                bgToken="--status-live-bg"
                fgToken="--status-live"
              />
            </div>
            <p className="leading-[1.65] text-secondary">
              يعمل الأسطول حالياً بالاعتماد الكامل على التثبيت اليدوي من لوحة الإدارة وتسجيل موقع
              السائق بضغطة واحدة، وتظل أجهزة تتبع <Bdi ltr mono>iTrack</Bdi> اختيارية تماماً.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin/map"
              className="inline-flex min-h-[44px] items-center rounded-control border border-accent-primary bg-accent-primary px-3 text-sm font-medium text-accent-primary-fg hover:opacity-95"
            >
              فتح خريطة التثبيت اليدوي
            </Link>
            <Link
              href="/admin/vehicles"
              className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-card px-3 text-sm font-medium text-primary hover:bg-raised"
            >
              تثبيت مواقع المركبات
            </Link>
          </div>
        </section>
      ) : health.provider === 'itrack' && !health.healthy ? (
        <section
          role="status"
          aria-label="حالة اعتماد تكامل iTrack"
          className="rounded-card border border-hairline p-4 text-sm"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            color: 'var(--status-warning)',
          }}
        >
          <h2 className="text-base font-semibold">
            تكامل <Bdi ltr>iTrack</Bdi> في وضع الانتظار التعاقدي
          </h2>
          <p className="mt-1 leading-[1.65]">
            تم تجهيز محول <Bdi ltr mono>itrack</Bdi> وكاسر الدائرة (<Bdi ltr mono>{health.circuitState}</Bdi>)
            وسجل الأجهزة، وتظل طلبات البث الحية معطلة بأمان لحين استلام وثائق{' '}
            <Bdi ltr>API</Bdi> الرسمية من المورد دون استخدام أي نقاط ربط غير موثقة.
          </p>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-primary">
            صحة مزود <Bdi ltr mono>{health.provider}</Bdi>
          </h2>
          <p className="text-sm text-secondary">
            آخر مزامنة ناجحة:{' '}
            <Bdi ltr mono>
              {health.lastSuccessfulSyncAt
                ? formatCairoDateTime(health.lastSuccessfulSyncAt, 'ar-EG')
                : isManualMode
                  ? 'يعمل بدون مزامنة خارجية'
                  : 'لم تسجل'}
            </Bdi>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            size="md"
            disabled={polling || isManualMode}
            title={isManualMode ? 'السحب التلقائي متاح فقط عند تفعيل مزود GPS خارجي' : undefined}
            onClick={() => void handlePollNow()}
          >
            <DirectionalIcon icon={Radio} size={18} />
            <span>{polling ? 'جارٍ الجلب' : 'جلب القراءات الآن'}</span>
          </Button>
          <Button variant="outline" size="md" onClick={openCreateDevice}>
            <DirectionalIcon icon={Plus} size={18} />
            <span>تسجيل جهاز GPS</span>
          </Button>
        </div>
      </div>

      <AdminKpiGrid>
        <AdminStatCard
          label="حالة الدائرة (Circuit)"
          value={<Bdi ltr mono>{health.circuitState}</Bdi>}
          comparison={`أعطال متتالية: ${health.consecutiveFailures}`}
        />
        <AdminStatCard
          label="الأجهزة المسجلة"
          value={<Bdi mono>{health.devicesSummary.totalDevices}</Bdi>}
          comparison={`نشطة ${health.devicesSummary.activeDevices} · مربوطة ${health.devicesSummary.linkedDevices}`}
        />
        <AdminStatCard
          label="القدرات المفعّلة"
          value={
            <Bdi mono>
              {health.capabilities
                ? `${health.capabilities.recommendedPollIntervalSeconds} ث`
                : '—'}
            </Bdi>
          }
          comparison={
            health.capabilities
              ? `Webhooks: ${health.capabilities.supportsWebhooks ? 'نعم' : 'لا'} · Bulk: ${health.capabilities.supportsBulkPositions ? 'نعم' : 'لا'}`
              : 'غير متاح'
          }
        />
        <AdminStatCard
          label="توزيع الدقة"
          value={<Bdi mono>{health.devicesSummary.countsByFreshness.LIVE}</Bdi>}
          accent
          comparison={`متأخر ${health.devicesSummary.countsByFreshness.STALE} · غير متصل ${health.devicesSummary.countsByFreshness.OFFLINE}`}
        />
      </AdminKpiGrid>

      <ResponsiveDataView
        caption="أجهزة تتبع GPS المسجلة"
        getRowKey={(row) => row.id}
        rows={devices}
        columns={[
          {
            key: 'device',
            header: 'الجهاز',
            primary: true,
            render: (row) => (
              <div className="flex flex-col gap-0.5">
                <Bdi ltr mono className="font-semibold text-primary">
                  {row.externalDeviceId}
                </Bdi>
                <span className="text-[13px] text-secondary">{row.label ?? 'بدون مسمى'}</span>
              </div>
            ),
          },
          {
            key: 'provider',
            header: 'المزود و IMEI',
            render: (row) => (
              <div className="flex flex-col gap-0.5 text-[13px]">
                <Bdi ltr mono>{row.providerKey}</Bdi>
                <Bdi ltr mono className="text-muted">
                  {row.imei ?? '—'}
                </Bdi>
              </div>
            ),
          },
          {
            key: 'vehicle',
            header: 'المركبة المرتبطة',
            render: (row) =>
              row.vehicle ? (
                <Bdi mono>{row.vehicle.plateNumber}</Bdi>
              ) : (
                <span className="text-[13px] text-muted">غير مربوط</span>
              ),
          },
          {
            key: 'freshness',
            header: 'الحالة',
            render: (row) => (
              <FreshnessBadge
                freshness={row.lastFreshness ?? LocationFreshness.UNKNOWN}
                recordedAt={row.lastSeenAt}
              />
            ),
          },
          {
            key: 'active',
            header: 'التفعيل',
            render: (row) => (
              <AdminBadge
                label={row.isActive ? 'نشط' : 'معطل'}
                bgToken={row.isActive ? '--status-positive-bg' : '--status-unknown-bg'}
                fgToken={row.isActive ? '--status-positive' : '--status-unknown'}
              />
            ),
          },
        ]}
        emptyState={
          <EmptyState
            title="لا توجد أجهزة GPS مسجلة"
            description="سجل جهاز تتبع واربطه بالمركبة المناسبة"
            actionLabel="تسجيل جهاز GPS"
            onAction={openCreateDevice}
          />
        }
        renderRowActions={(row) => (
          <Button size="sm" variant="outline" onClick={() => openEditDevice(row)}>
            تعديل / ربط
          </Button>
        )}
      />

      <section aria-labelledby="gps-history-heading" className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3 rounded-card border border-hairline bg-card p-4 shadow-control">
          <div className="flex w-full min-w-0 flex-1 flex-col gap-1.5 sm:min-w-[220px]">
            <label htmlFor="gps-hist-vehicle" className="text-sm font-medium text-primary">
              سجل إحداثيات المركبة
            </label>
            <select
              id="gps-hist-vehicle"
              value={historyVehicleId}
              onChange={(e) => setHistoryVehicleId(e.target.value)}
              className="sf-input w-full min-w-0 px-3 text-base"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} ({v.fleetCode})
                </option>
              ))}
            </select>
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-primary">
            <input
              type="checkbox"
              checked={includeSpikes}
              onChange={(e) => setIncludeSpikes(e.target.checked)}
            />
            <span>تضمين القفزات المرفوضة (Spikes)</span>
          </label>
        </div>

        {historyLoading ? (
          <SkeletonBlock variant="row" label="جارٍ تحميل سجل القراءات" />
        ) : (
          <ResponsiveDataView
            caption="سجل قراءات GPS للمركبة"
            getRowKey={(row) => row.id}
            rows={historyRows}
            columns={[
              {
                key: 'recordedAt',
                header: 'وقت القراءة',
                primary: true,
                render: (row) => (
                  <Bdi ltr mono className="text-[13px]">
                    {formatCairoDateTime(row.recordedAt, 'ar-EG')}
                  </Bdi>
                ),
              },
              {
                key: 'coords',
                header: 'الإحداثيات',
                render: (row) => (
                  <Bdi ltr mono className="text-[13px]">
                    {row.latitude.toFixed(5)}, {row.longitude.toFixed(5)}
                  </Bdi>
                ),
              },
              {
                key: 'speed',
                header: 'السرعة',
                numeric: true,
                render: (row) => (
                  <Bdi ltr mono>
                    {row.speedKmh !== null ? `${row.speedKmh} km/h` : '—'}
                  </Bdi>
                ),
              },
              {
                key: 'source',
                header: 'المصدر',
                render: (row) => <Bdi ltr mono className="text-[13px]">{row.source}</Bdi>,
              },
              {
                key: 'spike',
                header: 'التحقق',
                render: (row) => (
                  <AdminBadge
                    label={row.isSpikeFlagged ? 'قفزة شاذة' : 'صالح'}
                    bgToken={row.isSpikeFlagged ? '--status-danger-bg' : '--status-positive-bg'}
                    fgToken={row.isSpikeFlagged ? '--status-danger' : '--status-positive'}
                  />
                ),
              },
            ]}
            emptyState={
              <EmptyState
                title="لا توجد قراءات مسجلة لهذه المركبة"
                description="ستظهر قراءات GPS التاريخية هنا بمجرد استقبال إشارات"
              />
            }
          />
        )}
      </section>

      <AdminFormDialog
        open={deviceOpen}
        title={editingDevice ? 'تعديل وربط جهاز GPS' : 'تسجيل جهاز GPS جديد'}
        submitLabel={editingDevice ? 'حفظ التعديلات' : 'تسجيل الجهاز'}
        loading={deviceBusy}
        onSubmit={handleSaveDevice}
        onClose={() => setDeviceOpen(false)}
      >
        {deviceError ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {deviceError}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          {!editingDevice ? (
            <>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="gps-dev-provider" className="text-sm font-medium text-primary">
                  المزود
                </label>
                <select
                  id="gps-dev-provider"
                  value={providerKey}
                  onChange={(e) => setProviderKey(e.target.value as 'itrack' | 'mock')}
                  className="sf-input px-3 text-base"
                >
                  <option value="itrack">itrack</option>
                  <option value="mock">mock</option>
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="gps-dev-ext" className="text-sm font-medium text-primary">
                  معرف الجهاز الخارجي
                </label>
                <input
                  id="gps-dev-ext"
                  type="text"
                  dir="ltr"
                  required
                  value={externalDeviceId}
                  onChange={(e) => setExternalDeviceId(e.target.value)}
                  className="sf-input px-3 font-mono text-base"
                />
              </div>
            </>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="gps-dev-imei" className="text-sm font-medium text-primary">
              رقم IMEI
            </label>
            <input
              id="gps-dev-imei"
              type="text"
              dir="ltr"
              value={imei}
              onChange={(e) => setImei(e.target.value)}
              className="sf-input px-3 font-mono text-base"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="gps-dev-label" className="text-sm font-medium text-primary">
              اسم تعريفي
            </label>
            <input
              id="gps-dev-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="sf-input px-3 text-base"
            />
          </div>

          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="gps-dev-vehicle" className="text-sm font-medium text-primary">
              المركبة المرتبطة
            </label>
            <select
              id="gps-dev-vehicle"
              value={vehicleId}
              onChange={(e) => setVehicleId(e.target.value)}
              className="sf-input px-3 text-base"
            >
              <option value="">غير مربوط بأي مركبة</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} ({v.fleetCode})
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-primary">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          <span>الجهاز نشط ويستقبل الإشارات</span>
        </label>
      </AdminFormDialog>
    </div>
  );
}

export function AdminGpsIntegrationClient() {
  return (
    <AdminShellBoundary>
      <AdminGpsIntegrationContent />
    </AdminShellBoundary>
  );
}
