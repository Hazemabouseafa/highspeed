import {
  BookingStatus,
  DriverStatus,
  PaymentMethod,
  PaymentStatus,
  TripStatus,
  VehicleStatus,
  type BookingType,
  type DriverManualCheckInInput,
  type GpsSource,
  type LocationFreshness,
  type NotificationType,
  type TelemetryMode,
  type TripKind,
  type TripRequestStatus,
  type UserRole,
} from '@smart-fleet/shared';
import { apiClient, ApiRequestError } from './api-client';
import type {
  BookingStopSummaryDto,
  PublicRouteDto,
  TripRouteSummaryDto,
} from './customer-api';

export type DriverAllowedTargetStatus = 'READY' | 'IN_PROGRESS' | 'COMPLETED';

export type NotificationChannel = 'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'PUSH';
export type NotificationDeliveryStatus = 'PENDING' | 'SENT' | 'FAILED';

export interface DriverVehicleDto {
  id: string;
  plateNumber: string;
  fleetCode: string;
  make: string;
  model: string;
  modelYear: number | null;
  color: string | null;
  vehicleType: string;
  seatCapacity: number;
  status: VehicleStatus;
  lastLatitude: number | null;
  lastLongitude: number | null;
  lastSpeedKmh: number | null;
  lastHeadingDeg: number | null;
  lastGpsRecordedAt: string | null;
  lastGpsReceivedAt: string | null;
  locationFreshness: LocationFreshness;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  isManualDispatchEnabled?: boolean;
  telemetryMode?: TelemetryMode;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DriverCurrentAssignmentDto {
  id: string;
  vehicleId: string;
  assignedAt: string;
  isCurrent: boolean;
  notes: string | null;
  vehicle: DriverVehicleDto;
}

export interface DriverDto {
  id: string;
  userId: string;
  licenseNumber: string;
  licenseExpiryAt: string;
  nationalIdLast4: string | null;
  status: DriverStatus;
  isAvailableForFlexible: boolean;
  notes: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  user: {
    id: string;
    fullName: string;
    phone: string;
    email: string | null;
    primaryRole: UserRole;
    status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
    preferredLocale: string;
    archivedAt: string | null;
  };
  currentAssignment: DriverCurrentAssignmentDto | null;
}

export interface DriverSelfVehicleDto {
  driverId: string;
  assigned: boolean;
  assignment: {
    id: string;
    vehicleId: string;
    assignedAt: string;
    isCurrent: boolean;
    notes: string | null;
  } | null;
  vehicle: DriverVehicleDto | null;
}

export interface DriverTripDto {
  id: string;
  tripKind: TripKind;
  status: TripStatus;
  routeId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  scheduledDepartureAt: string;
  scheduledArrivalAt: string | null;
  actualDepartureAt: string | null;
  actualArrivalAt: string | null;
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  availableSeats: number;
  seatPrice: string;
  fullVehiclePrice: string;
  allowSeatBooking: boolean;
  allowFullVehicleBooking: boolean;
  cancellationReason: string | null;
  route: TripRouteSummaryDto | null;
  vehicle: DriverVehicleDto | null;
}

export interface PaginatedDriverTripsResponse {
  items: DriverTripDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DriverManifestBookingDto {
  bookingId: string;
  bookingCode: string;
  bookingType: BookingType;
  status: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  seatCount: number;
  seatNumbers: number[];
  totalAmount: string;
  currency: string;
  notes: string | null;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  pickupStop: BookingStopSummaryDto | null;
  dropoffStop: BookingStopSummaryDto | null;
  confirmedAt: string | null;
  createdAt: string;
  passenger: {
    fullName: string;
    phone: string;
  };
}

export interface PaginatedDriverManifestResponse {
  tripId: string;
  items: DriverManifestBookingDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DriverOpenTripRequestItemDto {
  id: string;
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
  version: number;
  createdAt: string;
  customerName: string | null;
  distanceToPickupKm: string | null;
}

export interface DriverOpenTripRequestsResponse {
  eligible: boolean;
  ineligibilityReason: string | null;
  items: DriverOpenTripRequestItemDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DriverTripRequestDto {
  id: string;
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
  acceptedByDriverId: string | null;
  acceptedAt: string | null;
  tripId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface DriverAcceptTripRequestOutcome {
  tripRequest: DriverTripRequestDto;
  trip: DriverTripDto;
  booking: {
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
  };
}

export interface DriverRejectTripRequestOutcome {
  id: string;
  status: TripRequestStatus;
  declined: true;
}

export interface CollectCashPayload {
  collectedAmount: string | number;
  receiptReference?: string;
  notes?: string;
}

export interface CashCollectionOutcomeDto {
  payment: {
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
  };
  bookingId: string;
  bookingCode: string;
  bookingStatus: BookingStatus;
  bookingPaymentStatus: PaymentStatus;
}

export interface NotificationDto {
  id: string;
  userId: string;
  type: NotificationType;
  channel: NotificationChannel;
  deliveryStatus: NotificationDeliveryStatus;
  titleAr: string;
  bodyAr: string;
  entityType: string | null;
  entityId: string | null;
  payload: Record<string, unknown> | null;
  readAt: string | null;
  sentAt: string | null;
  failureReason: string | null;
  retryCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedMyNotificationsResponse {
  items: NotificationDto[];
  total: number;
  unreadCount: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface MarkAllReadResponse {
  updatedCount: number;
  unreadCount: number;
}

export interface NotificationCreatedRealtimePayload {
  notificationId: string;
  userId: string;
  type: NotificationType | string;
  titleAr: string;
  bodyAr: string;
  entityType?: string | null;
  entityId?: string | null;
  payload?: Record<string, unknown> | null;
  createdAt: string;
}

export interface DriverGpsPositionPayload {
  type: 'gps.position.updated';
  vehicleId: string;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  source?: GpsSource | string;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode?: TelemetryMode | null;
  recordedAt: string;
  receivedAt: string;
}

export interface DriverGpsFreshnessPayload {
  type: 'gps.freshness.changed';
  vehicleId: string;
  previousFreshness: LocationFreshness;
  nextFreshness: LocationFreshness;
  lastGpsRecordedAt: string | null;
  evaluatedAt: string;
}

export interface DriverSnapshotVehicleDto {
  assignmentId: string;
  assignedAt: string;
  vehicleId: string;
  plateNumber: string;
  fleetCode: string;
  make: string;
  model: string;
  vehicleType: string;
  seatCapacity: number;
  status: VehicleStatus;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode?: TelemetryMode;
  lastGpsRecordedAt: string | null;
  lastGpsReceivedAt: string | null;
}

export interface DriverSnapshotTripDto {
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
  actualDepartureAt: string | null;
  actualArrivalAt: string | null;
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  availableSeats: number;
  seatPrice: string;
  fullVehiclePrice: string;
}

export interface DriverRealtimeSnapshotDto {
  role: Extract<UserRole, 'DRIVER'>;
  generatedAtUtc: string;
  driverId: string | null;
  driverStatus: DriverStatus | null;
  vehicle: DriverSnapshotVehicleDto | null;
  trips: DriverSnapshotTripDto[];
}

export const DRIVER_STATUS_META: Record<
  DriverStatus,
  { labelAr: string; bgToken: string; fgToken: string }
> = {
  [DriverStatus.ACTIVE]: {
    labelAr: 'نشط',
    bgToken: '--status-positive-bg',
    fgToken: '--status-positive',
  },
  [DriverStatus.OFF_DUTY]: {
    labelAr: 'خارج الخدمة',
    bgToken: '--status-warning-bg',
    fgToken: '--status-warning',
  },
  [DriverStatus.SUSPENDED]: {
    labelAr: 'موقوف',
    bgToken: '--status-danger-bg',
    fgToken: '--status-danger',
  },
  [DriverStatus.ARCHIVED]: {
    labelAr: 'مؤرشف',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
};

export const VEHICLE_STATUS_META: Record<
  VehicleStatus,
  { labelAr: string; bgToken: string; fgToken: string }
> = {
  [VehicleStatus.ACTIVE]: {
    labelAr: 'نشطة',
    bgToken: '--status-positive-bg',
    fgToken: '--status-positive',
  },
  [VehicleStatus.MAINTENANCE]: {
    labelAr: 'في الصيانة',
    bgToken: '--status-warning-bg',
    fgToken: '--status-warning',
  },
  [VehicleStatus.ARCHIVED]: {
    labelAr: 'مؤرشفة',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
};

export const INELIGIBILITY_REASON_LABELS: Record<string, string> = {
  DRIVER_OFF_DUTY: 'حالتك التشغيلية حالياً «خارج الخدمة» — لن تصلك الطلبات المرنة حتى تفعيل الحساب من الإدارة.',
  DRIVER_NOT_AVAILABLE_FOR_FLEXIBLE: 'حسابك غير مفعّل لاستقبال الطلبات المرنة حالياً.',
  VEHICLE_NOT_ACTIVE_OR_UNASSIGNED:
    'لا توجد مركبة نشطة معينة لك حالياً — يجب تعيين مركبة نشطة لاستقبال الطلبات.',
};

const ACTIVE_TRIP_PRIORITY: Record<TripStatus, number> = {
  [TripStatus.IN_PROGRESS]: 0,
  [TripStatus.READY]: 1,
  [TripStatus.DRIVER_ASSIGNED]: 2,
  [TripStatus.ACCEPTING_REQUESTS]: 3,
  [TripStatus.SCHEDULED]: 4,
  [TripStatus.COMPLETED]: 98,
  [TripStatus.CANCELLED]: 99,
};

const NON_PAYABLE_BOOKING_STATUSES = new Set<BookingStatus>([
  BookingStatus.CANCELLED,
  BookingStatus.EXPIRED,
  BookingStatus.COMPLETED,
  BookingStatus.REJECTED,
]);

const SETTLED_PAYMENT_STATUSES = new Set<PaymentStatus>([
  PaymentStatus.PAID,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
]);

export function selectCurrentDriverTrip(trips: readonly DriverTripDto[]): DriverTripDto | null {
  const active = trips.filter(
    (t) => t.status !== TripStatus.COMPLETED && t.status !== TripStatus.CANCELLED,
  );
  if (active.length === 0) {
    return null;
  }
  const sorted = [...active].sort((a, b) => {
    const prioDiff = ACTIVE_TRIP_PRIORITY[a.status] - ACTIVE_TRIP_PRIORITY[b.status];
    if (prioDiff !== 0) return prioDiff;
    return new Date(a.scheduledDepartureAt).getTime() - new Date(b.scheduledDepartureAt).getTime();
  });
  return sorted[0] ?? null;
}

export function isCashCollectableBooking(booking: DriverManifestBookingDto): boolean {
  if (booking.paymentMethod !== PaymentMethod.CASH) {
    return false;
  }
  if (NON_PAYABLE_BOOKING_STATUSES.has(booking.status)) {
    return false;
  }
  return !SETTLED_PAYMENT_STATUSES.has(booking.paymentStatus);
}

export function formatArabicSeatCount(count: number): string {
  if (count === 1) return 'مقعد واحد';
  if (count === 2) return 'مقعدان';
  if (count >= 3 && count <= 10) return `${count} مقاعد`;
  return `${count} مقعداً`;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function isDriverAccountNotActiveError(err: unknown): boolean {
  return err instanceof ApiRequestError && err.errorCode === 'DRIVER_ACCOUNT_NOT_ACTIVE';
}

export function resolveDriverErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiRequestError) {
    if (err.errorCode === 'TRIP_REQUEST_ALREADY_CLAIMED') {
      return 'تم قبول الطلب بالفعل من سائق آخر';
    }
    if (err.errorCode === 'TRIP_REQUEST_EXPIRED') {
      return 'انتهت صلاحية طلب الرحلة ولم يعد متاحاً';
    }
    if (err.errorCode === 'DRIVER_NO_ACTIVE_VEHICLE') {
      return 'لا توجد مركبة نشطة معينة لك لتحديث موقعها';
    }
    return err.message || fallback;
  }
  return fallback;
}

export const DRIVER_ACTIVE_TRIP_STATUSES: readonly TripStatus[] = [
  TripStatus.IN_PROGRESS,
  TripStatus.READY,
  TripStatus.DRIVER_ASSIGNED,
  TripStatus.ACCEPTING_REQUESTS,
  TripStatus.SCHEDULED,
];

const MAX_DRIVER_TRIP_PAGES_PER_STATUS = 5;

function dedupeTripsById(trips: readonly DriverTripDto[]): DriverTripDto[] {
  const byId = new Map<string, DriverTripDto>();
  for (const trip of trips) {
    if (!byId.has(trip.id)) {
      byId.set(trip.id, trip);
    }
  }
  return Array.from(byId.values());
}

async function listDriverTripsForStatus(
  status: TripStatus,
  options: { from?: string; fromLastPage?: boolean; maxPages?: number } = {},
  signal?: AbortSignal,
): Promise<DriverTripDto[]> {
  const maxPages = options.maxPages ?? MAX_DRIVER_TRIP_PAGES_PER_STATUS;
  const firstPage = await listDriverTrips(
    {
      status,
      ...(options.from ? { from: options.from } : {}),
      page: 1,
      limit: 100,
    },
    signal,
  );

  const items: DriverTripDto[] = [...firstPage.items];
  const totalPages = Math.max(1, firstPage.totalPages);
  if (totalPages <= 1) {
    return items;
  }

  const pageNumbers: number[] = [];
  if (options.fromLastPage) {
    // Backend sorts ascending by scheduledDepartureAt; fetch trailing pages to keep newest history.
    const startPage = Math.max(2, totalPages - maxPages + 2);
    for (let page = totalPages; page >= startPage; page -= 1) {
      pageNumbers.push(page);
    }
  } else {
    const endPage = Math.min(totalPages, maxPages);
    for (let page = 2; page <= endPage; page += 1) {
      pageNumbers.push(page);
    }
  }

  if (pageNumbers.length === 0) {
    return items;
  }

  const remainingPages = await Promise.all(
    pageNumbers.map((page) =>
      listDriverTrips(
        {
          status,
          ...(options.from ? { from: options.from } : {}),
          page,
          limit: 100,
        },
        signal,
      ),
    ),
  );

  for (const res of remainingPages) {
    items.push(...res.items);
  }
  return items;
}

/**
 * Loads all active operational trips for the driver across active TripStatus values
 * so completed history can never push active trips off page 1.
 */
export async function listActiveDriverTrips(signal?: AbortSignal): Promise<DriverTripDto[]> {
  const pages = await Promise.all(
    DRIVER_ACTIVE_TRIP_STATUSES.map((status) => listDriverTripsForStatus(status, {}, signal)),
  );
  const activeOnly = dedupeTripsById(pages.flat()).filter(
    (trip) => trip.status !== TripStatus.COMPLETED && trip.status !== TripStatus.CANCELLED,
  );
  return activeOnly.sort((a, b) => {
    const prioDiff = ACTIVE_TRIP_PRIORITY[a.status] - ACTIVE_TRIP_PRIORITY[b.status];
    if (prioDiff !== 0) return prioDiff;
    return new Date(a.scheduledDepartureAt).getTime() - new Date(b.scheduledDepartureAt).getTime();
  });
}

/**
 * Loads all active trips followed by recent completed trips (last `recentDays` days)
 * so cash collection always surfaces active trips and recent settlements first.
 */
export async function listActiveAndRecentDriverTrips(
  signal?: AbortSignal,
  recentDays = 30,
): Promise<DriverTripDto[]> {
  const recentFromIso = new Date(Date.now() - recentDays * 24 * 60 * 60 * 1000).toISOString();
  const [activeTrips, recentCompletedRaw] = await Promise.all([
    listActiveDriverTrips(signal),
    listDriverTripsForStatus(
      TripStatus.COMPLETED,
      { from: recentFromIso, fromLastPage: true, maxPages: 3 },
      signal,
    ),
  ]);

  const activeIds = new Set(activeTrips.map((t) => t.id));
  const recentCompleted = dedupeTripsById(recentCompletedRaw)
    .filter((trip) => trip.status === TripStatus.COMPLETED && !activeIds.has(trip.id))
    .sort(
      (a, b) =>
        new Date(b.scheduledDepartureAt).getTime() - new Date(a.scheduledDepartureAt).getTime(),
    )
    .slice(0, 20);

  return [...activeTrips, ...recentCompleted];
}

/**
 * Loads completed and cancelled trips for Driver Profile history, prioritizing newest trips first.
 */
export async function listDriverTripHistory(signal?: AbortSignal): Promise<DriverTripDto[]> {
  const [completedRaw, cancelledRaw] = await Promise.all([
    listDriverTripsForStatus(TripStatus.COMPLETED, { fromLastPage: true, maxPages: 2 }, signal),
    listDriverTripsForStatus(TripStatus.CANCELLED, { fromLastPage: true, maxPages: 2 }, signal),
  ]);
  return dedupeTripsById([...completedRaw, ...cancelledRaw])
    .filter((trip) => trip.status === TripStatus.COMPLETED || trip.status === TripStatus.CANCELLED)
    .sort(
      (a, b) =>
        new Date(b.scheduledDepartureAt).getTime() - new Date(a.scheduledDepartureAt).getTime(),
    );
}

export function fetchDriverProfile(signal?: AbortSignal): Promise<DriverDto> {
  return apiClient.get<DriverDto>('/driver/me', { signal });
}

export function fetchDriverAssignedVehicle(signal?: AbortSignal): Promise<DriverSelfVehicleDto> {
  return apiClient.get<DriverSelfVehicleDto>('/driver/me/vehicle', { signal });
}

/**
 * Checks in the authenticated driver's active vehicle location via a Cairo hub preset
 * or explicit browser GPS coordinates (`MANUAL_DRIVER`).
 */
export function checkInVehicleLocation(
  payload: DriverManualCheckInInput,
): Promise<DriverVehicleDto> {
  return apiClient.patch<DriverVehicleDto>('/driver/me/vehicle/location', payload);
}

export const driverApi = {
  checkInVehicleLocation,
};

export function listDriverTrips(
  query: { status?: TripStatus; from?: string; to?: string; page?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PaginatedDriverTripsResponse> {
  return apiClient.get<PaginatedDriverTripsResponse>('/driver/trips', { query, signal });
}

export function getDriverTripById(tripId: string, signal?: AbortSignal): Promise<DriverTripDto> {
  return apiClient.get<DriverTripDto>(`/driver/trips/${tripId}`, { signal });
}

export function transitionDriverTripStatus(
  tripId: string,
  status: DriverAllowedTargetStatus,
): Promise<DriverTripDto> {
  return apiClient.post<DriverTripDto>(`/driver/trips/${tripId}/status`, { status });
}

export function listDriverTripBookings(
  tripId: string,
  query: { status?: BookingStatus; page?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PaginatedDriverManifestResponse> {
  return apiClient.get<PaginatedDriverManifestResponse>(`/driver/trips/${tripId}/bookings`, {
    query,
    signal,
  });
}

export function listDriverOpenTripRequests(
  query: { page?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<DriverOpenTripRequestsResponse> {
  return apiClient.get<DriverOpenTripRequestsResponse>('/driver/trip-requests/open', {
    query,
    signal,
  });
}

export function acceptDriverTripRequest(requestId: string): Promise<DriverAcceptTripRequestOutcome> {
  return apiClient.post<DriverAcceptTripRequestOutcome>(
    `/driver/trip-requests/${requestId}/accept`,
    {},
  );
}

export function rejectDriverTripRequest(
  requestId: string,
  reason?: string,
): Promise<DriverRejectTripRequestOutcome> {
  const cleanReason = reason?.trim();
  return apiClient.post<DriverRejectTripRequestOutcome>(
    `/driver/trip-requests/${requestId}/reject`,
    cleanReason ? { reason: cleanReason } : {},
  );
}

export function collectDriverCashPayment(
  bookingId: string,
  payload: CollectCashPayload,
): Promise<CashCollectionOutcomeDto> {
  const cleanRef = payload.receiptReference?.trim();
  const cleanNotes = payload.notes?.trim();
  return apiClient.post<CashCollectionOutcomeDto>(
    `/driver/payments/${bookingId}/collect-cash`,
    {
      collectedAmount: payload.collectedAmount,
      ...(cleanRef ? { receiptReference: cleanRef } : {}),
      ...(cleanNotes ? { notes: cleanNotes } : {}),
    },
  );
}

export function listMyNotifications(
  query: {
    unreadOnly?: boolean;
    channel?: NotificationChannel;
    type?: NotificationType;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedMyNotificationsResponse> {
  return apiClient.get<PaginatedMyNotificationsResponse>('/notifications/me', { query, signal });
}

export function markMyNotificationRead(notificationId: string): Promise<NotificationDto> {
  return apiClient.patch<NotificationDto>(`/notifications/${notificationId}/read`, {});
}

export function markAllMyNotificationsRead(): Promise<MarkAllReadResponse> {
  return apiClient.post<MarkAllReadResponse>('/notifications/read-all', {});
}

export function fetchPublicRouteById(
  routeId: string,
  signal?: AbortSignal,
): Promise<PublicRouteDto> {
  return apiClient.get<PublicRouteDto>(`/routes/${routeId}`, {
    signal,
    skipAuth: true,
    skipAuthRefresh: true,
  });
}
