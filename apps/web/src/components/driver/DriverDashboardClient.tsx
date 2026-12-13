'use client';

import {
  BookingType,
  CAIRO_HUB_PRESETS,
  deriveTelemetryMode,
  formatCairoDateTime,
  formatEgpCurrency,
  TripKind,
  TripStatus,
  type CairoHubCode,
} from '@smart-fleet/shared';
import { Calendar, CheckCircle2, MapPin, Navigation, Phone, Truck, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FleetMap, type MapRouteStopPin, type MapVehicleMarker } from '@/components/map/FleetMap';
import {
  Bdi,
  Button,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  FreshnessBadge,
  SkeletonBlock,
  StatusBadge,
} from '@/components/primitives';
import { ConfirmDialog } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { PublicRouteDto } from '@/lib/customer-api';
import {
  driverApi,
  fetchDriverAssignedVehicle,
  fetchPublicRouteById,
  formatArabicSeatCount,
  getDriverTripById,
  isAbortError,
  listActiveDriverTrips,
  listDriverTripBookings,
  resolveDriverErrorMessage,
  selectCurrentDriverTrip,
  transitionDriverTripStatus,
  VEHICLE_STATUS_META,
  type DriverAllowedTargetStatus,
  type DriverManifestBookingDto,
  type DriverSelfVehicleDto,
  type DriverTripDto,
  type DriverVehicleDto,
} from '@/lib/driver-api';
import {
  applyRealtimeFreshnessToVehicle,
  applyRealtimePositionToVehicle,
  resolveValidGpsSource,
} from '@/lib/realtime-client';
import { DriverShellBoundary, useDriverPortal } from './DriverShell';

