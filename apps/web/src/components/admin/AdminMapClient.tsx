'use client';

import {
  deriveTelemetryMode,
  formatCairoDateTime,
  LOCATION_FRESHNESS_META,
  LocationFreshness,
  TelemetryMode,
  TripStatus,
} from '@smart-fleet/shared';
import { AlertTriangle, MapPin, Radio, RefreshCw, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FleetMap, type MapVehicleMarker } from '@/components/map/FleetMap';
import {
  Bdi,
  Button,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  FreshnessBadge,
  ResponsiveDataView,
  SkeletonBlock,
  StatusBadge,
} from '@/components/primitives';
import {
  adminApi,
  isAdminAbortError,
  listAdminTrips,
  listLiveGpsPositions,
  resolveAdminErrorMessage,
  triggerGpsPollNow,
  type AdminTripDto,
  type LiveVehiclePositionDto,
} from '@/lib/admin-api';
import { cn } from '@/lib/cn';
import {
  applyRealtimeFreshnessToLiveItem,
  applyRealtimePositionToLiveItem,
} from '@/lib/realtime-client';
import { AdminShellBoundary, useAdminPortal } from './AdminShell';
import { AdminFeedbackBanner } from './AdminUI';
import {
  buildManualLocationClearPayload,
  buildManualLocationSavePayload,
  createManualPinDraft,
  ManualLocationFields,
  validateManualCoordinates,
  type ManualPinDraft,
} from './ManualLocationFields';

type FreshnessFilter = 'ALL' | LocationFreshness;
type TelemetryModeFilter = 'ALL' | TelemetryMode;

const MODE_FILTER_OPTIONS: readonly { value: TelemetryModeFilter; label: string }[] = [
  { value: 'ALL', label: 'الكل' },
  { value: TelemetryMode.MANUAL, label: 'يدوي' },
  { value: TelemetryMode.GPS, label: 'GPS' },
  { value: TelemetryMode.UNPINNED, label: 'غير محدد الموقع' },
];

const FRESHNESS_FILTER_OPTIONS: readonly { value: FreshnessFilter; label: string }[] = [
  { value: 'ALL', label: 'كل الحالات' },
  { value: LocationFreshness.LIVE, label: LOCATION_FRESHNESS_META.LIVE.labelAr },
  { value: LocationFreshness.STALE, label: LOCATION_FRESHNESS_META.STALE.labelAr },
  { value: LocationFreshness.OFFLINE, label: LOCATION_FRESHNESS_META.OFFLINE.labelAr },
  { value: LocationFreshness.UNKNOWN, label: LOCATION_FRESHNESS_META.UNKNOWN.labelAr },
];

