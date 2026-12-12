import {
  BookingType,
  deriveTelemetryMode,
  isManualGpsSource,
  TelemetryMode,
  TripKind,
  TripStatus,
  type BookingStatus,
  type EtaSource,
  type GeoPoint,
  type GpsSource,
  type LocationFreshness,
  type NormalizedPaymentIntent,
  type PaymentMethod,
  type PaymentStatus,
  type TripRequestStatus,
  type UserRole,
  type VehicleExclusionReason,
} from '@smart-fleet/shared';
import { apiClient, ApiRequestError } from './api-client';

export interface RouteStopDto {
  id: string;
  routeId: string;
  stopOrder: number;
  nameAr: string;
  nameEn: string | null;
  latitude: number;
  longitude: number;
  estimatedOffsetMinutes: number;
  pickupAllowed: boolean;
  dropoffAllowed: boolean;
}

export interface PublicRouteDto {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  encodedPolyline: string | null;
  estimatedDistanceMeters: number | null;
  estimatedDurationMinutes: number | null;
  seatPrice: string;
  fullVehiclePrice: string;
  defaultSeatCapacity: number;
  scheduleDays: number[];
  departureTimes: string[];
  stops: RouteStopDto[];
}

export interface PaginatedPublicRoutesResponse {
  items: PublicRouteDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface TripRouteSummaryDto {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  estimatedDurationMinutes: number | null;
}

export interface PublicTripDto {
  id: string;
  tripKind: TripKind;
  status: TripStatus;
  routeId: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  scheduledDepartureAt: string;
  scheduledArrivalAt: string | null;
  totalSeatCapacity: number;
  availableSeats: number;
  seatPrice: string;
  fullVehiclePrice: string;
  allowSeatBooking: boolean;
  allowFullVehicleBooking: boolean;
  route: TripRouteSummaryDto | null;
}

export interface PaginatedPublicTripsResponse {
  items: PublicTripDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface MatchingRouteSummaryDto {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  originNameAr: string;
  destinationNameAr: string;
}

export interface MatchingVehicleSummaryDto {
  make: string;
  model: string;
  vehicleType: string;
  seatCapacity: number;
}

export interface MatchingPublicCandidateDto {
  vehicleId: string | null;
  tripId: string | null;
  tripKind: TripKind;
  tripStatus: TripStatus | null;
  scheduledDepartureAt: string | null;
  route: MatchingRouteSummaryDto | null;
  vehicle: MatchingVehicleSummaryDto | null;
  eligible: boolean;
  exclusionReasons: VehicleExclusionReason[];
  score: number;
  pickupDistanceMeters: number | null;
  detourMeters: number | null;
  etaMinutes: number | null;
  etaSource: EtaSource;
  corridorAlignmentScore: number | null;
  availableSeats: number;
  quotedPriceEgp: string;
  locationFreshness: LocationFreshness;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  isManualDispatchEnabled?: boolean;
  telemetryMode?: TelemetryMode | null;
  bookingPolicy?: {
    canBook: boolean;
    reasonCode?: string | null;
  } | null;
  lastGpsRecordedAt: string | null;
}

export interface MatchingSearchResponse {
  etaSource: EtaSource;
  degradedMode: boolean;
  degradedReason: 'MAPS_KEY_MISSING' | 'MAPS_API_UNAVAILABLE' | null;
  generatedAtUtc: string;
  totalCandidates: number;
  eligibleCount: number;
  excludedCount: number;
  results: MatchingPublicCandidateDto[];
}

export interface MatchingSearchRequest {
  pickup: GeoPoint;
  destination?: GeoPoint;
  bookingType: BookingType;
  passengerCount: number;
  tripKind: TripKind | 'ALL';
  routeId?: string;
  departureDate?: string;
  includeExcluded?: false;
  limit?: number;
}

export interface BookingQuoteFixedPayload {
  tripId: string;
  bookingType: BookingType;
  seatCount?: number;
  pickupStopId?: string;
  dropoffStopId?: string;
}

export interface BookingQuoteFlexiblePayload {
  tripKind: 'FLEXIBLE_TRIP';
  bookingType: BookingType;
  seatCount?: number;
  pickup: GeoPoint;
  destination: GeoPoint;
}

export interface BookingQuoteResponseDto {
  pricingSource: 'FIXED_TRIP' | 'PRICING_RULE' | 'DEFAULT_FALLBACK';
  pricingRuleId: string | null;
  tripId: string | null;
  tripKind: TripKind;
  bookingType: BookingType;
  seatCount: number;
  unitPrice: string;
  totalAmount: string;
  currency: string;
  availableSeats: number | null;
  distanceKm: string | null;
}

export interface CreateFixedBookingPayload {
  tripId: string;
  bookingType: BookingType;
  seatCount?: number;
  paymentMethod: PaymentMethod;
  pickupStopId?: string;
  dropoffStopId?: string;
  notes?: string;
}

export interface CreateFlexibleTripRequestPayload {
  pickup: GeoPoint;
  pickupAddress: string;
  destination: GeoPoint;
  destinationAddress: string;
  bookingType: BookingType;
  seatCount?: number;
  preferredPaymentMethod?: PaymentMethod;
  scheduledAt?: string;
  notes?: string;
}

export interface BookingStopSummaryDto {
  id: string;
  stopOrder: number;
  nameAr: string;
  nameEn: string | null;
  latitude: number;
  longitude: number;
  estimatedOffsetMinutes: number;
}

export interface BookingStatusHistoryDto {
  id: string;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  actorRole: UserRole | null;
  reason: string | null;
  createdAt: string;
}

export interface CustomerBookingTripDto {
  id: string;
  tripKind: TripKind;
  status: TripStatus;
  routeId: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  scheduledDepartureAt: string;
  scheduledArrivalAt: string | null;
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  availableSeats: number;
  route: TripRouteSummaryDto | null;
}

export interface CancellationQuoteDto {
  penaltyPercent: number;
  penaltyEgp: string;
  refundEligibleEgp: string;
  policyHoursBeforeDeparture: number;
}

export interface CustomerBookingSummaryDto {
  id: string;
  bookingCode: string;
  customerId: string;
  tripId: string;
  tripRequestId: string | null;
  bookingType: BookingType;
  status: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  seatCount: number;
  unitPrice: string;
  totalAmount: string;
  currency: string;
  pickupStopId: string | null;
  dropoffStopId: string | null;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  notes: string | null;
  holdExpiresAt: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
  seatNumbers: number[];
  trip: CustomerBookingTripDto | null;
}

export interface CustomerBookingDetailDto extends CustomerBookingSummaryDto {
  pickupStop: BookingStopSummaryDto | null;
  dropoffStop: BookingStopSummaryDto | null;
  vehicleAllocation: {
    id: string;
    reservedFrom: string;
    reservedTo: string;
    isActive: boolean;
    releasedAt: string | null;
  } | null;
  statusHistory: BookingStatusHistoryDto[];
  cancellationQuote: CancellationQuoteDto | null;
}

export interface PaginatedCustomerBookingsResponse {
  items: CustomerBookingSummaryDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface TripRequestBookingSummaryDto {
  id: string;
  bookingCode: string;
  status: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  seatCount: number;
  totalAmount: string;
  currency: string;
  holdExpiresAt: string | null;
  confirmedAt: string | null;
}

export interface CustomerTripRequestDto {
  id: string;
  customerId: string;
  bookingType: BookingType;
  seatCount: number;
  status: TripRequestStatus;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
  requestedPickupAt: string;
  preferredPaymentMethod: PaymentMethod;
  quotedPrice: string;
  currency: string;
  notes: string | null;
  expiresAt: string;
  driverAssigned: boolean;
  acceptedAt: string | null;
  rejectionReason: string | null;
  tripId: string | null;
  booking: TripRequestBookingSummaryDto | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  routeEstimate?: {
    distanceMeters: number;
    distanceKm: string;
    etaMinutes: number;
    etaSource: EtaSource;
    pricingSource: 'PRICING_RULE' | 'DEFAULT_FALLBACK';
    pricingRuleId: string | null;
  };
}

export interface PaginatedCustomerTripRequestsResponse {
  items: CustomerTripRequestDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaymentDto {
  id: string;
  bookingId: string;
  merchantOrderId: string;
  method: PaymentMethod;
  providerKey: string;
  providerReference: string | null;
  status: PaymentStatus;
  amount: string;
  refundedAmount: string;
  currency: string;
  collectedByUserId: string | null;
  collectedAt: string | null;
  receiptReference: string | null;
  expiresAt: string | null;
  paidAt: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookingPaymentStatusDto {
  bookingId: string;
  bookingCode: string;
  bookingStatus: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  totalAmount: string;
  currency: string;
  holdExpiresAt: string | null;
  confirmedAt: string | null;
  latestPayment: PaymentDto | null;
  payments: PaymentDto[];
}

export interface ConfirmPaymentResponseDto {
  payment: PaymentDto;
  bookingStatus: BookingStatus;
  bookingPaymentStatus: PaymentStatus;
}

export interface CancelBookingOutcomeDto {
  booking: CustomerBookingDetailDto;
  cancellation: CancellationQuoteDto;
}

export interface CustomerRealtimeSnapshotDto {
  role: Extract<UserRole, 'CUSTOMER'>;
  generatedAtUtc: string;
  bookings: Array<{
    bookingId: string;
    bookingCode: string;
    tripId: string;
    bookingType: BookingType;
    status: BookingStatus;
    paymentMethod: PaymentMethod;
    paymentStatus: PaymentStatus;
    seatCount: number;
    totalAmount: string;
    currency: string;
    holdExpiresAt: string | null;
    confirmedAt: string | null;
    createdAt: string;
  }>;
  trackedTrips: Array<{
    tripId: string;
    tripKind: TripKind;
    status: TripStatus;
    originNameAr: string;
    originLat: number;
    originLng: number;
    destinationNameAr: string;
    destinationLat: number;
    destinationLng: number;
    scheduledDepartureAt: string;
    scheduledArrivalAt: string | null;
    marker: {
      latitude: number | null;
      longitude: number | null;
      speedKmh: number | null;
      headingDeg: number | null;
      locationFreshness: LocationFreshness;
      positionSource?: GpsSource | null;
      manualZoneNameAr?: string | null;
      telemetryMode?: TelemetryMode | null;
      lastGpsRecordedAt: string | null;
    } | null;
  }>;
}

export interface CustomerTripGpsPositionPayload {
  type: 'gps.position.updated';
  tripId: string;
  deviceId?: string | null;
  externalDeviceId?: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  source?: GpsSource | string | null;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode?: TelemetryMode | null;
  recordedAt: string;
}

export interface CustomerTripGpsFreshnessPayload {
  type: 'gps.freshness.changed';
  tripId: string;
  previousFreshness: LocationFreshness;
  nextFreshness: LocationFreshness;
  lastGpsRecordedAt: string | null;
  evaluatedAt: string;
}

export interface BookingUpdatedRealtimePayload {
  bookingId: string;
  bookingCode: string;
  customerId: string;
  tripId: string;
  previousStatus?: BookingStatus;
  status: BookingStatus;
  paymentStatus?: PaymentStatus;
  updatedAt?: string;
}

export interface TripStatusUpdatedRealtimePayload {
  tripId: string;
  previousStatus?: TripStatus;
  status: TripStatus;
  actualDepartureAt?: string | null;
  actualArrivalAt?: string | null;
  cancellationReason?: string | null;
  updatedAt: string;
}

export interface TripRequestUpdatedRealtimePayload {
  tripRequestId: string;
  customerId: string;
  previousStatus?: TripRequestStatus;
  status: TripRequestStatus;
  tripId?: string | null;
  expiredAt?: string;
  updatedAt?: string;
}

const ACTIVE_TRACKING_TRIP_STATUSES = new Set<TripStatus>([
  TripStatus.DRIVER_ASSIGNED,
  TripStatus.READY,
  TripStatus.IN_PROGRESS,
]);

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function getCairoTodayDateString(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    numberingSystem: 'latn',
  }).formatToParts(new Date());
  const lookup: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      lookup[part.type] = part.value;
    }
  }
  return `${lookup.year ?? '2026'}-${lookup.month ?? '12'}-${lookup.day ?? '08'}`;
}

export function isBookableFixedTrip(
  trip: PublicTripDto,
  bookingType: BookingType,
  seatCount: number,
): boolean {
  if (
    trip.status === TripStatus.IN_PROGRESS ||
    trip.status === TripStatus.COMPLETED ||
    trip.status === TripStatus.CANCELLED
  ) {
    return false;
  }
  if (trip.availableSeats <= 0) {
    return false;
  }
  if (bookingType === BookingType.FULL_VEHICLE) {
    return trip.allowFullVehicleBooking && trip.availableSeats === trip.totalSeatCapacity;
  }
  return trip.allowSeatBooking && trip.availableSeats >= Math.max(1, seatCount);
}

/**
 * Determines whether a backend matching option can be booked by the customer.
 * Respects backend eligibility and capacity guards without client-blocking manual
 * pins, unpinned manual dispatch candidates, or unassigned scheduled fixed trips.
 */
export function isBookableMatchingCandidate(candidate: MatchingPublicCandidateDto): boolean {
  if (!candidate.eligible) {
    return false;
  }
  if (candidate.bookingPolicy && candidate.bookingPolicy.canBook === false) {
    return false;
  }
  if (
    candidate.exclusionReasons.includes('CAPACITY_FULL') ||
    candidate.exclusionReasons.includes('VEHICLE_FULL_BOOKED')
  ) {
    return false;
  }
  if (candidate.tripKind === TripKind.FIXED_ROUTE && candidate.availableSeats <= 0) {
    return false;
  }
  return true;
}

/**
 * Resolves explicit or derived telemetry mode for a matching candidate without
 * over-attributing manual provenance when legacy payloads omit telemetry metadata.
 */
export function resolveCandidateTelemetryMode(
  candidate: MatchingPublicCandidateDto,
): TelemetryMode | undefined {
  if (candidate.telemetryMode) {
    return candidate.telemetryMode;
  }
  if (candidate.positionSource !== undefined) {
    return deriveTelemetryMode(
      candidate.locationFreshness,
      candidate.positionSource,
      candidate.pickupDistanceMeters !== null || candidate.lastGpsRecordedAt !== null,
    );
  }
  return undefined;
}

/**
 * Returns true when a matching candidate operates via manual dispatch or unpinned readiness.
 */
export function isManualOrUnpinnedCandidate(candidate: MatchingPublicCandidateDto): boolean {
  const mode = resolveCandidateTelemetryMode(candidate);
  return (
    mode === TelemetryMode.MANUAL ||
    mode === TelemetryMode.UNPINNED ||
    isManualGpsSource(candidate.positionSource)
  );
}

export function canTrackTripVehicleOnMap(tripStatus?: TripStatus | null): boolean {
  if (!tripStatus) return false;
  return ACTIVE_TRACKING_TRIP_STATUSES.has(tripStatus);
}

export function formatEtaSourceLabel(etaSource: EtaSource): string {
  return etaSource === 'ESTIMATED_FALLBACK' ? 'تقديري' : 'خرائط جوجل';
}

export function formatRemainingSeconds(targetIso: string | null | undefined, nowMs: number): string {
  if (!targetIso) return '00:00';
  const targetMs = new Date(targetIso).getTime();
  if (!Number.isFinite(targetMs)) return '00:00';
  const remainingSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function resolveCustomerErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiRequestError) {
    return err.message || fallback;
  }
  return fallback;
}

