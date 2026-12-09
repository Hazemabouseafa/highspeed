'use client';

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FleetMap, type MapRouteStopPin } from '@/components/map/FleetMap';
import {
  Bdi,
  Button,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  SkeletonBlock,
} from '@/components/primitives';
import {
  isAdminAbortError,
  listAdminRoutes,
  replaceAdminRouteStops,
  resolveAdminErrorMessage,
  type AdminRouteDto,
  type AdminRouteStopInput,
} from '@/lib/admin-api';
import { AdminShellBoundary } from './AdminShell';
import { AdminFeedbackBanner } from './AdminUI';

interface EditableStop extends AdminRouteStopInput {
  localId: string;
}

function normalizeStopOrders(stops: EditableStop[]): EditableStop[] {
  return stops.map((s, idx) => ({
    ...s,
    stopOrder: idx + 1,
  }));
}

function mapRouteStops(stops: AdminRouteDto['stops']): EditableStop[] {
  return stops.map((st) => ({
    localId: st.id,
    stopOrder: st.stopOrder,
    nameAr: st.nameAr,
    nameEn: st.nameEn,
    latitude: st.latitude,
    longitude: st.longitude,
    estimatedOffsetMinutes: st.estimatedOffsetMinutes,
    pickupAllowed: st.pickupAllowed,
    dropoffAllowed: st.dropoffAllowed,
  }));
}

