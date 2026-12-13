'use client';

import {
  BookingStatus,
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  TRIP_STATUS_META,
  TripStatus,
  type GpsSource,
  type LocationFreshness,
  type PaymentStatus,
  type TelemetryMode,
} from '@smart-fleet/shared';
import { ArrowLeft, Calendar, Check, MapPin } from 'lucide-react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FleetMap, type MapVehicleMarker } from '@/components/map/FleetMap';
import {
  Bdi,
  Button,
  DirectionalIcon,
  ErrorState,
  FreshnessBadge,
  SkeletonBlock,
  StatusBadge,
} from '@/components/primitives';
import { ConfirmDialog, PortalHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import {
  cancelMyBooking,
  canTrackTripVehicleOnMap,
  formatRemainingSeconds,
  getBookingPaymentStatus,
  getMyBookingDetail,
  resolveCustomerErrorMessage,
  type BookingPaymentStatusDto,
  type BookingUpdatedRealtimePayload,
  type CustomerBookingDetailDto,
  type CustomerRealtimeSnapshotDto,
  type CustomerTripGpsFreshnessPayload,
  type CustomerTripGpsPositionPayload,
  type TripStatusUpdatedRealtimePayload,
} from '@/lib/customer-api';
import { useRealtimeConnection } from '@/lib/realtime-client';
import { BookingPaymentPanel } from './BookingPaymentPanel';

const TRACKING_MILESTONES: readonly TripStatus[] = [
  TripStatus.DRIVER_ASSIGNED,
  TripStatus.READY,
  TripStatus.IN_PROGRESS,
  TripStatus.COMPLETED,
];

const CANCELLABLE_STATUSES = new Set<BookingStatus>([
  BookingStatus.PENDING,
  BookingStatus.AWAITING_APPROVAL,
  BookingStatus.CONFIRMED,
  BookingStatus.IN_PROGRESS,
]);

interface LiveMarkerState {
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode?: TelemetryMode | null;
  recordedAt: string | null;
}

export function BookingDetailClient() {
  const params = useParams<{ id?: string }>();
  const searchParams = useSearchParams();
  const wantsPayFocus = searchParams.get('pay') === '1';
  const bookingId = typeof params?.id === 'string' ? params.id : '';
  const { isAuthenticated, isLoading: authLoading, accessToken } = useAuth();

  const [booking, setBooking] = useState<CustomerBookingDetailDto | null>(null);
  const [paymentStatusInfo, setPaymentStatusInfo] = useState<BookingPaymentStatusDto | null>(null);
  const [liveMarkersByTrip, setLiveMarkersByTrip] = useState<Record<string, LiveMarkerState>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [reloadNonce, setReloadNonce] = useState(0);

  const refreshBookingAndPayment = useCallback(async () => {
    if (!bookingId) return;
    const [detailRes, payRes] = await Promise.all([
      getMyBookingDetail(bookingId),
      getBookingPaymentStatus(bookingId, false).catch(() => null),
    ]);
    setBooking(detailRes);
    if (payRes) setPaymentStatusInfo(payRes);
  }, [bookingId]);

  useEffect(() => {
    if (authLoading || !isAuthenticated || !bookingId) {
      return;
    }

    let active = true;
    const controller = new AbortController();

    async function loadInitial() {
      setLoading(true);
      setError(null);
      try {
        const [detailRes, payRes] = await Promise.all([
          getMyBookingDetail(bookingId, controller.signal),
          getBookingPaymentStatus(bookingId, false, controller.signal).catch(() => null),
        ]);
        if (!active) return;
        setBooking(detailRes);
        setPaymentStatusInfo(payRes);
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError(resolveCustomerErrorMessage(err, 'تعذر تحميل تفاصيل الحجز'));
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadInitial();
    return () => {
      active = false;
      controller.abort();
    };
  }, [authLoading, bookingId, isAuthenticated, reloadNonce]);

  // Countdown tick while PENDING hold active
  useEffect(() => {
    if (!booking || booking.status !== BookingStatus.PENDING || !booking.holdExpiresAt) {
      return;
    }
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [booking]);

  const bookingTripId = booking?.tripId ?? '';
  const shouldSubscribeTrip = Boolean(
    bookingTripId &&
      booking &&
      (booking.status === BookingStatus.PENDING || booking.status === BookingStatus.CONFIRMED),
  );
  const tripIds = useMemo(
    () => (shouldSubscribeTrip && bookingTripId ? [bookingTripId] : []),
    [bookingTripId, shouldSubscribeTrip],
  );
  const bookingIds = useMemo(() => (bookingId ? [bookingId] : []), [bookingId]);

  const realtime = useRealtimeConnection({
    enabled: Boolean(isAuthenticated && accessToken && bookingId),
    token: accessToken,
    tripIds,
    bookingIds,
    handlers: {
      onSnapshot: (raw) => {
        const snapshot = raw as CustomerRealtimeSnapshotDto | null;
        if (!snapshot || snapshot.role !== 'CUSTOMER') return;
        const matchedBooking = snapshot.bookings?.find((b) => b.bookingId === bookingId);
        if (matchedBooking) {
          setBooking((prev) =>
            prev
              ? {
                  ...prev,
                  status: matchedBooking.status,
                  paymentStatus: matchedBooking.paymentStatus,
                }
              : prev,
          );
        } else if (
          Array.isArray(snapshot.bookings) &&
          booking &&
          (booking.status === BookingStatus.PENDING || booking.status === BookingStatus.CONFIRMED)
        ) {
          void refreshBookingAndPayment().catch(() => undefined);
        }
        const trackedList = snapshot.trackedTrips ?? [];
        if (trackedList.length > 0) {
          const statusByTripId = new Map(trackedList.map((t) => [t.tripId, t.status]));
          setBooking((prev) => {
            if (!prev || !prev.trip || !prev.tripId) return prev;
            const nextStatus = statusByTripId.get(prev.tripId);
            if (!nextStatus) return prev;
            return { ...prev, trip: { ...prev.trip, status: nextStatus } };
          });
          setLiveMarkersByTrip((prev) => {
            let next: Record<string, LiveMarkerState> | null = null;
            for (const tracked of trackedList) {
              if (
                tracked.marker &&
                tracked.marker.latitude !== null &&
                tracked.marker.longitude !== null
              ) {
                next ??= { ...prev };
                next[tracked.tripId] = {
                  latitude: tracked.marker.latitude,
                  longitude: tracked.marker.longitude,
                  speedKmh: tracked.marker.speedKmh,
                  headingDeg: tracked.marker.headingDeg,
                  locationFreshness: tracked.marker.locationFreshness,
                  ...(tracked.marker.positionSource !== undefined
                    ? { positionSource: tracked.marker.positionSource }
                    : {}),
                  ...(tracked.marker.manualZoneNameAr !== undefined
                    ? { manualZoneNameAr: tracked.marker.manualZoneNameAr }
                    : {}),
                  ...(tracked.marker.telemetryMode !== undefined
                    ? { telemetryMode: tracked.marker.telemetryMode }
                    : {}),
                  recordedAt: tracked.marker.lastGpsRecordedAt,
                };
              }
            }
            return next ?? prev;
          });
        }
      },
      onGpsPositionUpdated: (raw) => {
        const payload = raw as CustomerTripGpsPositionPayload | null;
        if (!payload || !payload.tripId) return;
        const resolvedPositionSource =
          payload.positionSource !== undefined
            ? payload.positionSource
            : typeof payload.source === 'string'
              ? (payload.source as GpsSource)
              : undefined;
        setLiveMarkersByTrip((prev) => ({
          ...prev,
          [payload.tripId]: {
            latitude: payload.latitude,
            longitude: payload.longitude,
            speedKmh: payload.speedKmh,
            headingDeg: payload.headingDeg,
            locationFreshness: payload.locationFreshness,
            ...(resolvedPositionSource !== undefined
              ? { positionSource: resolvedPositionSource }
              : {}),
            ...(payload.manualZoneNameAr !== undefined
              ? { manualZoneNameAr: payload.manualZoneNameAr }
              : {}),
            ...(payload.telemetryMode !== undefined
              ? { telemetryMode: payload.telemetryMode }
              : {}),
            recordedAt: payload.recordedAt,
          },
        }));
      },
      onGpsFreshnessChanged: (raw) => {
        const payload = raw as CustomerTripGpsFreshnessPayload | null;
        if (!payload || !payload.tripId) return;
        setLiveMarkersByTrip((prev) => {
          const existing = prev[payload.tripId];
          if (!existing) return prev;
          return {
            ...prev,
            [payload.tripId]: {
              ...existing,
              locationFreshness: payload.nextFreshness,
              recordedAt: payload.lastGpsRecordedAt ?? existing.recordedAt,
            },
          };
        });
      },
      onTripStatusUpdated: (raw) => {
        const payload = raw as TripStatusUpdatedRealtimePayload | null;
        if (!payload || !payload.tripId) return;
        setBooking((prev) =>
          prev && prev.trip && prev.tripId === payload.tripId
            ? { ...prev, trip: { ...prev.trip, status: payload.status } }
            : prev,
        );
      },
      onBookingUpdated: (raw) => {
        const payload = raw as BookingUpdatedRealtimePayload | null;
        if (!payload || payload.bookingId !== bookingId) return;
        setBooking((prev) =>
          prev
            ? {
                ...prev,
                status: payload.status,
                paymentStatus: (payload.paymentStatus ?? prev.paymentStatus) as PaymentStatus,
              }
            : prev,
        );
      },
    },
  });

  const handleConfirmCancelBooking = useCallback(async () => {
    if (!booking) return;
    setCancelling(true);
    try {
      const outcome = await cancelMyBooking(booking.id, cancelReason || undefined);
      setBooking(outcome.booking);
      setCancelDialogOpen(false);
    } catch (err) {
      setError(resolveCustomerErrorMessage(err, 'تعذر إلغاء الحجز'));
      setCancelDialogOpen(false);
    } finally {
      setCancelling(false);
    }
  }, [booking, cancelReason]);

  const effectiveTripStatus = booking?.trip?.status ?? null;
  const isBookingActiveForTracking =
    booking !== null &&
    booking.status !== BookingStatus.CANCELLED &&
    booking.status !== BookingStatus.EXPIRED &&
    booking.status !== BookingStatus.REJECTED;
  const trackingAllowed = isBookingActiveForTracking && canTrackTripVehicleOnMap(effectiveTripStatus);

  const liveMarker = bookingTripId ? (liveMarkersByTrip[bookingTripId] ?? null) : null;

  const mapVehicles: MapVehicleMarker[] = useMemo(() => {
    if (!trackingAllowed || !liveMarker || !booking?.tripId) {
      return [];
    }
    return [
      {
        id: booking.tripId,
        label: booking.trip?.route?.code ?? booking.bookingCode,
        subtitle: TRIP_STATUS_META[effectiveTripStatus!].labelAr,
        latitude: liveMarker.latitude,
        longitude: liveMarker.longitude,
        headingDeg: liveMarker.headingDeg,
        speedKmh: liveMarker.speedKmh,
        freshness: liveMarker.locationFreshness,
        ...(liveMarker.positionSource !== undefined
          ? { positionSource: liveMarker.positionSource }
          : {}),
        ...(liveMarker.manualZoneNameAr !== undefined
          ? { manualZoneNameAr: liveMarker.manualZoneNameAr }
          : {}),
        ...(liveMarker.telemetryMode !== undefined
          ? { telemetryMode: liveMarker.telemetryMode }
          : {}),
        recordedAt: liveMarker.recordedAt,
      },
    ];
  }, [booking, effectiveTripStatus, liveMarker, trackingAllowed]);

  const pickupCoord = booking?.pickupStop
    ? {
        latitude: booking.pickupStop.latitude,
        longitude: booking.pickupStop.longitude,
        label: booking.pickupStop.nameAr,
      }
    : booking?.trip
      ? {
          latitude: booking.trip.originLat,
          longitude: booking.trip.originLng,
          label: booking.trip.originNameAr,
        }
      : null;

  const destinationCoord = booking?.dropoffStop
    ? {
        latitude: booking.dropoffStop.latitude,
        longitude: booking.dropoffStop.longitude,
        label: booking.dropoffStop.nameAr,
      }
    : booking?.trip
      ? {
          latitude: booking.trip.destinationLat,
          longitude: booking.trip.destinationLng,
          label: booking.trip.destinationNameAr,
        }
      : null;

  const activeMilestoneIndex = effectiveTripStatus
    ? TRACKING_MILESTONES.indexOf(effectiveTripStatus)
    : -1;

  return (
    <div className="min-h-screen bg-canvas text-primary">
      <PortalHeader
        subtitle="تفاصيل الحجز والتتبع"
        connectionState={isAuthenticated ? realtime.connectionState : undefined}
        onRetryConnection={realtime.reconnect}
        rightSlot={
          <Link
            href="/bookings"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control px-3 text-sm font-medium text-[#CBD5E1] hover:bg-white/10 hover:text-white"
          >
            <DirectionalIcon icon={ArrowLeft} directional size={16} />
            <span>حجوزاتي</span>
          </Link>
        }
      />

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        {authLoading || loading ? (
          <div className="flex flex-col gap-4">
            <SkeletonBlock variant="card" />
            <SkeletonBlock variant="card" />
          </div>
        ) : !isAuthenticated ? (
          <section className="rounded-card-lg border border-hairline bg-card p-6 shadow-card">
            <h1 className="text-xl font-semibold text-primary">تسجيل الدخول لمتابعة الحجز</h1>
            <p className="mt-2 text-sm text-secondary">
              سجّل الدخول لعرض تفاصيل الحجز وإتمام الدفع وتتبع مسار المركبة.
            </p>
            <Link
              href={`/login?redirect=/bookings/${bookingId}`}
              className="mt-4 inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg"
            >
              تسجيل الدخول
            </Link>
          </section>
        ) : error ? (
          <ErrorState
            title="تعذر تحميل تفاصيل الحجز"
            description={error}
            onRetry={() => setReloadNonce((n) => n + 1)}
          />
        ) : booking ? (
          <div className="flex flex-col gap-5">
            {/* Booking Header & Decoupled Status Pills */}
            <section
              aria-labelledby="booking-code-heading"
              className="flex flex-col gap-4 rounded-card-lg border border-hairline bg-card p-5 shadow-card"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 id="booking-code-heading" className="text-2xl font-semibold text-primary">
                    حجز <Bdi mono ltr>{booking.bookingCode}</Bdi>
                  </h1>
                  <p className="mt-1 text-sm text-secondary">
                    <Bdi>{booking.pickupAddress ?? booking.trip?.originNameAr ?? 'الانطلاق'}</Bdi> ←{' '}
                    <Bdi>{booking.dropoffAddress ?? booking.trip?.destinationNameAr ?? 'الوجهة'}</Bdi>
                  </p>
                </div>

                <div className="text-end">
                  <div className="text-xl font-semibold text-primary tabular-nums">
                    <Bdi mono>{formatEgpCurrency(booking.totalAmount, 'ar-EG')}</Bdi>
                  </div>
                  <div className="mt-0.5 text-[13px] text-secondary">
                    {booking.bookingType === BookingType.FULL_VEHICLE ? (
                      'مركبة كاملة'
                    ) : (
                      <>
                        <span>عدد المقاعد: {booking.seatCount}</span>
                        {booking.seatNumbers.length > 0 ? (
                          <>
                            {' '}
                            (<Bdi mono ltr>{booking.seatNumbers.join(', ')}</Bdi>)
                          </>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t border-hairline pt-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-[13px] text-muted">الحجز:</span>
                  <StatusBadge domain="booking" status={booking.status} />
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-[13px] text-muted">الدفع:</span>
                  <StatusBadge domain="payment" status={booking.paymentStatus} />
                </span>
                {booking.trip ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-[13px] text-muted">الرحلة:</span>
                    <StatusBadge domain="trip" status={booking.trip.status} />
                  </span>
                ) : null}
                {booking.status === BookingStatus.PENDING && booking.holdExpiresAt ? (
                  <span className="rounded-tag bg-status-warning-bg px-2.5 py-1 text-[13px] font-medium text-status-warning tabular-nums">
                    مهلة السداد المتبقية:{' '}
                    <Bdi mono ltr>{formatRemainingSeconds(booking.holdExpiresAt, nowMs)}</Bdi>
                  </span>
                ) : null}
              </div>

              {booking.trip?.scheduledDepartureAt ? (
                <div className="flex flex-wrap items-center gap-4 text-sm text-secondary">
                  <span className="inline-flex items-center gap-1.5">
                    <DirectionalIcon icon={Calendar} size={16} />
                    <span>موعد الانطلاق:</span>
                    <Bdi mono ltr>
                      {formatCairoDateTime(booking.trip.scheduledDepartureAt, 'ar-EG')}
                    </Bdi>
                  </span>
                </div>
              ) : null}
            </section>

            {/* Payment Execution Panel */}
            <BookingPaymentPanel
              booking={booking}
              paymentStatusInfo={paymentStatusInfo}
              highlightPrompt={wantsPayFocus}
              onPaymentUpdated={refreshBookingAndPayment}
            />

            {/* Live Trip Tracking & Milestone Stepper */}
            <section
              aria-labelledby="tracking-heading"
              className="flex flex-col gap-4 rounded-card-lg border border-hairline bg-card p-5 shadow-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="tracking-heading" className="text-lg font-semibold text-primary">
                  متابعة الرحلة والموقع المباشر
                </h2>
                {trackingAllowed && liveMarker ? (
                  <FreshnessBadge
                    freshness={liveMarker.locationFreshness}
                    recordedAt={liveMarker.recordedAt}
                    positionSource={liveMarker.positionSource}
                    manualZoneNameAr={liveMarker.manualZoneNameAr}
                    telemetryMode={liveMarker.telemetryMode}
                  />
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-tag bg-raised px-2.5 py-1 text-[13px] text-secondary">
                    <DirectionalIcon icon={MapPin} size={14} />
                    <span>يبدأ التتبع المباشر عند تعيين السائق وانطلاق الرحلة</span>
                  </span>
                )}
              </div>

              {/* RTL Milestone Stepper */}
              <ol
                aria-label="مراحل تنفيذ الرحلة"
                className="grid gap-2 sm:grid-cols-4"
              >
                {TRACKING_MILESTONES.map((stepStatus, idx) => {
                  const completed = activeMilestoneIndex >= idx;
                  return (
                    <li
                      key={stepStatus}
                      className={cn(
                        'flex items-center gap-2 rounded-control border px-3 py-2 text-[13px] font-medium',
                        completed
                          ? 'border-accent-primary bg-accent-primary-subtle/30 text-primary'
                          : 'border-hairline bg-canvas text-muted',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[12px]',
                          completed
                            ? 'bg-accent-primary text-accent-primary-fg'
                            : 'bg-raised text-muted',
                        )}
                      >
                        {completed ? <DirectionalIcon icon={Check} size={12} /> : idx + 1}
                      </span>
                      <span>{TRIP_STATUS_META[stepStatus].labelAr}</span>
                    </li>
                  );
                })}
              </ol>

              <FleetMap
                vehicles={mapVehicles}
                pickup={pickupCoord}
                destination={destinationCoord}
                showCairoPresets={false}
                showGeolocationButton={false}
                heightClassName="h-[300px] sm:h-[380px]"
              />
            </section>

            {/* Cancellation Policy & Action */}
            {CANCELLABLE_STATUSES.has(booking.status) ? (
              <section
                aria-labelledby="cancel-policy-heading"
                className="flex flex-wrap items-center justify-between gap-4 rounded-card-lg border border-hairline bg-card p-5 shadow-card"
              >
                <div>
                  <h2 id="cancel-policy-heading" className="text-base font-semibold text-primary">
                    سياسة الإلغاء
                  </h2>
                  {booking.cancellationQuote ? (
                    <p className="mt-1 text-sm text-secondary">
                      {booking.cancellationQuote.penaltyPercent === 0 ? (
                        'إلغاء مجاني متاح حالياً دون رسوم'
                      ) : (
                        <>
                          رسوم الإلغاء الحالية{' '}
                          <Bdi ltr mono>{`${booking.cancellationQuote.penaltyPercent}%`}</Bdi> (
                          <Bdi mono>
                            {formatEgpCurrency(booking.cancellationQuote.penaltyEgp, 'ar-EG')}
                          </Bdi>
                          ) — المبلغ المسترد المؤهل{' '}
                          <Bdi mono>
                            {formatEgpCurrency(booking.cancellationQuote.refundEligibleEgp, 'ar-EG')}
                          </Bdi>
                        </>
                      )}
                    </p>
                  ) : (
                    <p className="mt-1 text-sm text-secondary">
                      يمكنك إلغاء الحجز وتُطبق شروط الإلغاء المعتمدة حسب توقيت الرحلة
                    </p>
                  )}
                </div>
                <Button variant="danger" size="md" onClick={() => setCancelDialogOpen(true)}>
                  إلغاء الحجز
                </Button>
              </section>
            ) : null}

            {/* Status History */}
            {booking.statusHistory.length > 0 ? (
              <section
                aria-labelledby="history-heading"
                className="rounded-card-lg border border-hairline bg-card p-5 shadow-card"
              >
                <h2 id="history-heading" className="text-base font-semibold text-primary">
                  سجل حالات الحجز
                </h2>
                <ul className="mt-3 flex flex-col gap-2.5">
                  {booking.statusHistory.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge domain="booking" status={item.toStatus} />
                        {item.reason ? <span className="text-secondary">{item.reason}</span> : null}
                      </div>
                      <Bdi mono ltr className="text-[13px] text-muted">
                        {formatCairoDateTime(item.createdAt, 'ar-EG')}
                      </Bdi>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}
      </main>

      <ConfirmDialog
        open={cancelDialogOpen}
        title="تأكيد إلغاء الحجز"
        description={
          booking?.cancellationQuote && booking.cancellationQuote.penaltyPercent > 0
            ? `سيتم تطبيق رسوم إلغاء بنسبة ${booking.cancellationQuote.penaltyPercent}% (${formatEgpCurrency(booking.cancellationQuote.penaltyEgp, 'ar-EG')}). هل تريد المتابعة؟`
            : 'هل تريد إلغاء هذا الحجز وتحرير المقاعد؟'
        }
        confirmLabel="تأكيد الإلغاء"
        cancelLabel="تراجع"
        variant="danger"
        loading={cancelling}
        onConfirm={handleConfirmCancelBooking}
        onCancel={() => setCancelDialogOpen(false)}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="cancel-booking-reason" className="text-sm font-medium text-primary">
            سبب الإلغاء (اختياري)
          </label>
          <input
            id="cancel-booking-reason"
            type="text"
            maxLength={500}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            className="sf-input px-3 text-base"
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}
