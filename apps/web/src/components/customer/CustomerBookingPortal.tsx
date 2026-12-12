'use client';

import {
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  PaymentMethod,
  TripKind,
  TripRequestStatus,
} from '@smart-fleet/shared';
import { Crosshair, List, Map as MapIcon, Minus, Plus } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FleetMap, type MapRouteStopPin } from '@/components/map/FleetMap';
import { CAIRO_PRESETS, type MapCoordinate } from '@/components/map/map-geometry';
import {
  Bdi,
  BookingStickyCta,
  BottomSheet,
  Button,
  DirectionalIcon,
  ErrorState,
  StatusBadge,
  SuccessState,
  type BottomSheetSnap,
} from '@/components/primitives';
import { ConfirmDialog, PortalHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import {
  cancelMyTripRequest,
  createFixedBooking,
  createFlexibleTripRequest,
  createIdempotencyKey,
  fetchPublicRoutes,
  fetchPublicTrips,
  formatRemainingSeconds,
  getCairoTodayDateString,
  getMyTripRequest,
  isBookableFixedTrip,
  requestBookingQuote,
  resolveCustomerErrorMessage,
  searchMatchingVehicles,
  type BookingQuoteResponseDto,
  type CustomerTripRequestDto,
  type MatchingPublicCandidateDto,
  type PublicRouteDto,
  type PublicTripDto,
  type TripRequestUpdatedRealtimePayload,
} from '@/lib/customer-api';
import { usePersistentDraft } from '@/lib/draft-storage';
import { useRealtimeConnection } from '@/lib/realtime-client';
import { TripResultsList } from './TripResultsList';

interface BookingDraftState extends Record<string, unknown> {
  tripKind: TripKind;
  bookingType: BookingType;
  seatCount: number;
  pickup: MapCoordinate;
  pickupAddress: string;
  destination: MapCoordinate;
  destinationAddress: string;
  selectedRouteId: string;
  departureDate: string;
  paymentMethod: PaymentMethod;
  notes: string;
}

const DEFAULT_PICKUP_PRESET =
  CAIRO_PRESETS.find((p) => p.code === 'MAADI') ?? CAIRO_PRESETS[0]!;
const DEFAULT_DEST_PRESET =
  CAIRO_PRESETS.find((p) => p.code === 'FIFTH_SETTLEMENT') ?? CAIRO_PRESETS[1]!;

const INITIAL_DRAFT: BookingDraftState = {
  tripKind: TripKind.FIXED_ROUTE,
  bookingType: BookingType.SEAT,
  seatCount: 1,
  pickup: {
    latitude: DEFAULT_PICKUP_PRESET.latitude,
    longitude: DEFAULT_PICKUP_PRESET.longitude,
  },
  pickupAddress: DEFAULT_PICKUP_PRESET.nameAr,
  destination: {
    latitude: DEFAULT_DEST_PRESET.latitude,
    longitude: DEFAULT_DEST_PRESET.longitude,
  },
  destinationAddress: DEFAULT_DEST_PRESET.nameAr,
  selectedRouteId: '',
  departureDate: '',
  paymentMethod: PaymentMethod.CASH,
  notes: '',
};

export interface CustomerBookingPortalProps {
  defaultTripKind?: TripKind;
  pageSubtitle?: string;
  draftKey?: string;
}

export function CustomerBookingPortal({
  defaultTripKind = TripKind.FIXED_ROUTE,
  pageSubtitle = 'حجز وتتبع الرحلات',
  draftKey = 'customer-booking',
}: CustomerBookingPortalProps) {
  const router = useRouter();
  const pathname = usePathname() || '/book';
  const searchParams = useSearchParams();
  const { user, accessToken, branding, isAuthenticated } = useAuth();

  const { draft, updateDraft, clearDraft, restoredFromDraft } = usePersistentDraft<BookingDraftState>(
    draftKey,
    { ...INITIAL_DRAFT, tripKind: defaultTripKind },
  );

  const [mobileView, setMobileView] = useState<'map' | 'list'>('map');
  const [sheetSnap, setSheetSnap] = useState<BottomSheetSnap>('half');
  const [mapSelectionMode, setMapSelectionMode] = useState<'pickup' | 'destination'>('pickup');
  const [geoPending, setGeoPending] = useState(false);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);

  const [routes, setRoutes] = useState<PublicRouteDto[]>([]);
  const [trips, setTrips] = useState<PublicTripDto[]>([]);
  const [matchingResults, setMatchingResults] = useState<MatchingPublicCandidateDto[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [selectedTripId, setSelectedTripId] = useState<string | null>(() =>
    searchParams.get('tripId'),
  );
  const [pickupStopSelection, setPickupStopSelection] = useState<{
    routeId: string;
    stopId: string;
  } | null>(null);
  const [dropoffStopSelection, setDropoffStopSelection] = useState<{
    routeId: string;
    stopId: string;
  } | null>(null);
  const [quote, setQuote] = useState<BookingQuoteResponseDto | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [createdRequest, setCreatedRequest] = useState<CustomerTripRequestDto | null>(null);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancellingRequest, setCancellingRequest] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [reloadNonce, setReloadNonce] = useState(0);

  const hydratedQueryRef = useRef('');
  const selectedTripIdRef = useRef<string | null>(null);

  useEffect(() => {
    selectedTripIdRef.current = selectedTripId;
  }, [selectedTripId]);

  // Hydrate initial search query params passed from `/` quick-search without touching geolocation
  const querySignature = searchParams.toString();
  useEffect(() => {
    if (!querySignature || hydratedQueryRef.current === querySignature) return;
    hydratedQueryRef.current = querySignature;
    const params = new URLSearchParams(querySignature);
    const patch: Partial<BookingDraftState> = {};

    const modeParam = params.get('mode');
    if (modeParam === TripKind.FIXED_ROUTE || modeParam === TripKind.FLEXIBLE_TRIP) {
      patch.tripKind = modeParam;
    }
    const bookingTypeParam = params.get('bookingType');
    if (bookingTypeParam === BookingType.SEAT || bookingTypeParam === BookingType.FULL_VEHICLE) {
      patch.bookingType = bookingTypeParam;
    }
    const seatCountParam = Number.parseInt(params.get('seatCount') ?? '', 10);
    if (Number.isFinite(seatCountParam) && seatCountParam >= 1 && seatCountParam <= 14) {
      patch.seatCount = seatCountParam;
    }
    const pickupParam = params.get('pickupId');
    const pickupPreset = CAIRO_PRESETS.find(
      (p) => p.id === pickupParam || p.code === pickupParam,
    );
    if (pickupPreset) {
      patch.pickup = { latitude: pickupPreset.latitude, longitude: pickupPreset.longitude };
      patch.pickupAddress = pickupPreset.nameAr;
    }
    const destParam = params.get('destinationId');
    const destPreset = CAIRO_PRESETS.find((p) => p.id === destParam || p.code === destParam);
    if (destPreset) {
      patch.destination = { latitude: destPreset.latitude, longitude: destPreset.longitude };
      patch.destinationAddress = destPreset.nameAr;
    }
    const routeIdParam = params.get('routeId');
    if (routeIdParam) {
      patch.selectedRouteId = routeIdParam;
    }
    const tripIdParam = params.get('tripId');
    if (tripIdParam) {
      selectedTripIdRef.current = tripIdParam;
    }

    if (Object.keys(patch).length > 0) {
      updateDraft(patch);
    }
  }, [querySignature, updateDraft]);

  // Countdown tick while a flexible TripRequest is OPEN
  useEffect(() => {
    if (!createdRequest || createdRequest.status !== TripRequestStatus.OPEN) {
      return;
    }
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [createdRequest]);

  // Realtime listener for active trip/request updates when authenticated
  const realtime = useRealtimeConnection({
    enabled: Boolean(isAuthenticated && accessToken),
    token: accessToken,
    handlers: {
      onTripRequestUpdated: (raw) => {
        const event = raw as TripRequestUpdatedRealtimePayload | null;
        if (!event || !createdRequest || event.tripRequestId !== createdRequest.id) return;
        setCreatedRequest((prev) =>
          prev
            ? {
                ...prev,
                status: event.status,
                tripId: event.tripId ?? prev.tripId,
                driverAssigned: event.status === TripRequestStatus.ACCEPTED ? true : prev.driverAssigned,
              }
            : prev,
        );
        if (event.status === TripRequestStatus.ACCEPTED) {
          void getMyTripRequest(event.tripRequestId)
            .then((fresh) => setCreatedRequest(fresh))
            .catch(() => undefined);
        }
      },
      onTripStatusUpdated: () => {
        setReloadNonce((n) => n + 1);
      },
    },
  });

  // Load fixed routes, bookable trips, and matching candidates
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadData() {
      setLoadingCatalog(true);
      setCatalogError(null);
      try {
        const seatParam = draft.bookingType === BookingType.FULL_VEHICLE ? 1 : draft.seatCount;
        const [routesRes, tripsRes, matchingRes] = await Promise.all([
          fetchPublicRoutes({ limit: 50 }, controller.signal),
          fetchPublicTrips(
            {
              ...(draft.selectedRouteId ? { routeId: draft.selectedRouteId } : {}),
              ...(draft.departureDate ? { date: draft.departureDate } : {}),
              seats: seatParam,
              limit: 50,
            },
            controller.signal,
          ),
          searchMatchingVehicles(
            {
              pickup: draft.pickup,
              destination: draft.destination,
              bookingType: draft.bookingType,
              passengerCount: seatParam,
              tripKind: draft.tripKind,
              ...(draft.tripKind === TripKind.FIXED_ROUTE && draft.selectedRouteId
                ? { routeId: draft.selectedRouteId }
                : {}),
              ...(draft.tripKind === TripKind.FIXED_ROUTE && draft.departureDate
                ? { departureDate: draft.departureDate }
                : {}),
              includeExcluded: false,
              limit: 20,
            },
            controller.signal,
          ).catch(() => null),
        ]);

        if (!active) return;

        setRoutes(routesRes.items);
        setTrips(tripsRes.items);
        setMatchingResults(matchingRes?.results ?? []);

        const bookableTrips = tripsRes.items.filter((trip) =>
          isBookableFixedTrip(trip, draft.bookingType, seatParam),
        );
        const currentSelected = selectedTripIdRef.current;
        const nextTripId =
          currentSelected && bookableTrips.some((t) => t.id === currentSelected)
            ? currentSelected
            : (bookableTrips[0]?.id ?? null);
        const nextTrip = bookableTrips.find((t) => t.id === nextTripId) ?? null;
        const nextRouteId = nextTrip ? nextTrip.routeId : draft.selectedRouteId;
        const nextRoute = nextRouteId
          ? (routesRes.items.find((r) => r.id === nextRouteId) ?? null)
          : null;

        setSelectedTripId(nextTripId);
        setPickupStopSelection((prev) => {
          if (!prev || !nextRoute || prev.routeId !== nextRoute.id) return null;
          return nextRoute.stops.some((s) => s.id === prev.stopId && s.pickupAllowed) ? prev : null;
        });
        setDropoffStopSelection((prev) => {
          if (!prev || !nextRoute || prev.routeId !== nextRoute.id) return null;
          return nextRoute.stops.some((s) => s.id === prev.stopId && s.dropoffAllowed) ? prev : null;
        });
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setCatalogError(
          resolveCustomerErrorMessage(err, 'تعذر تحميل الرحلات المتاحة، يرجى المحاولة مجدداً'),
        );
      } finally {
        if (active) {
          setLoadingCatalog(false);
        }
      }
    }

    void loadData();
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    draft.bookingType,
    draft.departureDate,
    draft.destination,
    draft.pickup,
    draft.seatCount,
    draft.selectedRouteId,
    draft.tripKind,
    reloadNonce,
  ]);

  const selectedTrip = useMemo(
    () => trips.find((t) => t.id === selectedTripId) ?? null,
    [selectedTripId, trips],
  );

  const selectedTripAvailable = useMemo(() => {
    if (!selectedTrip) return false;
    const seatParam = draft.bookingType === BookingType.FULL_VEHICLE ? 1 : draft.seatCount;
    return isBookableFixedTrip(selectedTrip, draft.bookingType, seatParam);
  }, [draft.bookingType, draft.seatCount, selectedTrip]);

  const selectedRoute = useMemo(() => {
    const targetRouteId = selectedTrip ? selectedTrip.routeId : draft.selectedRouteId;
    return targetRouteId ? (routes.find((r) => r.id === targetRouteId) ?? null) : null;
  }, [draft.selectedRouteId, routes, selectedTrip]);

  const pickupStops = useMemo(
    () => (selectedRoute?.stops ?? []).filter((s) => s.pickupAllowed),
    [selectedRoute],
  );
  const effectivePickupStopId = useMemo(() => {
    if (!selectedRoute || pickupStops.length === 0) return '';
    if (
      pickupStopSelection &&
      pickupStopSelection.routeId === selectedRoute.id &&
      pickupStops.some((s) => s.id === pickupStopSelection.stopId)
    ) {
      return pickupStopSelection.stopId;
    }
    return pickupStops[0]!.id;
  }, [pickupStopSelection, pickupStops, selectedRoute]);

  const dropoffStops = useMemo(() => {
    if (!selectedRoute) return [];
    const pickupOrder =
      pickupStops.find((s) => s.id === effectivePickupStopId)?.stopOrder ?? -1;
    return selectedRoute.stops.filter(
      (s) => s.dropoffAllowed && s.stopOrder > pickupOrder,
    );
  }, [effectivePickupStopId, pickupStops, selectedRoute]);

  const effectiveDropoffStopId = useMemo(() => {
    if (!selectedRoute || dropoffStops.length === 0) return '';
    if (
      dropoffStopSelection &&
      dropoffStopSelection.routeId === selectedRoute.id &&
      dropoffStops.some((s) => s.id === dropoffStopSelection.stopId)
    ) {
      return dropoffStopSelection.stopId;
    }
    return dropoffStops[0]!.id;
  }, [dropoffStopSelection, dropoffStops, selectedRoute]);

  // Fetch authoritative server quote whenever booking parameters change
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function fetchQuote() {
      if (draft.tripKind === TripKind.FIXED_ROUTE && (!selectedTrip || !selectedTripAvailable)) {
        setQuoteLoading(false);
        setQuote(null);
        return;
      }

      setQuoteLoading(true);
      try {
        const res =
          draft.tripKind === TripKind.FIXED_ROUTE && selectedTrip
            ? await requestBookingQuote(
                {
                  tripId: selectedTrip.id,
                  bookingType: draft.bookingType,
                  ...(draft.bookingType === BookingType.SEAT
                    ? { seatCount: draft.seatCount }
                    : {}),
                  ...(effectivePickupStopId ? { pickupStopId: effectivePickupStopId } : {}),
                  ...(effectiveDropoffStopId ? { dropoffStopId: effectiveDropoffStopId } : {}),
                },
                controller.signal,
              )
            : await requestBookingQuote(
                {
                  tripKind: 'FLEXIBLE_TRIP',
                  bookingType: draft.bookingType,
                  ...(draft.bookingType === BookingType.SEAT
                    ? { seatCount: draft.seatCount }
                    : {}),
                  pickup: draft.pickup,
                  destination: draft.destination,
                },
                controller.signal,
              );
        if (active) {
          setQuote(res);
        }
      } catch {
        if (active) {
          setQuote(null);
        }
      } finally {
        if (active) {
          setQuoteLoading(false);
        }
      }
    }

    void fetchQuote();
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    draft.bookingType,
    draft.destination,
    draft.pickup,
    draft.seatCount,
    draft.tripKind,
    effectiveDropoffStopId,
    effectivePickupStopId,
    selectedTrip,
    selectedTripAvailable,
  ]);

  // Strict privacy: Geolocation executes ONLY when user explicitly taps "استخدام موقعي الحالي"
  const handleExplicitGeolocation = useCallback(() => {
    setGeoMessage(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoMessage(
        'تحديد الموقع غير مدعوم في هذا المتصفح، يمكنك اختيار منطقة من القاهرة أو النقر على الخريطة',
      );
      return;
    }

    setGeoPending(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setGeoPending(false);
        const coord: MapCoordinate = {
          latitude: Number(position.coords.latitude.toFixed(6)),
          longitude: Number(position.coords.longitude.toFixed(6)),
        };
        updateDraft({
          pickup: coord,
          pickupAddress: 'موقعي الحالي',
        });
      },
      (err) => {
        setGeoPending(false);
        if (err && err.code === 1) {
          setGeoMessage(
            'تم رفض إذن الموقع، اختر منطقة من القائمة أو حدد نقطة الانطلاق مباشرة على الخريطة',
          );
        } else if (err && err.code === 3) {
          setGeoMessage('انتهت مهلة تحديد الموقع، يمكنك تحديد النقطة يدوياً على الخريطة');
        } else {
          setGeoMessage('تعذر الحصول على الموقع الحالي، اختر نقطة من القائمة أو الخريطة');
        }
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );
  }, [updateDraft]);

  const handleCoordinatePick = useCallback(
    (coord: MapCoordinate, _source: 'map-click' | 'preset' | 'geolocation', label?: string) => {
      const resolvedLabel =
        label ?? `نقطة محددة (${coord.latitude.toFixed(4)}, ${coord.longitude.toFixed(4)})`;
      if (mapSelectionMode === 'pickup') {
        updateDraft({ pickup: coord, pickupAddress: resolvedLabel });
      } else {
        updateDraft({ destination: coord, destinationAddress: resolvedLabel });
      }
    },
    [mapSelectionMode, updateDraft],
  );

  const handlePrimarySubmit = useCallback(async () => {
    setSubmitError(null);
    setConflictError(null);

    if (!isAuthenticated || !user) {
      const target = querySignature ? `${pathname}?${querySignature}` : pathname;
      router.push(`/login?redirect=${encodeURIComponent(target)}`);
      return;
    }

    if (draft.tripKind === TripKind.FIXED_ROUTE) {
      if (!selectedTrip || !selectedTripAvailable) {
        setSubmitError('يرجى اختيار رحلة متاحة أولاً');
        return;
      }

      setSubmitting(true);
      try {
        const key = createIdempotencyKey();
        const booking = await createFixedBooking(
          {
            tripId: selectedTrip.id,
            bookingType: draft.bookingType,
            ...(draft.bookingType === BookingType.SEAT ? { seatCount: draft.seatCount } : {}),
            paymentMethod: draft.paymentMethod,
            ...(effectivePickupStopId ? { pickupStopId: effectivePickupStopId } : {}),
            ...(effectiveDropoffStopId ? { dropoffStopId: effectiveDropoffStopId } : {}),
            ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
          },
          key,
        );
        clearDraft();
        if (booking.paymentMethod === PaymentMethod.ONLINE && booking.status === 'PENDING') {
          router.push(`/bookings/${booking.id}?pay=1`);
        } else {
          router.push(`/bookings/${booking.id}`);
        }
      } catch (err) {
        const msg = resolveCustomerErrorMessage(err, 'تعذر إتمام الحجز، يرجى المحاولة مجدداً');
        const statusCode =
          err && typeof err === 'object' && 'statusCode' in err ? Number(err.statusCode) : 0;
        if (statusCode === 409) {
          setConflictError(msg);
        } else {
          setSubmitError(msg);
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (draft.pickupAddress.trim().length < 2 || draft.destinationAddress.trim().length < 2) {
      setSubmitError('يرجى إدخال عنوان الانطلاق والوجهة بوضوح');
      return;
    }

    setSubmitting(true);
    try {
      const request = await createFlexibleTripRequest({
        pickup: draft.pickup,
        pickupAddress: draft.pickupAddress,
        destination: draft.destination,
        destinationAddress: draft.destinationAddress,
        bookingType: draft.bookingType,
        ...(draft.bookingType === BookingType.SEAT ? { seatCount: draft.seatCount } : {}),
        preferredPaymentMethod: draft.paymentMethod,
        ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
      });
      setCreatedRequest(request);
    } catch (err) {
      setSubmitError(resolveCustomerErrorMessage(err, 'تعذر إرسال طلب الرحلة المرنة'));
    } finally {
      setSubmitting(false);
    }
  }, [
    clearDraft,
    draft.bookingType,
    draft.destination,
    draft.destinationAddress,
    draft.notes,
    draft.paymentMethod,
    draft.pickup,
    draft.pickupAddress,
    draft.seatCount,
    draft.tripKind,
    effectiveDropoffStopId,
    effectivePickupStopId,
    isAuthenticated,
    pathname,
    querySignature,
    router,
    selectedTrip,
    selectedTripAvailable,
    user,
  ]);

  const handleConfirmCancelRequest = useCallback(async () => {
    if (!createdRequest) return;
    setCancellingRequest(true);
    try {
      const cancelled = await cancelMyTripRequest(createdRequest.id, 'إلغاء بواسطة العميل');
      setCreatedRequest(cancelled);
      setCancelDialogOpen(false);
    } catch (err) {
      setSubmitError(resolveCustomerErrorMessage(err, 'تعذر إلغاء طلب الرحلة'));
      setCancelDialogOpen(false);
    } finally {
      setCancellingRequest(false);
    }
  }, [createdRequest]);

  const mapStops: MapRouteStopPin[] = useMemo(
    () =>
      (selectedRoute?.stops ?? []).map((stop) => ({
        id: stop.id,
        stopOrder: stop.stopOrder,
        nameAr: stop.nameAr,
        latitude: stop.latitude,
        longitude: stop.longitude,
        pickupAllowed: stop.pickupAllowed,
        dropoffAllowed: stop.dropoffAllowed,
      })),
    [selectedRoute],
  );

  const matchingQuote = useMemo(() => {
    if (!quote || quote.tripKind !== draft.tripKind) return null;
    if (draft.tripKind === TripKind.FIXED_ROUTE) {
      if (!selectedTrip || !selectedTripAvailable || quote.tripId !== selectedTrip.id) return null;
    }
    return quote;
  }, [draft.tripKind, quote, selectedTrip, selectedTripAvailable]);

  const isQuoteLoading =
    quoteLoading && (draft.tripKind !== TripKind.FIXED_ROUTE || selectedTripAvailable);

  const computedTotalAmount = useMemo(() => {
    if (matchingQuote?.totalAmount) return matchingQuote.totalAmount;
    if (draft.tripKind === TripKind.FIXED_ROUTE && selectedTrip) {
      if (draft.bookingType === BookingType.FULL_VEHICLE) {
        return selectedTrip.fullVehiclePrice;
      }
      return (Number(selectedTrip.seatPrice) * draft.seatCount).toFixed(2);
    }
    return '0.00';
  }, [draft.bookingType, draft.seatCount, draft.tripKind, matchingQuote, selectedTrip]);

  const holdMinutes = Math.max(1, Math.round(branding.holdTtlSeconds / 60));

  const ctaLabel =
    draft.tripKind === TripKind.FIXED_ROUTE
      ? isAuthenticated
        ? 'تأكيد الحجز'
        : 'متابعة وتسجيل الدخول للحجز'
      : isAuthenticated
        ? 'إرسال طلب الرحلة المرنة'
        : 'تسجيل الدخول لإرسال الطلب';

  const handleToggleMobileView = () => {
    setMobileView((prev) => {
      const next = prev === 'map' ? 'list' : 'map';
      setSheetSnap(next === 'list' ? 'expanded' : 'half');
      return next;
    });
  };

  return (
    <div className="min-h-screen bg-canvas text-primary">
      <PortalHeader
        subtitle={pageSubtitle}
        connectionState={isAuthenticated ? realtime.connectionState : undefined}
        onRetryConnection={realtime.reconnect}
        rightSlot={
          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              href="/trips"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-secondary hover:bg-raised hover:text-primary"
            >
              الخطوط الثابتة
            </Link>
            <Link
              href="/bookings"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-secondary hover:bg-raised hover:text-primary"
            >
              حجوزاتي
            </Link>
          </div>
        }
      />

      <main id="main-content" className="mx-auto max-w-7xl px-3 py-4 sm:px-6">
        {/* Top Floating Summary & Mobile Map/List View Switch */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-card border border-hairline bg-card px-4 py-2.5 shadow-control">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-primary">
              <Bdi>{draft.pickupAddress}</Bdi> ← <Bdi>{draft.destinationAddress}</Bdi>
            </div>
            {restoredFromDraft ? (
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[13px] text-secondary">
                <span>تم استعادة مسودة بحثك تلقائياً</span>
                <button
                  type="button"
                  onClick={clearDraft}
                  className="inline-flex min-h-[44px] items-center text-[13px] font-medium text-accent-primary hover:underline"
                >
                  مسح المسودة
                </button>
              </div>
            ) : null}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={handleToggleMobileView}
            className="md:hidden"
          >
            <DirectionalIcon icon={mobileView === 'map' ? List : MapIcon} size={16} />
            <span>{mobileView === 'map' ? 'عرض القائمة' : 'عرض الخريطة'}</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-[440px_1fr] md:items-start">
          {/* Interactive Map Canvas */}
          <div
            className={cn(
              'min-w-0 md:order-2 md:sticky md:top-4',
              mobileView === 'list' && 'hidden md:block',
            )}
          >
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-card border border-hairline bg-card p-2 shadow-control">
              <span className="px-2 text-[13px] font-medium text-secondary">تحديد على الخريطة:</span>
              <button
                type="button"
                aria-pressed={mapSelectionMode === 'pickup'}
                onClick={() => setMapSelectionMode('pickup')}
                className={cn(
                  'inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium',
                  mapSelectionMode === 'pickup'
                    ? 'bg-accent-signal text-accent-signal-fg'
                    : 'bg-raised text-primary hover:bg-card',
                )}
              >
                نقطة الانطلاق
              </button>
              <button
                type="button"
                aria-pressed={mapSelectionMode === 'destination'}
                onClick={() => setMapSelectionMode('destination')}
                className={cn(
                  'inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium',
                  mapSelectionMode === 'destination'
                    ? 'bg-accent-primary text-accent-primary-fg'
                    : 'bg-raised text-primary hover:bg-card',
                )}
              >
                الوجهة
              </button>
            </div>

            <FleetMap
              selectionMode={mapSelectionMode}
              onCoordinatePick={handleCoordinatePick}
              pickup={{ ...draft.pickup, label: draft.pickupAddress }}
              destination={{ ...draft.destination, label: draft.destinationAddress }}
              stops={draft.tripKind === TripKind.FIXED_ROUTE ? mapStops : []}
              encodedPolyline={
                draft.tripKind === TripKind.FIXED_ROUTE
                  ? (selectedRoute?.encodedPolyline ?? null)
                  : null
              }
              showGeolocationButton={false}
              heightClassName="h-[280px] sm:h-[360px] md:h-[560px]"
            />
          </div>

          {/* Mobile Draggable BottomSheet -> Desktop Scrollable Booking Rail */}
          <div className="min-w-0 md:order-1">
            <BottomSheet
              snap={sheetSnap}
              onSnapChange={setSheetSnap}
              title={
                draft.tripKind === TripKind.FIXED_ROUTE
                  ? 'حجز الخطوط الثابتة'
                  : 'طلب رحلة مرنة'
              }
              subtitle={isQuoteLoading ? 'جارٍ تسعير الطلب' : undefined}
              className="md:h-auto md:max-h-[calc(100dvh-100px)] md:rounded-card-lg"
              footer={
                <BookingStickyCta
                  position="static"
                  amount={computedTotalAmount}
                  ctaLabel={ctaLabel}
                  summaryLabel={
                    draft.tripKind === TripKind.FIXED_ROUTE
                      ? 'إجمالي الحجز (شامل الخطة)'
                      : 'التقدير المبدئي للأجرة'
                  }
                  hintText={
                    draft.tripKind === TripKind.FIXED_ROUTE
                      ? `يتم حجز المقاعد مؤقتاً لمدة ${holdMinutes} دقائق عند الدفع الإلكتروني`
                      : 'يُرسل الطلب إلى فريق التشغيل والسائقين المؤهلين'
                  }
                  disabled={
                    submitting ||
                    (draft.tripKind === TripKind.FIXED_ROUTE &&
                      (!selectedTrip || !selectedTripAvailable))
                  }
                  loading={submitting}
                  tone={draft.tripKind === TripKind.FLEXIBLE_TRIP ? 'signal' : 'primary'}
                  onConfirm={() => {
                    void handlePrimarySubmit();
                  }}
                />
              }
            >
              <div className="flex flex-col gap-5">
                {/* Mode Tabs: FIXED_ROUTE vs FLEXIBLE_TRIP */}
                <div
                  role="tablist"
                  aria-label="نوع الرحلة"
                  className="grid grid-cols-2 gap-2 rounded-card border border-hairline bg-raised p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={draft.tripKind === TripKind.FIXED_ROUTE}
                    onClick={() => updateDraft({ tripKind: TripKind.FIXED_ROUTE })}
                    className={cn(
                      'inline-flex min-h-[44px] items-center justify-center rounded-control px-3 text-sm font-semibold transition-colors duration-fast ease-standard',
                      draft.tripKind === TripKind.FIXED_ROUTE
                        ? 'bg-card text-accent-primary shadow-control'
                        : 'text-secondary hover:text-primary',
                    )}
                  >
                    الخطوط الثابتة
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={draft.tripKind === TripKind.FLEXIBLE_TRIP}
                    onClick={() => updateDraft({ tripKind: TripKind.FLEXIBLE_TRIP })}
                    className={cn(
                      'inline-flex min-h-[44px] items-center justify-center rounded-control px-3 text-sm font-semibold transition-colors duration-fast ease-standard',
                      draft.tripKind === TripKind.FLEXIBLE_TRIP
                        ? 'bg-card text-accent-signal shadow-control'
                        : 'text-secondary hover:text-primary',
                    )}
                  >
                    الرحلات المرنة
                  </button>
                </div>

                {/* Pickup & Destination + Opt-In Geolocation */}
                <div className="flex flex-col gap-3 rounded-card border border-hairline bg-canvas p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-primary">نقاط الانطلاق والوصول</span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={geoPending}
                      onClick={handleExplicitGeolocation}
                    >
                      <DirectionalIcon icon={Crosshair} size={16} />
                      <span>{geoPending ? 'جارٍ التحديد' : 'استخدام موقعي الحالي'}</span>
                    </Button>
                  </div>

                  {geoMessage ? (
                    <div
                      role="status"
                      aria-live="polite"
                      className="rounded-control border border-hairline px-3 py-2 text-[13px] font-medium"
                      style={{
                        backgroundColor: 'var(--status-warning-bg)',
                        color: 'var(--status-warning)',
                      }}
                    >
                      {geoMessage}
                    </div>
                  ) : null}

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="booking-pickup-address" className="text-sm font-medium text-primary">
                      عنوان نقطة الانطلاق
                    </label>
                    <input
                      id="booking-pickup-address"
                      name="pickupAddress"
                      type="text"
                      value={draft.pickupAddress}
                      onChange={(e) => updateDraft({ pickupAddress: e.target.value })}
                      className="sf-input px-3 text-base"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="booking-dest-address" className="text-sm font-medium text-primary">
                      عنوان الوجهة
                    </label>
                    <input
                      id="booking-dest-address"
                      name="destinationAddress"
                      type="text"
                      value={draft.destinationAddress}
                      onChange={(e) => updateDraft({ destinationAddress: e.target.value })}
                      className="sf-input px-3 text-base"
                    />
                  </div>
                </div>

                {/* Booking Type (SEAT vs FULL_VEHICLE) + Seat Stepper */}
                <fieldset className="flex flex-col gap-3 rounded-card border border-hairline bg-canvas p-3.5">
                  <legend className="px-1 text-sm font-semibold text-primary">نوع الحجز</legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-card px-3 text-sm font-medium text-primary">
                      <input
                        type="radio"
                        name="portal-booking-type"
                        value={BookingType.SEAT}
                        checked={draft.bookingType === BookingType.SEAT}
                        onChange={() => updateDraft({ bookingType: BookingType.SEAT })}
                      />
                      <span>حجز مقعد</span>
                    </label>
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-card px-3 text-sm font-medium text-primary">
                      <input
                        type="radio"
                        name="portal-booking-type"
                        value={BookingType.FULL_VEHICLE}
                        checked={draft.bookingType === BookingType.FULL_VEHICLE}
                        onChange={() => updateDraft({ bookingType: BookingType.FULL_VEHICLE })}
                      />
                      <span>حجز المركبة بالكامل</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label htmlFor="seat-count-input" className="text-sm font-medium text-primary">
                      عدد المقاعد المطلوبة
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="تقليل عدد المقاعد"
                        disabled={draft.bookingType === BookingType.FULL_VEHICLE || draft.seatCount <= 1}
                        onClick={() => updateDraft({ seatCount: Math.max(1, draft.seatCount - 1) })}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control border border-hairline bg-card text-primary hover:bg-raised disabled:opacity-50"
                      >
                        <DirectionalIcon icon={Minus} size={16} />
                      </button>
                      <input
                        id="seat-count-input"
                        data-testid="seat-count-input"
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        disabled={draft.bookingType === BookingType.FULL_VEHICLE}
                        value={
                          draft.bookingType === BookingType.FULL_VEHICLE
                            ? '—'
                            : String(draft.seatCount)
                        }
                        onChange={(e) => {
                          const parsed = Number.parseInt(e.target.value.replace(/\D/g, ''), 10);
                          if (Number.isFinite(parsed)) {
                            updateDraft({ seatCount: Math.max(1, Math.min(14, parsed)) });
                          }
                        }}
                        className="sf-input w-16 px-2 !text-center font-mono text-base tabular-nums disabled:opacity-50"
                      />
                      <button
                        type="button"
                        aria-label="زيادة عدد المقاعد"
                        disabled={draft.bookingType === BookingType.FULL_VEHICLE || draft.seatCount >= 14}
                        onClick={() => updateDraft({ seatCount: Math.min(14, draft.seatCount + 1) })}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control border border-hairline bg-card text-primary hover:bg-raised disabled:opacity-50"
                      >
                        <DirectionalIcon icon={Plus} size={16} />
                      </button>
                    </div>
                  </div>
                </fieldset>

                {/* Fixed Route Filters */}
                {draft.tripKind === TripKind.FIXED_ROUTE ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <label htmlFor="route-filter" className="text-sm font-medium text-primary">
                        تصفية حسب الخط
                      </label>
                      <select
                        id="route-filter"
                        value={draft.selectedRouteId}
                        onChange={(e) => {
                          updateDraft({ selectedRouteId: e.target.value });
                          setPickupStopSelection(null);
                          setDropoffStopSelection(null);
                        }}
                        className="sf-input w-full min-w-0 px-3 text-base"
                      >
                        <option value="">جميع الخطوط النشطة</option>
                        {routes.map((route) => (
                          <option key={route.id} value={route.id}>
                            {route.nameAr}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <label htmlFor="departure-date" className="text-sm font-medium text-primary">
                        تاريخ الرحلة (توقيت القاهرة)
                      </label>
                      <input
                        id="departure-date"
                        type="date"
                        dir="ltr"
                        min={getCairoTodayDateString()}
                        value={draft.departureDate}
                        onChange={(e) => updateDraft({ departureDate: e.target.value })}
                        className="sf-input w-full min-w-0 px-3 font-mono text-base tabular-nums"
                      />
                    </div>
                  </div>
                ) : null}

                {/* Concurrency 409 / Submit Errors */}
                {conflictError ? (
                  <ErrorState
                    title="تم حجز المقعد أو المركبة للتو"
                    description={conflictError}
                    retryLabel="تحديث المركبات المتاحة"
                    onRetry={() => {
                      setConflictError(null);
                      setReloadNonce((n) => n + 1);
                    }}
                  />
                ) : null}

                {submitError ? (
                  <div
                    role="alert"
                    className="rounded-control border border-hairline px-3.5 py-2.5 text-sm font-medium"
                    style={{
                      backgroundColor: 'var(--status-danger-bg)',
                      color: 'var(--status-danger)',
                    }}
                  >
                    {submitError}
                  </div>
                ) : null}

                {/* Flexible TripRequest Live Waiting Card */}
                {createdRequest ? (
                  <section
                    aria-label="حالة طلب الرحلة المرنة"
                    className="flex flex-col gap-3 rounded-card border border-hairline bg-card p-4 shadow-card"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-base font-semibold text-primary">
                        طلب رحلة مرنة مرسل
                      </h3>
                      <StatusBadge domain="tripRequest" status={createdRequest.status} />
                    </div>

                    <p className="text-sm text-secondary">
                      من <Bdi>{createdRequest.pickupAddress}</Bdi> إلى{' '}
                      <Bdi>{createdRequest.destinationAddress}</Bdi> — السعر التقديري{' '}
                      <Bdi mono>{formatEgpCurrency(createdRequest.quotedPrice, 'ar-EG')}</Bdi>
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
                      <span>
                        {createdRequest.driverAssigned
                          ? 'تم قبول الطلب وتعيين سائق للرحلة'
                          : 'بانتظار الإسناد اليدوي أو قبول أحد السائقين المؤهلين'}
                      </span>
                      {createdRequest.status === TripRequestStatus.OPEN ? (
                        <Bdi mono ltr>
                          صلاحية الطلب: {formatRemainingSeconds(createdRequest.expiresAt, nowMs)}
                        </Bdi>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {createdRequest.booking ? (
                        <Link
                          href={`/bookings/${createdRequest.booking.id}`}
                          className="inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg"
                        >
                          الانتقال إلى تفاصيل الحجز
                        </Link>
                      ) : null}
                      <Link
                        href="/bookings"
                        className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-raised px-4 text-sm font-medium text-primary"
                      >
                        عرض جميع الطلبات والحجوزات
                      </Link>
                      {createdRequest.status === TripRequestStatus.OPEN ? (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setCancelDialogOpen(true)}
                        >
                          إلغاء الطلب
                        </Button>
                      ) : null}
                    </div>
                  </section>
                ) : null}

                {/* Trip / Vehicle Results List */}
                <TripResultsList
                  tripKind={draft.tripKind}
                  bookingType={draft.bookingType}
                  seatCount={draft.seatCount}
                  loading={loadingCatalog}
                  error={catalogError}
                  trips={trips}
                  matchingCandidates={matchingResults}
                  selectedTripId={selectedTripId}
                  onSelectTrip={(trip) => {
                    setSelectedTripId(trip.id);
                    setConflictError(null);
                    if (trip.routeId !== selectedTrip?.routeId) {
                      setPickupStopSelection(null);
                      setDropoffStopSelection(null);
                    }
                  }}
                  onRetry={() => setReloadNonce((n) => n + 1)}
                  onSwitchToFlexible={() => updateDraft({ tripKind: TripKind.FLEXIBLE_TRIP })}
                />

                {/* Ordered Stop Selection (Fixed Route) */}
                {draft.tripKind === TripKind.FIXED_ROUTE && selectedTrip && pickupStops.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 rounded-card border border-hairline bg-canvas p-3.5 sm:grid-cols-2">
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <label htmlFor="pickup-stop-select" className="text-sm font-medium text-primary">
                        محطة الركوب
                      </label>
                      <select
                        id="pickup-stop-select"
                        value={effectivePickupStopId}
                        onChange={(e) => {
                          if (!selectedRoute) return;
                          setPickupStopSelection({ routeId: selectedRoute.id, stopId: e.target.value });
                          setDropoffStopSelection(null);
                        }}
                        className="sf-input w-full min-w-0 px-3 text-base"
                      >
                        {pickupStops.map((stop) => (
                          <option key={stop.id} value={stop.id}>
                            {stop.stopOrder}. {stop.nameAr}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <label htmlFor="dropoff-stop-select" className="text-sm font-medium text-primary">
                        محطة النزول
                      </label>
                      <select
                        id="dropoff-stop-select"
                        value={effectiveDropoffStopId}
                        onChange={(e) => {
                          if (!selectedRoute) return;
                          setDropoffStopSelection({ routeId: selectedRoute.id, stopId: e.target.value });
                        }}
                        className="sf-input w-full min-w-0 px-3 text-base"
                      >
                        {dropoffStops.map((stop) => (
                          <option key={stop.id} value={stop.id}>
                            {stop.stopOrder}. {stop.nameAr}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ) : null}

                {/* Payment Method Selection */}
                <fieldset className="flex flex-col gap-2 rounded-card border border-hairline bg-canvas p-3.5">
                  <legend className="px-1 text-sm font-semibold text-primary">طريقة الدفع</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-card px-3 text-sm font-medium text-primary">
                      <input
                        type="radio"
                        name="portal-payment-method"
                        value={PaymentMethod.CASH}
                        checked={draft.paymentMethod === PaymentMethod.CASH}
                        onChange={() => updateDraft({ paymentMethod: PaymentMethod.CASH })}
                      />
                      <span>نقداً عند الصعود</span>
                    </label>
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-card px-3 text-sm font-medium text-primary">
                      <input
                        type="radio"
                        name="portal-payment-method"
                        value={PaymentMethod.ONLINE}
                        checked={draft.paymentMethod === PaymentMethod.ONLINE}
                        onChange={() => updateDraft({ paymentMethod: PaymentMethod.ONLINE })}
                      />
                      <span>الدفع الإلكتروني</span>
                    </label>
                  </div>
                </fieldset>

                {/* Notes */}
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="booking-notes" className="text-sm font-medium text-primary">
                    ملاحظات إضافية للسائق (اختياري)
                  </label>
                  <textarea
                    id="booking-notes"
                    rows={2}
                    maxLength={500}
                    value={draft.notes}
                    onChange={(e) => updateDraft({ notes: e.target.value })}
                    className="sf-input p-3 text-base"
                  />
                </div>

                {selectedTrip && matchingQuote && draft.tripKind === TripKind.FIXED_ROUTE ? (
                  <SuccessState
                    title="ملخص التسعير المعتمد من الخادم"
                    description={`سعر الوحدة ${formatEgpCurrency(matchingQuote.unitPrice, 'ar-EG')} — الإجمالي ${formatEgpCurrency(matchingQuote.totalAmount, 'ar-EG')} لرحلة ${formatCairoDateTime(selectedTrip.scheduledDepartureAt, 'ar-EG', { hour: '2-digit', minute: '2-digit' })}`}
                  />
                ) : matchingQuote && draft.tripKind === TripKind.FLEXIBLE_TRIP ? (
                  <SuccessState
                    title="التسعير التقديري للرحلة المرنة"
                    description={`المسافة التقديرية ${matchingQuote.distanceKm ?? '—'} كم — الإجمالي ${formatEgpCurrency(matchingQuote.totalAmount, 'ar-EG')}`}
                  />
                ) : null}
              </div>
            </BottomSheet>
          </div>
        </div>
      </main>

      <ConfirmDialog
        open={cancelDialogOpen}
        title="إلغاء طلب الرحلة المرنة"
        description="هل تريد إلغاء هذا الطلب المفتوح قبل قبول أحد السائقين؟"
        confirmLabel="تأكيد إلغاء الطلب"
        cancelLabel="تراجع"
        variant="danger"
        loading={cancellingRequest}
        onConfirm={handleConfirmCancelRequest}
        onCancel={() => setCancelDialogOpen(false)}
      />
    </div>
  );
}