export function fetchPublicRoutes(
  query: { search?: string; page?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PaginatedPublicRoutesResponse> {
  return apiClient.get<PaginatedPublicRoutesResponse>('/routes', {
    query,
    signal,
    skipAuth: true,
    skipAuthRefresh: true,
  });
}

export function fetchPublicTrips(
  query: { routeId?: string; date?: string; seats?: number; page?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PaginatedPublicTripsResponse> {
  return apiClient.get<PaginatedPublicTripsResponse>('/trips', {
    query,
    signal,
    skipAuth: true,
    skipAuthRefresh: true,
  });
}

export function searchMatchingVehicles(
  body: MatchingSearchRequest,
  signal?: AbortSignal,
): Promise<MatchingSearchResponse> {
  return apiClient.post<MatchingSearchResponse>(
    '/matching/search',
    {
      ...body,
      includeExcluded: false,
    },
    { signal },
  );
}

export function requestBookingQuote(
  body: BookingQuoteFixedPayload | BookingQuoteFlexiblePayload,
  signal?: AbortSignal,
): Promise<BookingQuoteResponseDto> {
  const sanitized =
    'tripId' in body
      ? {
          tripId: body.tripId,
          bookingType: body.bookingType,
          ...(body.bookingType === BookingType.SEAT
            ? { seatCount: body.seatCount ?? 1 }
            : {}),
          ...(body.pickupStopId ? { pickupStopId: body.pickupStopId } : {}),
          ...(body.dropoffStopId ? { dropoffStopId: body.dropoffStopId } : {}),
        }
      : {
          tripKind: 'FLEXIBLE_TRIP' as const,
          bookingType: body.bookingType,
          ...(body.bookingType === BookingType.SEAT
            ? { seatCount: body.seatCount ?? 1 }
            : {}),
          pickup: body.pickup,
          destination: body.destination,
        };

  return apiClient.post<BookingQuoteResponseDto>('/bookings/quote', sanitized, { signal });
}

export function createFixedBooking(
  body: CreateFixedBookingPayload,
  idempotencyKey: string,
): Promise<CustomerBookingDetailDto> {
  const cleanNotes = body.notes?.trim();
  const payload = {
    tripId: body.tripId,
    bookingType: body.bookingType,
    ...(body.bookingType === BookingType.SEAT ? { seatCount: body.seatCount ?? 1 } : {}),
    paymentMethod: body.paymentMethod,
    ...(body.pickupStopId ? { pickupStopId: body.pickupStopId } : {}),
    ...(body.dropoffStopId ? { dropoffStopId: body.dropoffStopId } : {}),
    ...(cleanNotes ? { notes: cleanNotes } : {}),
  };

  return apiClient.post<CustomerBookingDetailDto>('/bookings', payload, { idempotencyKey });
}

export function createFlexibleTripRequest(
  body: CreateFlexibleTripRequestPayload,
): Promise<CustomerTripRequestDto> {
  const cleanNotes = body.notes?.trim();
  const payload = {
    pickup: {
      latitude: body.pickup.latitude,
      longitude: body.pickup.longitude,
    },
    pickupAddress: body.pickupAddress.trim(),
    destination: {
      latitude: body.destination.latitude,
      longitude: body.destination.longitude,
    },
    destinationAddress: body.destinationAddress.trim(),
    bookingType: body.bookingType,
    ...(body.bookingType === BookingType.SEAT ? { seatCount: body.seatCount ?? 1 } : {}),
    ...(body.preferredPaymentMethod
      ? { preferredPaymentMethod: body.preferredPaymentMethod }
      : {}),
    ...(body.scheduledAt ? { scheduledAt: body.scheduledAt } : {}),
    ...(cleanNotes ? { notes: cleanNotes } : {}),
  };

  return apiClient.post<CustomerTripRequestDto>('/trip-requests', payload);
}

export function listMyBookings(
  query: { status?: BookingStatus; bookingType?: BookingType; page?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PaginatedCustomerBookingsResponse> {
  return apiClient.get<PaginatedCustomerBookingsResponse>('/bookings/me', { query, signal });
}

export function listMyTripRequests(
  query: {
    status?: TripRequestStatus;
    bookingType?: BookingType;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedCustomerTripRequestsResponse> {
  return apiClient.get<PaginatedCustomerTripRequestsResponse>('/trip-requests/me', {
    query,
    signal,
  });
}

export function getMyTripRequest(
  requestId: string,
  signal?: AbortSignal,
): Promise<CustomerTripRequestDto> {
  return apiClient.get<CustomerTripRequestDto>(`/trip-requests/${requestId}`, { signal });
}

export function getMyBookingDetail(
  bookingId: string,
  signal?: AbortSignal,
): Promise<CustomerBookingDetailDto> {
  return apiClient.get<CustomerBookingDetailDto>(`/bookings/${bookingId}`, { signal });
}

export function cancelMyBooking(
  bookingId: string,
  reason?: string,
): Promise<CancelBookingOutcomeDto> {
  const cleanReason = reason?.trim();
  return apiClient.post<CancelBookingOutcomeDto>(
    `/bookings/${bookingId}/cancel`,
    cleanReason ? { reason: cleanReason } : {},
  );
}

export function cancelMyTripRequest(
  requestId: string,
  reason?: string,
): Promise<CustomerTripRequestDto> {
  const cleanReason = reason?.trim();
  return apiClient.post<CustomerTripRequestDto>(
    `/trip-requests/${requestId}/cancel`,
    cleanReason ? { reason: cleanReason } : {},
  );
}

export function initiateBookingPayment(
  bookingId: string,
  body: { method: PaymentMethod; preferredMethod?: string; walletPhone?: string },
  idempotencyKey: string,
): Promise<NormalizedPaymentIntent> {
  const cleanWallet = body.walletPhone?.trim();
  const payload = {
    method: body.method,
    ...(body.preferredMethod ? { preferredMethod: body.preferredMethod } : {}),
    ...(cleanWallet ? { walletPhone: cleanWallet } : {}),
  };
  return apiClient.post<NormalizedPaymentIntent>(`/bookings/${bookingId}/payments`, payload, {
    idempotencyKey,
  });
}

export function getBookingPaymentStatus(
  bookingId: string,
  refresh = false,
  signal?: AbortSignal,
): Promise<BookingPaymentStatusDto> {
  return apiClient.get<BookingPaymentStatusDto>(`/bookings/${bookingId}/payment-status`, {
    query: refresh ? { refresh: true } : undefined,
    signal,
  });
}

export function confirmOnlinePayment(
  paymentId: string,
  providerReference?: string | null,
): Promise<ConfirmPaymentResponseDto> {
  return apiClient.post<ConfirmPaymentResponseDto>(
    `/payments/${paymentId}/confirm`,
    providerReference ? { providerReference } : {},
  );
}