function AdminMapContent() {
  const { subscribeRealtime, gpsHealth, refreshShellPulse } = useAdminPortal();
  const [positions, setPositions] = useState<LiveVehiclePositionDto[]>([]);
  const [trips, setTrips] = useState<AdminTripDto[]>([]);
  const [modeFilter, setModeFilter] = useState<TelemetryModeFilter>('ALL');
  const [freshnessFilter, setFreshnessFilter] = useState<FreshnessFilter>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [pinModeEnabled, setPinModeEnabled] = useState(false);
  const [pinDraft, setPinDraft] = useState<ManualPinDraft>(() => createManualPinDraft());
  const [savingPin, setSavingPin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [spikeAlert, setSpikeAlert] = useState<{ vehicleId: string; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const positionsRef = useRef<LiveVehiclePositionDto[]>([]);

  useEffect(() => {
    positionsRef.current = positions;
  }, [positions]);

  const triggerReload = useCallback(() => {
    setSpikeAlert(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadFleet() {
      setLoading(true);
      setError(null);
      try {
        if (reloadNonce > 0) {
          void refreshShellPulse();
        }
        const [posRes, tripsRes] = await Promise.all([
          listLiveGpsPositions({ limit: 100 }, controller.signal),
          listAdminTrips({ limit: 50 }, controller.signal).catch(() => null),
        ]);
        if (!active) return;
        setPositions(posRes.items);
        if (tripsRes) setTrips(tripsRes.items);
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل مواقع الأسطول الحية'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadFleet();
    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshShellPulse, reloadNonce]);

  useEffect(() => {
    return subscribeRealtime({
      onSnapshot: (snapshot) => {
        if (snapshot.fleet?.items) {
          setPositions(snapshot.fleet.items);
        }
      },
      onGpsPositionUpdated: (payload) => {
        if (payload.isSpikeFlagged) {
          const matched = positionsRef.current.find((item) => item.vehicleId === payload.vehicleId);
          const vehicleLabel = matched
            ? `${matched.plateNumber} (${matched.fleetCode})`
            : payload.externalDeviceId || payload.vehicleId;
          setSpikeAlert({
            vehicleId: payload.vehicleId,
            message: `تم تجاهل قراءة GPS شاذة للمركبة ${vehicleLabel} (الجهاز ${payload.externalDeviceId})`,
          });
          return;
        }
        setPositions((prev) => {
          const exists = prev.some((item) => item.vehicleId === payload.vehicleId);
          if (!exists) return prev;
          return prev.map((item) =>
            item.vehicleId === payload.vehicleId
              ? applyRealtimePositionToLiveItem(item, payload)
              : item,
          );
        });
      },
      onGpsFreshnessChanged: (payload) => {
        setPositions((prev) =>
          prev.map((item) =>
            item.vehicleId === payload.vehicleId
              ? applyRealtimeFreshnessToLiveItem(item, payload)
              : item,
          ),
        );
      },
      onGpsOutageEvent: (_event, payload) => {
        setFeedback({
          type: payload.type === 'gps.outage.resolved' ? 'success' : 'error',
          message: payload.message,
        });
      },
    });
  }, [subscribeRealtime]);

  const handlePollNow = useCallback(async () => {
    setPolling(true);
    setFeedback(null);
    try {
      const outcome = await triggerGpsPollNow();
      if (outcome.ok) {
        const ingestedCount = outcome.ingestion.ingested;
        const spikesCount = outcome.ingestion.spikesFlagged;
        setFeedback({
          type: 'success',
          message:
            spikesCount > 0
              ? `تم جلب ${outcome.fetchedCount} قراءة GPS (مقبولة: ${ingestedCount} · قفزات مرفوضة: ${spikesCount})`
              : `تم جلب ${outcome.fetchedCount} قراءة GPS بنجاح (مقبولة: ${ingestedCount})`,
        });
      } else {
        setFeedback({
          type: 'error',
          message: outcome.message || 'تعذر جلب القراءات من مزود GPS',
        });
      }
      triggerReload();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: resolveAdminErrorMessage(err, 'تعذر تنفيذ فحص GPS الفوري'),
      });
    } finally {
      setPolling(false);
    }
  }, [triggerReload]);

  const filteredPositions = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return positions.filter((item) => {
      const resolvedMode =
        item.telemetryMode ??
        deriveTelemetryMode(
          item.locationFreshness,
          item.positionSource,
          item.latitude !== null && item.longitude !== null,
        );
      if (modeFilter !== 'ALL' && resolvedMode !== modeFilter) {
        return false;
      }
      if (freshnessFilter !== 'ALL' && item.locationFreshness !== freshnessFilter) {
        return false;
      }
      if (!query) return true;
      const haystack = [
        item.plateNumber,
        item.fleetCode,
        item.make,
        item.model,
        item.manualZoneNameAr ?? '',
        item.currentDriver?.fullName ?? '',
        item.currentDriver?.phone ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [freshnessFilter, modeFilter, positions, searchTerm]);

  const mapMarkers = useMemo<MapVehicleMarker[]>(
    () =>
      filteredPositions
        .filter(
          (item): item is LiveVehiclePositionDto & { latitude: number; longitude: number } =>
            item.latitude !== null && item.longitude !== null,
        )
        .map((item) => ({
          id: item.vehicleId,
          label: item.plateNumber,
          subtitle: `${item.fleetCode} — ${item.currentDriver?.fullName ?? 'بدون سائق'}`,
          latitude: item.latitude,
          longitude: item.longitude,
          headingDeg: item.headingDeg,
          speedKmh: item.speedKmh,
          freshness: item.locationFreshness,
          positionSource: item.positionSource,
          manualZoneNameAr: item.manualZoneNameAr,
          telemetryMode:
            item.telemetryMode ??
            deriveTelemetryMode(
              item.locationFreshness,
              item.positionSource,
              item.latitude !== null && item.longitude !== null,
            ),
          recordedAt: item.lastGpsRecordedAt,
        })),
    [filteredPositions],
  );

  const selectedVehicle = useMemo(
    () => positions.find((p) => p.vehicleId === selectedVehicleId) ?? null,
    [positions, selectedVehicleId],
  );

  const selectVehicle = useCallback((vehicleId: string | null) => {
    setSelectedVehicleId(vehicleId);
    if (!vehicleId) return;
    const target = positionsRef.current.find((p) => p.vehicleId === vehicleId);
    if (!target) return;
    setPinDraft(
      createManualPinDraft({
        latitude: target.latitude,
        longitude: target.longitude,
        zoneNameAr: target.manualZoneNameAr,
        isManualDispatchEnabled: target.isManualDispatchEnabled,
      }),
    );
  }, []);

  const draftPin = useMemo(() => {
    if (!selectedVehicle) return null;
    const parsed = validateManualCoordinates(pinDraft.latitude, pinDraft.longitude);
    if (!parsed.ok) return null;
    return {
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      label: pinDraft.zoneNameAr.trim() || selectedVehicle.plateNumber,
    };
  }, [pinDraft.latitude, pinDraft.longitude, pinDraft.zoneNameAr, selectedVehicle]);

  const handleMapCoordinatePick = useCallback(
    (lat: number, lng: number) => {
      if (!pinModeEnabled) return;
      if (!selectedVehicle) {
        setFeedback({
          type: 'error',
          message: 'اختر مركبة أولاً من القائمة أو الخريطة لتثبيت موقعها',
        });
        return;
      }
      setPinDraft((prev) => ({
        ...prev,
        latitude: lat.toFixed(5),
        longitude: lng.toFixed(5),
      }));
    },
    [pinModeEnabled, selectedVehicle],
  );

  const applyUpdatedVehicleToPositions = useCallback(
    (vehicleId: string, updated: Awaited<ReturnType<typeof adminApi.updateVehicleManualLocation>>) => {
      setPositions((prev) =>
        prev.map((item) =>
          item.vehicleId === vehicleId
            ? {
                ...item,
                status: updated.status ?? item.status,
                latitude: updated.lastLatitude ?? null,
                longitude: updated.lastLongitude ?? null,
                locationFreshness: updated.locationFreshness,
                positionSource: updated.positionSource ?? null,
                manualZoneNameAr: updated.manualZoneNameAr ?? null,
                isManualDispatchEnabled:
                  updated.isManualDispatchEnabled ?? item.isManualDispatchEnabled,
                telemetryMode:
                  updated.telemetryMode ??
                  deriveTelemetryMode(
                    updated.locationFreshness,
                    updated.positionSource,
                    updated.lastLatitude !== null && updated.lastLongitude !== null,
                  ),
                lastGpsRecordedAt: updated.lastGpsRecordedAt ?? null,
                lastGpsReceivedAt: updated.lastGpsReceivedAt ?? null,
                ageSeconds: updated.lastGpsRecordedAt ? 0 : null,
              }
            : item,
        ),
      );
    },
    [],
  );

  const handleSaveManualPin = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!selectedVehicle) return;
      const parsed = validateManualCoordinates(pinDraft.latitude, pinDraft.longitude);
      if (!parsed.ok) {
        setFeedback({
          type: 'error',
          message: parsed.error,
        });
        return;
      }

      setSavingPin(true);
      setFeedback(null);
      try {
        const updated = await adminApi.updateVehicleManualLocation(
          selectedVehicle.vehicleId,
          buildManualLocationSavePayload(pinDraft, parsed),
        );
        applyUpdatedVehicleToPositions(selectedVehicle.vehicleId, updated);
        setPinModeEnabled(false);
        setFeedback({
          type: 'success',
          message: `تم تثبيت الموقع اليدوي للمركبة ${selectedVehicle.plateNumber} بنجاح`,
        });
      } catch (err) {
        setFeedback({
          type: 'error',
          message: resolveAdminErrorMessage(err, 'تعذر حفظ الموقع اليدوي للمركبة'),
        });
      } finally {
        setSavingPin(false);
      }
    },
    [applyUpdatedVehicleToPositions, pinDraft, selectedVehicle],
  );

  const handleClearManualPin = useCallback(async () => {
    if (!selectedVehicle) return;
    setSavingPin(true);
    setFeedback(null);
    try {
      const updated = await adminApi.updateVehicleManualLocation(
        selectedVehicle.vehicleId,
        buildManualLocationClearPayload(pinDraft),
      );
      applyUpdatedVehicleToPositions(selectedVehicle.vehicleId, updated);
      setPinDraft(
        createManualPinDraft({ isManualDispatchEnabled: pinDraft.isManualDispatchEnabled }),
      );
      setPinModeEnabled(false);
      setFeedback({
        type: 'success',
        message: `تم مسح الموقع اليدوي للمركبة ${selectedVehicle.plateNumber}`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: resolveAdminErrorMessage(err, 'تعذر مسح موقع المركبة'),
      });
    } finally {
      setSavingPin(false);
    }
  }, [applyUpdatedVehicleToPositions, pinDraft, selectedVehicle]);

  const selectedVehicleTrip = useMemo(() => {
    if (!selectedVehicle) return null;
    return (
      trips.find(
        (t) =>
          t.vehicleId === selectedVehicle.vehicleId &&
          t.status !== TripStatus.COMPLETED &&
          t.status !== TripStatus.CANCELLED,
      ) ?? null
    );
  }, [selectedVehicle, trips]);

  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        <SkeletonBlock variant="card" label="جارٍ تحميل خريطة الأسطول" />
        <SkeletonBlock variant="row" label="جارٍ تحميل بيانات المركبات" />
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        title="تعذر تحميل خريطة الأسطول"
        description={error}
        retryLabel="إعادة التحميل"
        onRetry={triggerReload}
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      {spikeAlert ? (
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
            <span>{spikeAlert.message}</span>
          </div>
          <button
            type="button"
            aria-label="إغلاق تنبيه القفزة الشاذة"
            onClick={() => setSpikeAlert(null)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control hover:bg-card/40"
          >
            <DirectionalIcon icon={X} size={16} />
          </button>
        </div>
      ) : null}

      {gpsHealth?.provider === 'manual' ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-accent-primary/25 bg-accent-primary/10 px-4 py-3 text-sm font-medium text-accent-primary"
        >
          <span>
            وضع التشغيل اليدوي مفعّل (<Bdi ltr mono>manual</Bdi>) — التمركز بالنقر على الخريطة أو
            اختيار محطة القاهرة المعتمدة
          </span>
          {pinModeEnabled ? (
            <span className="rounded-pill bg-accent-primary px-2.5 py-0.5 text-xs font-semibold text-accent-primary-fg">
              انقر على الخريطة لالتقاط الإحداثيات
            </span>
          ) : null}
        </div>
      ) : gpsHealth?.activeOutage ? (
        <div
          role="alert"
          className="rounded-card border border-hairline px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            color: 'var(--status-warning)',
          }}
        >
          حالة مزود <Bdi ltr>{gpsHealth.provider}</Bdi>: {gpsHealth.activeOutage.message}
        </div>
      ) : null}

      <div className="flex flex-col gap-3 rounded-card border border-hairline bg-card p-4 shadow-control">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="تصفية حسب وضع التتبع" className="flex flex-wrap items-center gap-2">
            {MODE_FILTER_OPTIONS.map((opt) => {
              const active = modeFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setModeFilter(opt.value)}
                  className={cn(
                    'inline-flex min-h-[44px] items-center rounded-control border px-3 text-sm font-medium transition-colors duration-fast ease-standard',
                    active
                      ? 'border-accent-primary bg-accent-primary text-accent-primary-fg'
                      : 'border-hairline bg-raised text-secondary hover:bg-card hover:text-primary',
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={pinModeEnabled ? 'primary' : 'outline'}
              size="md"
              aria-pressed={pinModeEnabled}
              onClick={() => setPinModeEnabled((prev) => !prev)}
            >
              <DirectionalIcon icon={MapPin} size={16} />
              <span>
                {pinModeEnabled ? 'إيقاف التثبيت بالنقر' : 'تفعيل التثبيت بالنقر على الخريطة'}
              </span>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3">
          <div role="group" aria-label="تصفية حسب حداثة الإشارة" className="flex flex-wrap items-center gap-2">
            {FRESHNESS_FILTER_OPTIONS.map((opt) => {
              const active = freshnessFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFreshnessFilter(opt.value)}
                  className={cn(
                    'inline-flex min-h-[44px] items-center rounded-control border px-3 text-[13px] font-medium transition-colors duration-fast ease-standard',
                    active
                      ? 'border-accent-primary bg-accent-primary text-accent-primary-fg'
                      : 'border-hairline bg-raised text-secondary hover:bg-card hover:text-primary',
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
            <label htmlFor="admin-map-search" className="visually-hidden">
              بحث في المركبات
            </label>
            <input
              id="admin-map-search"
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="بحث برقم اللوحة أو السائق"
              className="sf-input w-full min-w-0 px-3 text-base sm:w-56"
            />
            {gpsHealth?.provider !== 'manual' ? (
              <Button variant="primary" size="md" disabled={polling} onClick={() => void handlePollNow()}>
                <DirectionalIcon icon={Radio} size={18} />
                <span>{polling ? 'جارٍ الجلب' : 'جلب القراءات الآن'}</span>
              </Button>
            ) : null}
            <Button variant="outline" size="md" onClick={triggerReload}>
              <DirectionalIcon icon={RefreshCw} size={16} />
              <span>تحديث</span>
            </Button>
          </div>
        </div>
      </div>

      <div className="grid min-w-0 gap-5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <FleetMap
            title="مواقع مركبات الأسطول اللحظية"
            vehicles={mapMarkers}
            selectedVehicleId={selectedVehicleId}
            onVehicleSelect={(marker) => selectVehicle(marker?.id ?? null)}
            draftPin={draftPin}
            interactivePinMode={pinModeEnabled}
            onMapCoordinatePick={handleMapCoordinatePick}
            showCairoPresets={false}
            showGeolocationButton={false}
            heightClassName="h-[380px] sm:h-[480px]"
          />
        </div>

        <aside
          aria-label="تفاصيل المركبة المحددة"
          className="flex min-w-0 flex-col gap-3 rounded-card border border-hairline bg-card p-5 shadow-card lg:col-span-4"
        >
          <h2 className="text-base font-semibold text-primary">تفاصيل المركبة المحددة</h2>
          {selectedVehicle ? (
            <div className="flex flex-col gap-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
                <div>
                  <div className="text-base font-semibold text-primary">
                    <Bdi mono>{selectedVehicle.plateNumber}</Bdi>
                  </div>
                  <div className="text-[13px] text-secondary">
                    <Bdi ltr mono>
                      {selectedVehicle.fleetCode}
                    </Bdi>{' '}
                    · {selectedVehicle.make} {selectedVehicle.model}
                  </div>
                </div>
                <FreshnessBadge
                  freshness={selectedVehicle.locationFreshness}
                  recordedAt={selectedVehicle.lastGpsRecordedAt}
                  positionSource={selectedVehicle.positionSource}
                  manualZoneNameAr={selectedVehicle.manualZoneNameAr}
                  telemetryMode={selectedVehicle.telemetryMode}
                />
              </div>

              <dl className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-[13px] text-muted">السائق المعين</dt>
                  <dd className="font-medium text-primary">
                    <Bdi>{selectedVehicle.currentDriver?.fullName ?? 'غير معين'}</Bdi>
                  </dd>
                </div>
                <div>
                  <dt className="text-[13px] text-muted">هاتف السائق</dt>
                  <dd className="font-medium text-primary">
                    <Bdi ltr mono>
                      {selectedVehicle.currentDriver?.phone ?? '—'}
                    </Bdi>
                  </dd>
                </div>
                <div>
                  <dt className="text-[13px] text-muted">السرعة</dt>
                  <dd className="font-medium text-primary tabular-nums">
                    <Bdi ltr mono>
                      {selectedVehicle.speedKmh !== null ? `${selectedVehicle.speedKmh} km/h` : '—'}
                    </Bdi>
                  </dd>
                </div>
                <div>
                  <dt className="text-[13px] text-muted">الاتجاه</dt>
                  <dd className="font-medium text-primary tabular-nums">
                    <Bdi ltr mono>
                      {selectedVehicle.headingDeg !== null ? `${selectedVehicle.headingDeg}°` : '—'}
                    </Bdi>
                  </dd>
                </div>
              </dl>

              {selectedVehicle.latitude !== null && selectedVehicle.longitude !== null ? (
                <div className="rounded-control bg-raised px-3 py-2 text-[13px] text-secondary">
                  الإحداثيات:{' '}
                  <Bdi ltr mono>
                    {selectedVehicle.latitude.toFixed(5)}, {selectedVehicle.longitude.toFixed(5)}
                  </Bdi>
                  {selectedVehicle.manualZoneNameAr ? (
                    <span className="mt-1 block text-primary">
                      المنطقة: {selectedVehicle.manualZoneNameAr}
                    </span>
                  ) : null}
                </div>
              ) : null}

              <form
                onSubmit={(e) => void handleSaveManualPin(e)}
                className="flex flex-col gap-3 rounded-card border border-hairline bg-canvas p-3"
              >
                <ManualLocationFields draft={pinDraft} onChange={setPinDraft} compact />

                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" variant="primary" size="md" disabled={savingPin}>
                    {savingPin ? 'جارٍ الحفظ...' : 'حفظ الموقع اليدوي'}
                  </Button>
                  {selectedVehicle.latitude !== null && selectedVehicle.longitude !== null ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="md"
                      disabled={savingPin}
                      onClick={() => void handleClearManualPin()}
                    >
                      مسح الموقع
                    </Button>
                  ) : null}
                </div>
              </form>

              {selectedVehicleTrip ? (
                <div className="flex flex-col gap-1.5 rounded-card border border-hairline bg-canvas p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-muted">الرحلة الجارية</span>
                    <StatusBadge domain="trip" status={selectedVehicleTrip.status} />
                  </div>
                  <div className="font-medium text-primary">
                    {selectedVehicleTrip.route?.nameAr ??
                      `${selectedVehicleTrip.originNameAr} ← ${selectedVehicleTrip.destinationNameAr}`}
                  </div>
                  <div className="text-[13px] text-secondary">
                    <Bdi ltr mono>
                      {formatCairoDateTime(selectedVehicleTrip.scheduledDepartureAt, 'ar-EG')}
                    </Bdi>
                  </div>
                </div>
              ) : (
                <div className="text-[13px] text-muted">لا توجد رحلة نشطة مرتبطة بالمركبة حالياً</div>
              )}
            </div>
          ) : (
            <p className="text-sm text-secondary">
              اختر مركبة من الخريطة أو الجدول لعرض بيانات السائق وتثبيت الموقع اليدوي والرحلة
              الحالية
            </p>
          )}
        </aside>
      </div>

      <ResponsiveDataView
        caption="حالة التتبع والموقع اللحظي للمركبات"
        getRowKey={(row) => row.vehicleId}
        rows={filteredPositions}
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
                <Bdi ltr mono className="text-[13px] text-muted">
                  {row.fleetCode}
                </Bdi>
              </div>
            ),
          },
          {
            key: 'driver',
            header: 'السائق',
            render: (row) => (
              <div className="flex flex-col gap-0.5">
                <Bdi>{row.currentDriver?.fullName ?? 'غير معين'}</Bdi>
                {row.manualZoneNameAr ? (
                  <span className="text-[13px] text-muted">{row.manualZoneNameAr}</span>
                ) : null}
              </div>
            ),
          },
          {
            key: 'freshness',
            header: 'مصدر وموعد الموقع',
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
            key: 'speed',
            header: 'السرعة',
            numeric: true,
            render: (row) => (
              <Bdi ltr mono>
                {row.speedKmh !== null ? `${row.speedKmh} km/h` : '—'}
              </Bdi>
            ),
          },
        ]}
        emptyState={
          <EmptyState
            title="لا توجد مركبات مطابقة للتصفية"
            description="جرّب إزالة مرشح وضع التتبع أو تغيير نص البحث"
          />
        }
        renderRowActions={(row) => (
          <Button
            size="sm"
            variant={selectedVehicleId === row.vehicleId ? 'primary' : 'outline'}
            onClick={() => selectVehicle(row.vehicleId)}
          >
            تحديد على الخريطة
          </Button>
        )}
      />
    </div>
  );
}

export function AdminMapClient() {
  return (
    <AdminShellBoundary>
      <AdminMapContent />
    </AdminShellBoundary>
  );
}