function AdminRouteStopsContent() {
  const [routes, setRoutes] = useState<AdminRouteDto[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string>('');
  const selectedRouteIdRef = useRef<string>('');
  const [stops, setStops] = useState<EditableStop[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  // New stop draft
  const [newNameAr, setNewNameAr] = useState('');
  const [newOffset, setNewOffset] = useState('15');
  const [newLat, setNewLat] = useState('29.9750');
  const [newLng, setNewLng] = useState('31.2800');
  const [newPickupAllowed, setNewPickupAllowed] = useState(true);
  const [newDropoffAllowed, setNewDropoffAllowed] = useState(true);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    selectedRouteIdRef.current = selectedRouteId;
  }, [selectedRouteId]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await listAdminRoutes({ limit: 100 }, controller.signal);
        if (!active) return;
        setRoutes(res.items);
        const targetRoute =
          res.items.find((r) => r.id === selectedRouteIdRef.current) ?? res.items[0] ?? null;
        if (targetRoute) {
          selectedRouteIdRef.current = targetRoute.id;
          setSelectedRouteId(targetRoute.id);
          setStops(mapRouteStops(targetRoute.stops));
        } else {
          selectedRouteIdRef.current = '';
          setSelectedRouteId('');
          setStops([]);
        }
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل الخطوط والمحطات'));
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

  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === selectedRouteId) ?? null,
    [routes, selectedRouteId],
  );

  const handleRouteSelect = (nextRouteId: string) => {
    selectedRouteIdRef.current = nextRouteId;
    setSelectedRouteId(nextRouteId);
    setFeedback(null);
    const match = routes.find((r) => r.id === nextRouteId);
    if (match) {
      setStops(mapRouteStops(match.stops));
    } else {
      setStops([]);
    }
  };

  const handleMoveStop = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= stops.length) return;
    const copy = [...stops];
    const [moved] = copy.splice(index, 1);
    if (!moved) return;
    copy.splice(target, 0, moved);
    setStops(normalizeStopOrders(copy));
  };

  const handleRemoveStop = (localId: string) => {
    setStops((prev) => normalizeStopOrders(prev.filter((s) => s.localId !== localId)));
  };

  const handleAddStop = () => {
    if (!newNameAr.trim()) {
      setFeedback({ type: 'error', message: 'يرجى إدخال اسم المحطة الجديدة' });
      return;
    }
    const lat = Number(newLat);
    const lng = Number(newLng);
    const offset = Number.parseInt(newOffset, 10);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setFeedback({ type: 'error', message: 'إحداثيات المحطة غير صالحة' });
      return;
    }

    setFeedback(null);
    setStops((prev) =>
      normalizeStopOrders([
        ...prev,
        {
          localId: `new-${Date.now()}`,
          stopOrder: prev.length + 1,
          nameAr: newNameAr.trim(),
          nameEn: null,
          latitude: lat,
          longitude: lng,
          estimatedOffsetMinutes: Number.isFinite(offset) && offset >= 0 ? offset : 0,
          pickupAllowed: newPickupAllowed,
          dropoffAllowed: newDropoffAllowed,
        },
      ]),
    );
    setNewNameAr('');
  };

  const handleSaveStops = async () => {
    if (!selectedRoute) return;
    const ordered = normalizeStopOrders(stops);
    for (let i = 1; i < ordered.length; i += 1) {
      if (ordered[i]!.estimatedOffsetMinutes < ordered[i - 1]!.estimatedOffsetMinutes) {
        setFeedback({
          type: 'error',
          message: 'الزمن التقديري للمحطات يجب أن يكون متصاعداً أو متساوياً مع الترتيب',
        });
        return;
      }
    }

    setSaving(true);
    setFeedback(null);
    try {
      const updated = await replaceAdminRouteStops(
        selectedRoute.id,
        ordered.map(({ localId: _ignored, ...rest }) => rest),
      );
      setRoutes((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setStops(mapRouteStops(updated.stops));
      setFeedback({ type: 'success', message: 'تم حفظ ترتيب المحطات بنجاح' });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: resolveAdminErrorMessage(err, 'تعذر حفظ تعديلات المحطات'),
      });
    } finally {
      setSaving(false);
    }
  };

  const mapPins = useMemo<MapRouteStopPin[]>(
    () =>
      stops.map((s) => ({
        id: s.localId,
        stopOrder: s.stopOrder,
        nameAr: s.nameAr,
        latitude: s.latitude,
        longitude: s.longitude,
        pickupAllowed: s.pickupAllowed,
        dropoffAllowed: s.dropoffAllowed,
      })),
    [stops],
  );

  if (loading) {
    return <SkeletonBlock variant="card" label="جارٍ تحميل محطات المسارات" />;
  }

  if (error) {
    return <ErrorState title="تعذر تحميل محطات المسارات" description={error} onRetry={reload} />;
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      <div className="flex flex-wrap items-end justify-between gap-4 rounded-card border border-hairline bg-card p-4 shadow-control">
        <div className="flex w-full min-w-0 flex-1 flex-col gap-1.5 sm:min-w-[240px]">
          <label htmlFor="route-stops-select" className="text-sm font-medium text-primary">
            اختر الخط الثابت
          </label>
          <select
            id="route-stops-select"
            value={selectedRouteId}
            onChange={(e) => handleRouteSelect(e.target.value)}
            className="sf-input w-full min-w-0 px-3 text-base"
          >
            {routes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nameAr} ({r.code})
              </option>
            ))}
          </select>
        </div>

        <Button
          variant="primary"
          size="md"
          disabled={!selectedRoute || saving}
          onClick={() => void handleSaveStops()}
        >
          {saving ? 'جارٍ الحفظ' : 'حفظ ترتيب المحطات'}
        </Button>
      </div>

      {!selectedRoute ? (
        <EmptyState
          title="لا توجد خطوط متاحة"
          description="أنشئ خطاً ثابتاً أولاً لإضافة المحطات وترتيبها"
        />
      ) : (
        <div className="grid min-w-0 gap-5 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-6">
            <FleetMap
              title={`معاينة محطات ${selectedRoute.nameAr}`}
              stops={mapPins}
              encodedPolyline={selectedRoute.encodedPolyline}
              showCairoPresets={false}
              showGeolocationButton={false}
              onCoordinatePick={(coord) => {
                setNewLat(String(coord.latitude));
                setNewLng(String(coord.longitude));
              }}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-4 lg:col-span-6">
            <section
              aria-label="قائمة المحطات المرتبة"
              className="flex flex-col gap-3 rounded-card border border-hairline bg-card p-4 shadow-card"
            >
              <h2 className="text-base font-semibold text-primary">
                المحطات المرتبة (<Bdi mono>{stops.length}</Bdi>)
              </h2>
              {stops.length === 0 ? (
                <p className="text-sm text-secondary">لا توجد محطات مسجلة لهذا الخط</p>
              ) : (
                <ol className="flex flex-col gap-2">
                  {stops.map((stop, index) => (
                    <li
                      key={stop.localId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-hairline bg-canvas p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-tag bg-accent-primary text-[13px] font-semibold text-accent-primary-fg">
                            {stop.stopOrder}
                          </span>
                          <span className="truncate font-semibold text-primary">{stop.nameAr}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-3 text-[13px] text-secondary">
                          <span>
                            الزمن: <Bdi mono>{stop.estimatedOffsetMinutes}</Bdi> د
                          </span>
                          <Bdi ltr mono>
                            {stop.latitude.toFixed(4)}, {stop.longitude.toFixed(4)}
                          </Bdi>
                          <span>
                            {stop.pickupAllowed ? 'ركوب' : ''}
                            {stop.pickupAllowed && stop.dropoffAllowed ? ' · ' : ''}
                            {stop.dropoffAllowed ? 'نزول' : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={index === 0}
                          aria-label={`تحريك ${stop.nameAr} للأعلى`}
                          onClick={() => handleMoveStop(index, -1)}
                        >
                          <DirectionalIcon icon={ArrowUp} size={16} />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={index === stops.length - 1}
                          aria-label={`تحريك ${stop.nameAr} للأسفل`}
                          onClick={() => handleMoveStop(index, 1)}
                        >
                          <DirectionalIcon icon={ArrowDown} size={16} />
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          aria-label={`حذف ${stop.nameAr}`}
                          onClick={() => handleRemoveStop(stop.localId)}
                        >
                          <DirectionalIcon icon={Trash2} size={16} />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section
              aria-label="إضافة محطة جديدة"
              className="flex flex-col gap-3 rounded-card border border-hairline bg-card p-4 shadow-card"
            >
              <h2 className="text-base font-semibold text-primary">إضافة محطة جديدة</h2>
              <p className="text-[13px] text-secondary">
                انقر على الخريطة لتعبئة الإحداثيات تلقائياً أو أدخلها يدوياً
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="stop-name-ar" className="text-sm font-medium text-primary">
                    اسم المحطة بالعربية
                  </label>
                  <input
                    id="stop-name-ar"
                    type="text"
                    value={newNameAr}
                    onChange={(e) => setNewNameAr(e.target.value)}
                    className="sf-input px-3 text-base"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="stop-offset" className="text-sm font-medium text-primary">
                    الزمن التقديري (دقيقة)
                  </label>
                  <input
                    id="stop-offset"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={newOffset}
                    onChange={(e) => setNewOffset(e.target.value.replace(/\D/g, ''))}
                    className="sf-input px-3 font-mono text-base tabular-nums"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="stop-lat" className="text-sm font-medium text-primary">
                    خط العرض
                  </label>
                  <input
                    id="stop-lat"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={newLat}
                    onChange={(e) => setNewLat(e.target.value)}
                    className="sf-input px-3 font-mono text-base tabular-nums"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="stop-lng" className="text-sm font-medium text-primary">
                    خط الطول
                  </label>
                  <input
                    id="stop-lng"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={newLng}
                    onChange={(e) => setNewLng(e.target.value)}
                    className="sf-input px-3 font-mono text-base tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-primary">
                  <input
                    type="checkbox"
                    checked={newPickupAllowed}
                    onChange={(e) => setNewPickupAllowed(e.target.checked)}
                  />
                  <span>مسموح بالركوب</span>
                </label>
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-primary">
                  <input
                    type="checkbox"
                    checked={newDropoffAllowed}
                    onChange={(e) => setNewDropoffAllowed(e.target.checked)}
                  />
                  <span>مسموح بالنزول</span>
                </label>
              </div>

              <Button variant="secondary" size="md" onClick={handleAddStop}>
                <DirectionalIcon icon={Plus} size={18} />
                <span>إضافة للقائمة</span>
              </Button>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminRouteStopsClient() {
  return (
    <AdminShellBoundary>
      <AdminRouteStopsContent />
    </AdminShellBoundary>
  );
}