function DriverDashboardContent() {
  const router = useRouter();
  const {
    setTrackedTripIds,
    subscribeRealtime,
    reportDriverApiError,
    accountSuspendedMessage,
  } = useDriverPortal();

  const [trips, setTrips] = useState<DriverTripDto[]>([]);
  const tripsRef = useRef<DriverTripDto[]>([]);
  useEffect(() => {
    tripsRef.current = trips;
  }, [trips]);
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [vehicleData, setVehicleData] = useState<DriverSelfVehicleDto | null>(null);
  const [manifestState, setManifestState] = useState<{
    tripId: string | null;
    items: DriverManifestBookingDto[];
  }>({ tripId: null, items: [] });
  const [routeState, setRouteState] = useState<{
    routeId: string | null;
    route: PublicRouteDto | null;
  }>({ routeId: null, route: null });
  const [loading, setLoading] = useState(true);
  const [manifestLoading, setManifestLoading] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkInError, setCheckInError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [finishDialogOpen, setFinishDialogOpen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const bookingRefreshControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadDashboard() {
      setLoading(true);
      setError(null);
      const [tripsRes, vehicleRes] = await Promise.allSettled([
        listActiveDriverTrips(controller.signal),
        fetchDriverAssignedVehicle(controller.signal),
      ]);

      if (!active) return;

      if (tripsRes.status === 'fulfilled') {
        setTrips(tripsRes.value);
      } else if (!isAbortError(tripsRes.reason)) {
        if (!reportDriverApiError(tripsRes.reason)) {
          setError(resolveDriverErrorMessage(tripsRes.reason, 'تعذر تحميل رحلات السائق'));
        }
      }

      if (vehicleRes.status === 'fulfilled') {
        setVehicleData(vehicleRes.value);
      } else if (!isAbortError(vehicleRes.reason)) {
        reportDriverApiError(vehicleRes.reason);
      }

      setLoading(false);
    }

    void loadDashboard();
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadNonce, reportDriverApiError]);

  const activeTrips = useMemo(
    () =>
      trips.filter(
        (t) => t.status !== TripStatus.COMPLETED && t.status !== TripStatus.CANCELLED,
      ),
    [trips],
  );

  const currentTrip = useMemo(() => {
    if (selectedTripId) {
      const match = trips.find((t) => t.id === selectedTripId);
      if (match && match.status !== TripStatus.COMPLETED && match.status !== TripStatus.CANCELLED) {
        return match;
      }
    }
    return selectCurrentDriverTrip(trips);
  }, [selectedTripId, trips]);

  const currentTripId = currentTrip?.id ?? null;
  const currentTripRouteId = currentTrip?.routeId ?? null;

  const manifest = useMemo(
    () => (currentTripId && manifestState.tripId === currentTripId ? manifestState.items : []),
    [currentTripId, manifestState],
  );
  const routeDetail = useMemo(
    () =>
      currentTripRouteId && routeState.routeId === currentTripRouteId ? routeState.route : null,
    [currentTripRouteId, routeState],
  );

  useEffect(() => {
    setTrackedTripIds(currentTripId ? [currentTripId] : []);
  }, [currentTripId, setTrackedTripIds]);

  useEffect(() => {
    if (!currentTripId) {
      return;
    }

    let active = true;
    const controller = new AbortController();

    async function loadTripContext(tripId: string, routeId: string | null) {
      setManifestLoading(true);
      const [manifestRes, routeRes] = await Promise.allSettled([
        listDriverTripBookings(tripId, { limit: 100 }, controller.signal),
        routeId ? fetchPublicRouteById(routeId, controller.signal) : Promise.resolve(null),
      ]);

      if (!active) return;

      if (manifestRes.status === 'fulfilled') {
        setManifestState({ tripId, items: manifestRes.value.items });
      } else if (!isAbortError(manifestRes.reason)) {
        if (!reportDriverApiError(manifestRes.reason)) {
          setManifestState({ tripId, items: [] });
        }
      }

      if (routeRes.status === 'fulfilled') {
        setRouteState({ routeId, route: routeRes.value });
      } else {
        setRouteState({ routeId, route: null });
      }

      setManifestLoading(false);
    }

    void loadTripContext(currentTripId, currentTripRouteId);
    return () => {
      active = false;
      controller.abort();
    };
  }, [currentTripId, currentTripRouteId, reportDriverApiError]);

  // Realtime telemetry, trip status, and manifest updates
  useEffect(() => {
    return subscribeRealtime({
      onSnapshot: (snapshot) => {
        if (snapshot.vehicle) {
          setVehicleData((prev) => {
            if (!prev || !prev.vehicle) return prev;
            if (prev.vehicle.id !== snapshot.vehicle?.vehicleId) return prev;
            const nextPositionSource =
              snapshot.vehicle.positionSource !== undefined
                ? resolveValidGpsSource(snapshot.vehicle.positionSource)
                : prev.vehicle.positionSource;
            const hasCoordinates =
              snapshot.vehicle.latitude !== null && snapshot.vehicle.longitude !== null;
            return {
              ...prev,
              vehicle: {
                ...prev.vehicle,
                lastLatitude: snapshot.vehicle.latitude,
                lastLongitude: snapshot.vehicle.longitude,
                lastSpeedKmh: snapshot.vehicle.speedKmh,
                lastHeadingDeg: snapshot.vehicle.headingDeg,
                locationFreshness: snapshot.vehicle.locationFreshness,
                positionSource: nextPositionSource,
                manualZoneNameAr:
                  snapshot.vehicle.manualZoneNameAr !== undefined
                    ? snapshot.vehicle.manualZoneNameAr
                    : prev.vehicle.manualZoneNameAr,
                telemetryMode:
                  snapshot.vehicle.telemetryMode ??
                  deriveTelemetryMode(
                    snapshot.vehicle.locationFreshness,
                    nextPositionSource,
                    hasCoordinates,
                  ),
                lastGpsRecordedAt: snapshot.vehicle.lastGpsRecordedAt,
                lastGpsReceivedAt: snapshot.vehicle.lastGpsReceivedAt,
              },
            };
          });
        }
        if (Array.isArray(snapshot.trips) && snapshot.trips.length > 0) {
          const snapById = new Map(snapshot.trips.map((t) => [t.id, t]));
          setTrips((prev) =>
            prev.map((item) => {
              const snap = snapById.get(item.id);
              if (!snap) return item;
              return {
                ...item,
                status: snap.status,
                bookedSeatsCount: snap.bookedSeatsCount,
                availableSeats: snap.availableSeats,
              };
            }),
          );
        }
      },
      onGpsPositionUpdated: (payload) => {
        setVehicleData((prev) =>
          prev?.vehicle && prev.vehicle.id === payload.vehicleId
            ? { ...prev, vehicle: applyRealtimePositionToVehicle(prev.vehicle, payload) }
            : prev,
        );
        setTrips((prev) =>
          prev.some((trip) => trip.vehicle?.id === payload.vehicleId)
            ? prev.map((trip) =>
                trip.vehicle?.id === payload.vehicleId
                  ? { ...trip, vehicle: applyRealtimePositionToVehicle(trip.vehicle, payload) }
                  : trip,
              )
            : prev,
        );
      },
      onGpsFreshnessChanged: (payload) => {
        setVehicleData((prev) =>
          prev?.vehicle && prev.vehicle.id === payload.vehicleId
            ? { ...prev, vehicle: applyRealtimeFreshnessToVehicle(prev.vehicle, payload) }
            : prev,
        );
        setTrips((prev) =>
          prev.some((trip) => trip.vehicle?.id === payload.vehicleId)
            ? prev.map((trip) =>
                trip.vehicle?.id === payload.vehicleId
                  ? { ...trip, vehicle: applyRealtimeFreshnessToVehicle(trip.vehicle, payload) }
                  : trip,
              )
            : prev,
        );
      },
      onTripStatusUpdated: (payload) => {
        if (!tripsRef.current.some((t) => t.id === payload.tripId)) {
          setReloadNonce((n) => n + 1);
          return;
        }
        setTrips((prev) =>
          prev.map((t) =>
            t.id === payload.tripId
              ? {
                  ...t,
                  status: payload.status,
                  actualDepartureAt: payload.actualDepartureAt ?? t.actualDepartureAt,
                  actualArrivalAt: payload.actualArrivalAt ?? t.actualArrivalAt,
                  cancellationReason: payload.cancellationReason ?? t.cancellationReason,
                }
              : t,
          ),
        );
      },
      onBookingUpdated: (payload) => {
        if (!currentTripId || payload.tripId !== currentTripId) return;
        const targetTripId = currentTripId;
        bookingRefreshControllerRef.current?.abort();
        const controller = new AbortController();
        bookingRefreshControllerRef.current = controller;

        const handleRefreshFailure = (reason: unknown, fallback: string) => {
          if (isAbortError(reason)) return;
          if (!reportDriverApiError(reason)) {
            setError(resolveDriverErrorMessage(reason, fallback));
          }
        };

        void Promise.allSettled([
          listDriverTripBookings(targetTripId, { limit: 100 }, controller.signal),
          getDriverTripById(targetTripId, controller.signal),
        ]).then(([bookingsOutcome, tripOutcome]) => {
          if (controller.signal.aborted) return;

          if (bookingsOutcome.status === 'fulfilled') {
            setManifestState({ tripId: targetTripId, items: bookingsOutcome.value.items });
          } else {
            handleRefreshFailure(bookingsOutcome.reason, 'تعذر تحديث كشف الركاب لهذه الرحلة');
          }

          if (tripOutcome.status === 'fulfilled') {
            const updatedTrip = tripOutcome.value;
            setTrips((prev) =>
              prev.map((item) => (item.id === updatedTrip.id ? updatedTrip : item)),
            );
          } else {
            handleRefreshFailure(tripOutcome.reason, 'تعذر تحديث بيانات الرحلة');
          }
        });
      },
    });
  }, [currentTripId, reportDriverApiError, subscribeRealtime]);

  useEffect(() => {
    return () => {
      bookingRefreshControllerRef.current?.abort();
    };
  }, [currentTripId]);

  const handleTransitionStatus = useCallback(
    async (tripId: string, nextStatus: DriverAllowedTargetStatus) => {
      setActionPending(true);
      setError(null);
      setStatusFeedback(null);
      try {
        const updated = await transitionDriverTripStatus(tripId, nextStatus);
        setTrips((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        if (nextStatus === TripStatus.READY) {
          setStatusFeedback('تم تأكيد جاهزية المركبة والانطلاق');
        } else if (nextStatus === TripStatus.IN_PROGRESS) {
          setStatusFeedback('بدأت الرحلة الآن — نتمنى لك قيادة آمنة');
        } else if (nextStatus === TripStatus.COMPLETED) {
          setStatusFeedback('تم إنهاء الرحلة وتسجيل الوصول بنجاح');
        }
      } catch (err) {
        if (!reportDriverApiError(err)) {
          setError(resolveDriverErrorMessage(err, 'تعذر تحديث حالة الرحلة'));
        }
      } finally {
        setActionPending(false);
        setFinishDialogOpen(false);
      }
    },
    [reportDriverApiError],
  );

  const applyCheckedInVehicle = useCallback((updated: DriverVehicleDto) => {
    setVehicleData((prev) =>
      prev
        ? {
            ...prev,
            vehicle: updated,
          }
        : null,
    );
    setTrips((prev) =>
      prev.map((trip) =>
        trip.vehicle?.id === updated.id
          ? {
              ...trip,
              vehicle: {
                ...trip.vehicle,
                ...updated,
              },
            }
          : trip,
      ),
    );
  }, []);

  const handleHubCheckIn = useCallback(
    async (hubCode: CairoHubCode) => {
      setCheckingIn(true);
      setCheckInError(null);
      setStatusFeedback(null);
      try {
        const updated = await driverApi.checkInVehicleLocation({ hubCode });
        applyCheckedInVehicle(updated);
        setStatusFeedback(
          updated.manualZoneNameAr
            ? `تم تحديث موقعك الحالي: ${updated.manualZoneNameAr}`
            : 'تم تحديث موقع المركبة بنجاح',
        );
      } catch (err) {
        if (!reportDriverApiError(err)) {
          setCheckInError(resolveDriverErrorMessage(err, 'تعذر تحديث موقعك الحالي'));
        }
      } finally {
        setCheckingIn(false);
      }
    },
    [applyCheckedInVehicle, reportDriverApiError],
  );

  const handleDeviceGpsCheckIn = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setCheckInError('المتصفح لا يدعم مشاركة الموقع الجغرافي؛ استخدم أزرار المحطات أعلاه.');
      return;
    }

    setCheckingIn(true);
    setCheckInError(null);
    setStatusFeedback(null);

    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10_000,
          maximumAge: 60_000,
        });
      });
      const accuracyMeters = Number.isFinite(position.coords.accuracy)
        ? Math.round(position.coords.accuracy)
        : undefined;
      const updated = await driverApi.checkInVehicleLocation({
        useDeviceGps: true,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        ...(accuracyMeters !== undefined ? { accuracyMeters } : {}),
      });
      applyCheckedInVehicle(updated);
      setStatusFeedback('تم إرسال موقعك عبر GPS الجهاز بنجاح');
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && !('status' in err)) {
        setCheckInError('تعذر الحصول على إذن الموقع من الجهاز؛ تأكد من التفعيل أو اختر محطة.');
      } else if (!reportDriverApiError(err)) {
        setCheckInError(resolveDriverErrorMessage(err, 'تعذر إرسال موقع GPS الجهاز'));
      }
    } finally {
      setCheckingIn(false);
    }
  }, [applyCheckedInVehicle, reportDriverApiError]);

  const assignedVehicle = vehicleData?.vehicle ?? currentTrip?.vehicle ?? null;

  const mapVehicles: MapVehicleMarker[] = useMemo(() => {
    if (
      !assignedVehicle ||
      assignedVehicle.lastLatitude === null ||
      assignedVehicle.lastLongitude === null
    ) {
      return [];
    }
    return [
      {
        id: assignedVehicle.id,
        label: assignedVehicle.plateNumber,
        subtitle: `${assignedVehicle.make} ${assignedVehicle.model}`,
        latitude: assignedVehicle.lastLatitude,
        longitude: assignedVehicle.lastLongitude,
        headingDeg: assignedVehicle.lastHeadingDeg,
        speedKmh: assignedVehicle.lastSpeedKmh,
        freshness: assignedVehicle.locationFreshness,
        positionSource: assignedVehicle.positionSource,
        manualZoneNameAr: assignedVehicle.manualZoneNameAr,
        telemetryMode: assignedVehicle.telemetryMode,
        recordedAt: assignedVehicle.lastGpsRecordedAt,
      },
    ];
  }, [assignedVehicle]);

  const mapStops: MapRouteStopPin[] = useMemo(() => {
    if (!routeDetail?.stops) return [];
    return routeDetail.stops.map((s) => ({
      id: s.id,
      stopOrder: s.stopOrder,
      nameAr: s.nameAr,
      latitude: s.latitude,
      longitude: s.longitude,
      pickupAllowed: s.pickupAllowed,
      dropoffAllowed: s.dropoffAllowed,
    }));
  }, [routeDetail]);

  const vehicleStatusMeta = assignedVehicle
    ? VEHICLE_STATUS_META[assignedVehicle.status]
    : null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold leading-[1.3] text-primary">الرحلة الحالية</h1>
        {activeTrips.length > 1 ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label="اختيار الرحلة النشطة">
            {activeTrips.map((trip) => (
              <Button
                key={trip.id}
                size="sm"
                variant={currentTrip?.id === trip.id ? 'primary' : 'outline'}
                onClick={() => setSelectedTripId(trip.id)}
              >
                <Bdi>{trip.originNameAr}</Bdi> ← <Bdi>{trip.destinationNameAr}</Bdi>
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {statusFeedback ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-card border border-hairline px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-positive-bg)',
            color: 'var(--status-positive)',
          }}
        >
          <DirectionalIcon icon={CheckCircle2} size={18} />
          <span>{statusFeedback}</span>
        </div>
      ) : null}

      {error && !accountSuspendedMessage ? (
        <ErrorState
          title="تعذر تحديث بيانات الرحلة"
          description={error}
          onRetry={() => setReloadNonce((n) => n + 1)}
        />
      ) : null}

      {/* Assigned Vehicle Summary Card */}
      <section
        aria-labelledby="driver-vehicle-heading"
        className="rounded-card-lg border border-hairline bg-card p-4 shadow-card"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-raised text-accent-primary">
              <DirectionalIcon icon={Truck} size={20} />
            </span>
            <div>
              <h2 id="driver-vehicle-heading" className="text-sm font-semibold text-primary">
                المركبة المعينة
              </h2>
              {assignedVehicle ? (
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-secondary">
                  <span>
                    <Bdi>
                      {assignedVehicle.make} {assignedVehicle.model}
                    </Bdi>
                  </span>
                  <span aria-hidden="true">•</span>
                  <Bdi ltr mono className="font-semibold text-primary">
                    {assignedVehicle.plateNumber}
                  </Bdi>
                  <span aria-hidden="true">•</span>
                  <Bdi ltr mono className="text-[13px] text-muted">
                    {assignedVehicle.fleetCode}
                  </Bdi>
                </div>
              ) : (
                <p className="mt-0.5 text-sm text-secondary">
                  لا توجد مركبة معينة لك حالياً — تواصل مع إدارة التشغيل
                </p>
              )}
            </div>
          </div>

          {assignedVehicle ? (
            <div className="flex flex-wrap items-center gap-2">
              {vehicleStatusMeta ? (
                <span
                  className="inline-flex items-center rounded-tag px-2.5 py-1 text-[13px] font-medium"
                  style={{
                    backgroundColor: `var(${vehicleStatusMeta.bgToken})`,
                    color: `var(${vehicleStatusMeta.fgToken})`,
                  }}
                >
                  {vehicleStatusMeta.labelAr}
                </span>
              ) : null}
              <FreshnessBadge
                freshness={assignedVehicle.locationFreshness}
                recordedAt={assignedVehicle.lastGpsRecordedAt}
                positionSource={assignedVehicle.positionSource}
                manualZoneNameAr={assignedVehicle.manualZoneNameAr}
                telemetryMode={assignedVehicle.telemetryMode}
                showCairoTime={false}
              />
            </div>
          ) : null}
        </div>
      </section>

      {assignedVehicle ? (
        <section
          aria-labelledby="driver-checkin-heading"
          className="flex flex-col gap-3 rounded-card-lg border border-hairline bg-card p-4 shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="driver-checkin-heading" className="text-base font-semibold text-primary">
                تحديث موقعي الحالي
              </h2>
              <p className="text-[13px] text-secondary">
                اختر محطة الانطلاق بضغطة واحدة أو شارك موقعك الحالي من الجهاز.
              </p>
            </div>
            {assignedVehicle.manualZoneNameAr ? (
              <span className="rounded-tag bg-raised px-2.5 py-1 text-[13px] font-medium text-primary">
                {assignedVehicle.manualZoneNameAr}
              </span>
            ) : null}
          </div>

          {checkInError ? (
            <div
              role="alert"
              className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
              style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
            >
              {checkInError}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {CAIRO_HUB_PRESETS.map((hub) => {
              const activeZone = assignedVehicle.manualZoneNameAr === hub.nameAr;
              return (
                <button
                  key={hub.code}
                  type="button"
                  disabled={checkingIn}
                  onClick={() => void handleHubCheckIn(hub.code)}
                  className={cn(
                    'inline-flex min-h-[44px] items-center justify-center rounded-control border px-3 py-2 text-center text-sm font-medium transition-colors duration-fast ease-standard disabled:opacity-50',
                    activeZone
                      ? 'border-accent-primary bg-accent-primary text-accent-primary-fg'
                      : 'border-hairline bg-raised text-primary hover:bg-card',
                  )}
                >
                  {hub.nameAr}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
            <Button
              type="button"
              variant="primary"
              size="lg"
              disabled={checkingIn}
              onClick={() => void handleDeviceGpsCheckIn()}
              className="w-full min-h-[48px] sm:w-auto"
            >
              <DirectionalIcon icon={Navigation} size={18} />
              <span>{checkingIn ? 'جارٍ إرسال الموقع...' : 'إرسال موقعي عبر GPS الجهاز'}</span>
            </Button>
            {assignedVehicle.lastLatitude !== null && assignedVehicle.lastLongitude !== null ? (
              <Bdi ltr mono className="text-[13px] text-muted tabular-nums">
                {assignedVehicle.lastLatitude.toFixed(4)}, {assignedVehicle.lastLongitude.toFixed(4)}
              </Bdi>
            ) : null}
          </div>
        </section>
      ) : null}

      {loading ? (
        <div className="flex flex-col gap-4">
          <SkeletonBlock variant="card" label="جارٍ تحميل تفاصيل الرحلة" />
          <SkeletonBlock variant="card" label="جارٍ تحميل قائمة الركاب" />
        </div>
      ) : !currentTrip ? (
        <EmptyState
          title="لا توجد رحلة نشطة معينة لك حالياً"
          description="يمكنك متابعة طلبات الرحلات المرنة المفتوحة أو انتظار تعيين رحلة جديدة من الإدارة."
          actionLabel="استعراض الطلبات المرنة"
          onAction={() => {
            router.push('/driver/requests');
          }}
        />
      ) : (
        <>
          {/* Current Active Trip Execution Card */}
          <section
            aria-labelledby="current-trip-heading"
            className="flex flex-col gap-4 rounded-card-lg border border-hairline bg-card p-4 shadow-card sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-tag bg-raised px-2.5 py-0.5 text-[13px] font-medium text-secondary">
                    {currentTrip.tripKind === TripKind.FIXED_ROUTE ? 'خط ثابت' : 'رحلة مرنة'}
                  </span>
                  {currentTrip.route?.code ? (
                    <Bdi mono ltr className="text-[13px] font-medium text-muted">
                      {currentTrip.route.code}
                    </Bdi>
                  ) : null}
                  <StatusBadge domain="trip" status={currentTrip.status} />
                </div>

                <h2
                  id="current-trip-heading"
                  className="mt-2 text-lg font-semibold leading-[1.35] text-primary"
                >
                  <Bdi>{currentTrip.originNameAr}</Bdi> ←{' '}
                  <Bdi>{currentTrip.destinationNameAr}</Bdi>
                </h2>
              </div>

              <div className="flex flex-col items-end gap-1 rounded-control bg-raised px-3 py-2">
                <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
                  <DirectionalIcon icon={Users} size={14} />
                  <span>المقاعد المحجوزة</span>
                </span>
                <Bdi mono ltr className="text-base font-semibold text-primary tabular-nums">
                  {currentTrip.bookedSeatsCount} / {currentTrip.totalSeatCapacity}
                </Bdi>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3 text-sm text-secondary">
              <span className="inline-flex items-center gap-1.5">
                <DirectionalIcon icon={Calendar} size={16} />
                <span>موعد الانطلاق:</span>
                <Bdi mono ltr className="font-medium text-primary">
                  {formatCairoDateTime(currentTrip.scheduledDepartureAt, 'ar-EG')}
                </Bdi>
              </span>

              <span className="text-[13px] text-secondary">
                الأجرة المعتمدة:{' '}
                <Bdi mono className="font-semibold text-primary">
                  {formatEgpCurrency(
                    currentTrip.tripKind === TripKind.FLEXIBLE_TRIP && !currentTrip.allowSeatBooking
                      ? currentTrip.fullVehiclePrice
                      : currentTrip.seatPrice,
                    'ar-EG',
                  )}
                </Bdi>
              </span>
            </div>

            {/* Large one-handed primary status CTA (>= 48px, 56px driver size) */}
            {currentTrip.status === TripStatus.DRIVER_ASSIGNED ? (
              <Button
                variant="primary"
                size="driver"
                fullWidth
                disabled={actionPending}
                onClick={() => {
                  void handleTransitionStatus(currentTrip.id, 'READY');
                }}
              >
                {actionPending ? 'جارٍ التأكيد' : 'تأكيد الجاهزية للانطلاق'}
              </Button>
            ) : currentTrip.status === TripStatus.READY ? (
              <Button
                variant="signal"
                size="driver"
                fullWidth
                disabled={actionPending}
                onClick={() => {
                  void handleTransitionStatus(currentTrip.id, 'IN_PROGRESS');
                }}
              >
                {actionPending ? 'جارٍ البدء' : 'بدء الرحلة'}
              </Button>
            ) : currentTrip.status === TripStatus.IN_PROGRESS ? (
              <Button
                variant="primary"
                size="driver"
                fullWidth
                disabled={actionPending}
                onClick={() => setFinishDialogOpen(true)}
              >
                إنهاء الرحلة
              </Button>
            ) : (
              <p className="rounded-control bg-raised px-3.5 py-2.5 text-sm text-secondary">
                الرحلة في مرحلة التحضير بانتظار إسناد التشغيل.
              </p>
            )}
          </section>

          {/* Live Map showing Origin, Destination, Ordered Stops & Vehicle */}
          <FleetMap
            title="خريطة مسار الرحلة والموقع"
            vehicles={mapVehicles}
            stops={mapStops}
            encodedPolyline={routeDetail?.encodedPolyline ?? null}
            pickup={{
              latitude: currentTrip.originLat,
              longitude: currentTrip.originLng,
              label: currentTrip.originNameAr,
            }}
            destination={{
              latitude: currentTrip.destinationLat,
              longitude: currentTrip.destinationLng,
              label: currentTrip.destinationNameAr,
            }}
            showCairoPresets={false}
            showGeolocationButton={false}
            heightClassName="h-[240px] sm:h-[320px]"
          />

          {/* Direct Passenger Manifest Cards (ZERO <table>) */}
          <section aria-labelledby="manifest-heading" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="manifest-heading" className="text-lg font-semibold text-primary">
                كشف الركاب ({manifest.length})
              </h2>
              <Link
                href="/driver/payments"
                className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-card px-3 text-sm font-medium text-accent-primary hover:bg-raised"
              >
                شاشة التحصيل النقدي
              </Link>
            </div>

            {manifestLoading ? (
              <SkeletonBlock variant="card" label="جارٍ تحميل كشف الركاب" />
            ) : manifest.length === 0 ? (
              <EmptyState
                title="لا توجد حجوزات ركاب مسجلة على هذه الرحلة حتى الآن"
                description="عند تأكيد حجوزات الركاب ستظهر بياناتهم وأرقام هواتفهم ومحطات الركوب هنا."
              />
            ) : (
              <div className="flex flex-col gap-3">
                {manifest.map((booking) => (
                  <article
                    key={booking.bookingId}
                    className="flex flex-col gap-3 rounded-card border border-hairline bg-card p-4 shadow-card"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-primary">
                            <Bdi>{booking.passenger.fullName || 'راكب'}</Bdi>
                          </h3>
                          <Bdi mono ltr className="rounded-tag bg-raised px-2 py-0.5 text-[12px] text-secondary">
                            {booking.bookingCode}
                          </Bdi>
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-secondary">
                          <span>
                            {booking.bookingType === BookingType.FULL_VEHICLE
                              ? 'حجز مركبة كاملة'
                              : formatArabicSeatCount(booking.seatCount)}
                          </span>
                          {booking.seatNumbers.length > 0 ? (
                            <span className="text-[13px] text-muted">
                              (مقاعد: <Bdi mono ltr>{booking.seatNumbers.join(', ')}</Bdi>)
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="text-end">
                        <div className="text-base font-semibold text-primary tabular-nums">
                          <Bdi mono>{formatEgpCurrency(booking.totalAmount, 'ar-EG')}</Bdi>
                        </div>
                        <div className="text-[13px] text-muted">
                          {booking.paymentMethod === 'CASH' ? 'دفع نقدي' : 'دفع إلكتروني'}
                        </div>
                      </div>
                    </div>

                    {booking.pickupStop?.nameAr || booking.pickupAddress || booking.dropoffStop?.nameAr || booking.dropoffAddress ? (
                      <div className="flex items-start gap-2 text-sm text-secondary">
                        <DirectionalIcon icon={MapPin} size={16} className="mt-0.5 shrink-0 text-muted" />
                        <span>
                          <Bdi>{booking.pickupStop?.nameAr ?? booking.pickupAddress ?? currentTrip.originNameAr}</Bdi>
                          {' ← '}
                          <Bdi>{booking.dropoffStop?.nameAr ?? booking.dropoffAddress ?? currentTrip.destinationNameAr}</Bdi>
                        </span>
                      </div>
                    ) : null}

                    {booking.notes ? (
                      <p className="rounded-control bg-raised px-3 py-2 text-[13px] text-secondary">
                        ملاحظات: <Bdi>{booking.notes}</Bdi>
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge domain="booking" status={booking.status} />
                        <StatusBadge domain="payment" status={booking.paymentStatus} />
                      </div>

                      {booking.passenger.phone ? (
                        <a
                          href={`tel:${booking.passenger.phone}`}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary hover:bg-card"
                        >
                          <DirectionalIcon icon={Phone} size={16} />
                          <Bdi ltr mono>
                            {booking.passenger.phone}
                          </Bdi>
                        </a>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <ConfirmDialog
        open={finishDialogOpen}
        title="تأكيد إنهاء الرحلة"
        description="هل وصلت إلى الوجهة وتريد تسجيل هذه الرحلة كمكتملة؟"
        confirmLabel="إنهاء الرحلة"
        cancelLabel="تراجع"
        variant="primary"
        loading={actionPending}
        onConfirm={() => {
          if (currentTrip) {
            return handleTransitionStatus(currentTrip.id, 'COMPLETED');
          }
        }}
        onCancel={() => setFinishDialogOpen(false)}
      />
    </>
  );
}

export function DriverDashboardClient() {
  return (
    <DriverShellBoundary>
      <DriverDashboardContent />
    </DriverShellBoundary>
  );
}
