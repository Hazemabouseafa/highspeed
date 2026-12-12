import {
  formatPiastersToDecimal,
  parseDecimalToPiasters,
  TripKind,
  UserRole,
  type BookingStatus,
  type BookingType,
  type DriverStatus,
  type GpsSource,
  type LocationFreshness,
  type MatchingWeights,
  type NotificationType,
  type PaymentMethod,
  type PaymentStatus,
  type TelemetryMode,
  type TripRequestStatus,
  type TripStatus,
  type VehicleManualLocationInput,
  type VehicleStatus,
} from '@smart-fleet/shared';
import { apiClient, ApiRequestError } from './api-client';
import type { PublicBrandingSettings } from './auth-context';
import type {
  BookingStatusHistoryDto,
  BookingStopSummaryDto,
  CancellationQuoteDto,
  TripRouteSummaryDto,
} from './customer-api';
import type {
  CashCollectionOutcomeDto,
  DriverDto,
  DriverTripDto,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationDto,
} from './driver-api';

export type UserAccountStatus = 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';

export interface AdminUserDto {
  id: string;
  email: string | null;
  phone: string;
  fullName: string;
  primaryRole: UserRole;
  status: UserAccountStatus;
  preferredLocale: string;
  driverId: string | null;
  roleKeys?: string[];
  permissions?: string[];
  emailVerifiedAt?: string | null;
  phoneVerifiedAt?: string | null;
  lastLoginAt?: string | null;
  createdAt?: string;
}

export interface PaginatedAdminUsersResponse {
  items: AdminUserDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AdminVehicleDriverSummaryDto {
  id: string;
  userId: string;
  licenseNumber: string;
  licenseExpiryAt: string;
  status: DriverStatus;
  user: {
    id: string;
    fullName: string;
    phone: string;
    email: string | null;
    primaryRole: UserRole;
    status: UserAccountStatus;
    preferredLocale: string;
    archivedAt: string | null;
  };
}

export interface AdminVehicleAssignmentDto {
  id: string;
  vehicleId: string;
  driverId: string;
  assignedByUserId: string | null;
  assignedAt: string;
  unassignedAt: string | null;
  isCurrent: boolean;
  notes: string | null;
  createdAt: string;
  driver?: AdminVehicleDriverSummaryDto;
  assignedByUser?: {
    id: string;
    fullName: string;
    primaryRole: UserRole;
  } | null;
}

export interface AdminVehicleDto {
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
  currentAssignment: AdminVehicleAssignmentDto | null;
}

export interface PaginatedAdminVehiclesResponse {
  items: AdminVehicleDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedVehicleAssignmentsResponse {
  items: AdminVehicleAssignmentDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedAdminDriversResponse {
  items: DriverDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AdminRouteStopDto {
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

export interface AdminRouteStopInput {
  stopOrder: number;
  nameAr: string;
  nameEn?: string | null;
  latitude: number;
  longitude: number;
  estimatedOffsetMinutes: number;
  pickupAllowed: boolean;
  dropoffAllowed: boolean;
}

export interface AdminRouteDto {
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
  defaultVehicleId: string | null;
  defaultDriverId: string | null;
  isActive: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  stops: AdminRouteStopDto[];
}

export interface PaginatedAdminRoutesResponse {
  items: AdminRouteDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface GenerateTripsResult {
  created: number;
  skipped: number;
  tripIds: string[];
}

export interface AdminTripDto {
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
  createdAt: string;
  updatedAt: string;
  route: TripRouteSummaryDto | null;
  vehicle: {
    id?: string;
    plateNumber?: string;
    fleetCode?: string;
    make?: string;
    model?: string;
  } | null;
  driver: {
    id?: string;
    user?: {
      fullName?: string;
      phone?: string;
    } | null;
  } | null;
}

export interface PaginatedAdminTripsResponse {
  items: AdminTripDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AdminBookingDto {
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
  cancelledByUserId: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
  seatNumbers: number[];
  customer: {
    id: string;
    fullName: string;
    phone: string;
    email: string | null;
  } | null;
  trip: {
    id: string;
    tripKind: TripKind;
    status: TripStatus;
    routeId: string | null;
    driverId: string | null;
    vehicleId: string | null;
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
  } | null;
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

export interface PaginatedAdminBookingsResponse {
  items: AdminBookingDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AdminTripRequestDto {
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
  acceptedByDriverId: string | null;
  reviewedByUserId: string | null;
  acceptedAt: string | null;
  rejectionReason: string | null;
  tripId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  customer: {
    id: string;
    fullName: string;
    phone: string;
    email: string | null;
  } | null;
  acceptedByDriver: {
    id: string;
    userId: string;
    licenseNumber: string;
    status: DriverStatus;
    user: {
      id: string;
      fullName: string;
      phone: string;
    } | null;
  } | null;
  reviewedByUser: {
    id: string;
    fullName: string;
    primaryRole: UserRole;
  } | null;
  trip: {
    id: string;
    tripKind: TripKind;
    status: TripStatus;
    vehicleId: string | null;
    driverId: string | null;
    scheduledDepartureAt: string;
    scheduledArrivalAt: string | null;
    totalSeatCapacity: number;
    bookedSeatsCount: number;
  } | null;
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
  } | null;
}

export interface PaginatedAdminTripRequestsResponse {
  items: AdminTripRequestDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaymentTransactionDto {
  id: string;
  paymentId: string;
  providerKey: string;
  eventType: string;
  providerTransactionId: string | null;
  deliveryId: string | null;
  status: PaymentStatus;
  rawProviderStatus: string | null;
  amount: string;
  currency: string;
  signatureVerified: boolean;
  eventTimestamp: string | null;
  createdAt: string;
}

export interface RefundDto {
  id: string;
  paymentId: string;
  requestedByUserId: string | null;
  refundReference: string | null;
  amount: string;
  currency: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  reason: string;
  failureReason: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface AdminPaymentDetailDto {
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
  booking: {
    id: string;
    bookingCode: string;
    customerId: string;
    tripId: string;
    status: BookingStatus;
    paymentStatus: PaymentStatus;
    totalAmount: string;
    currency: string;
    customer: {
      id: string;
      fullName: string;
      phone: string;
      email: string | null;
    } | null;
  } | null;
  collectedByUser: {
    id: string;
    fullName: string;
    phone: string;
  } | null;
  transactions: PaymentTransactionDto[];
  refunds: RefundDto[];
}

export interface PaginatedAdminPaymentsResponse {
  items: AdminPaymentDetailDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface RefundPaymentOutcomeDto {
  payment: AdminPaymentDetailDto;
  refund: RefundDto;
  bookingPaymentStatus: PaymentStatus;
}

export interface PricingRuleDto {
  id: string;
  nameAr: string;
  nameEn: string | null;
  tripKind: TripKind;
  routeId: string | null;
  vehicleType: string | null;
  baseFare: string;
  perKmRate: string;
  minimumFare: string;
  fullVehicleMultiplier: string;
  peakMultiplier: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedPricingRulesResponse {
  items: PricingRuleDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AdminNotificationDto extends NotificationDto {
  user: {
    id: string;
    fullName: string;
    phone: string;
    primaryRole: UserRole;
  } | null;
}

export interface PaginatedAdminNotificationsResponse {
  items: AdminNotificationDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface GpsProviderCapabilitiesDto {
  supportsWebhooks: boolean;
  supportsBulkPositions: boolean;
  supportsHistory: boolean;
  recommendedPollIntervalSeconds: number;
  maxRequestsPerMinute: number;
}

export interface GpsProviderOutageDto {
  id: string;
  providerKey: string;
  errorCode: string;
  circuitState: string;
  consecutiveFailures: number;
  message: string;
  startedAt: string;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AdminGpsHealthResponse {
  provider: string;
  configured: boolean;
  healthy: boolean;
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  lastSuccessfulSyncAt: string | null;
  reasonCode?: string;
  errorCode?: string;
  consecutiveFailures: number;
  lastErrorAt: string | null;
  capabilities: GpsProviderCapabilitiesDto | null;
  activeOutage: GpsProviderOutageDto | null;
  recentOutages: GpsProviderOutageDto[];
  devicesSummary: {
    totalDevices: number;
    activeDevices: number;
    linkedDevices: number;
    countsByFreshness: Record<LocationFreshness, number>;
  };
}

export interface LiveVehiclePositionDto {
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
  isManualDispatchEnabled?: boolean;
  telemetryMode?: TelemetryMode;
  lastGpsRecordedAt: string | null;
  lastGpsReceivedAt: string | null;
  ageSeconds: number | null;
  device: {
    id: string;
    providerKey: string;
    externalDeviceId: string;
    isActive: boolean;
    lastSeenAt: string | null;
  } | null;
  currentDriver: {
    driverId: string;
    fullName: string;
    phone: string;
  } | null;
}

export interface LivePositionsResponse {
  items: LiveVehiclePositionDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: Record<LocationFreshness, number>;
  generatedAtUtc: string;
}

export interface GpsDeviceDto {
  id: string;
  providerKey: string;
  externalDeviceId: string;
  imei: string | null;
  label: string | null;
  vehicleId: string | null;
  isActive: boolean;
  lastSeenAt: string | null;
  lastFreshness: LocationFreshness;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  vehicle?: AdminVehicleDto | null;
}

export interface PaginatedGpsDevicesResponse {
  items: GpsDeviceDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface GpsPositionDto {
  id: string;
  vehicleId: string;
  deviceId: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  source: GpsSource;
  freshnessAtIngest: LocationFreshness;
  isSpikeFlagged: boolean;
  rawPayloadHash: string | null;
  recordedAt: string;
  receivedAt: string;
}

export interface PaginatedGpsHistoryResponse {
  vehicleId: string;
  items: GpsPositionDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PollNowIngestPositionResultDto {
  accepted: boolean;
  status:
    | 'INGESTED'
    | 'SPIKE_FLAGGED'
    | 'REJECTED_INVALID'
    | 'STALE_TIMESTAMP_IGNORED'
    | 'DEVICE_UNLINKED'
    | 'DEVICE_INACTIVE'
    | 'DEVICE_REBOUND'
    | 'VEHICLE_ARCHIVED';
  vehicleId: string | null;
  deviceId: string | null;
  positionId?: string;
  isSpikeFlagged: boolean;
  errorCode?: string;
  reason?: string;
  position?: unknown;
}

export interface PollNowIngestionResultDto {
  total: number;
  ingested: number;
  rejected: number;
  spikesFlagged: number;
  skippedOldTimestamp: number;
  unlinked: number;
  results: PollNowIngestPositionResultDto[];
}

export interface PollNowStalenessSweepTransitionDto {
  vehicleId: string;
  deviceId: string | null;
  previousFreshness: LocationFreshness;
  nextFreshness: LocationFreshness;
}

export interface PollNowStalenessSweepResultDto {
  evaluated: number;
  transitionedToLive: number;
  transitionedToStale: number;
  transitionedToOffline: number;
  transitionedToUnknown: number;
  transitions: PollNowStalenessSweepTransitionDto[];
}

export type PollNowResponse =
  | {
      ok: true;
      providerKey: string;
      polledAt: string;
      fetchedCount: number;
      resolvedOutagesCount: number;
      ingestion: PollNowIngestionResultDto;
      sweep: PollNowStalenessSweepResultDto;
      outage: null;
    }
  | {
      ok: false;
      providerKey: string;
      polledAt: string;
      errorCode: string;
      message: string;
      circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
      consecutiveFailures: number;
      outage: GpsProviderOutageDto;
      ingestion: null;
    };

export interface RoleSummaryDto {
  id: string;
  key: string;
  baseRole: UserRole;
  nameAr: string;
  nameEn: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
}

export interface PermissionDto {
  id?: string;
  code: string;
  resource: string;
  action: string;
  description: string | null;
}

export interface AuditLogDto {
  id: string;
  actorUserId: string | null;
  actorRole: UserRole | null;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeState: unknown;
  afterState: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  traceId: string | null;
  createdAt: string;
}

export interface PaginatedAuditLogsResponse {
  items: AuditLogDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AdminRealtimeSnapshotDto {
  role: Extract<UserRole, 'ADMIN'>;
  generatedAtUtc: string;
  fleet: {
    items: LiveVehiclePositionDto[];
    total: number;
    summary: Record<LocationFreshness, number>;
  };
  openOutages: GpsProviderOutageDto[];
}

export interface AdminGpsPositionPayload {
  type: 'gps.position.updated';
  vehicleId: string;
  deviceId: string | null;
  externalDeviceId: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  source: GpsSource | string;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode?: TelemetryMode | null;
  isSpikeFlagged?: boolean;
  recordedAt: string;
  receivedAt: string;
}

export interface AdminGpsFreshnessPayload {
  type: 'gps.freshness.changed';
  vehicleId: string;
  deviceId: string | null;
  previousFreshness: LocationFreshness;
  nextFreshness: LocationFreshness;
  lastGpsRecordedAt: string | null;
  evaluatedAt: string;
}

export interface GpsOutageRealtimePayload {
  type: 'gps.outage.opened' | 'gps.outage.updated' | 'gps.outage.resolved';
  providerKey: string;
  outageId: string;
  errorCode: string;
  circuitState: string;
  consecutiveFailures: number;
  message: string;
  timestampUtc: string;
}

export const USER_STATUS_META: Record<
  UserAccountStatus,
  { labelAr: string; bgToken: string; fgToken: string }
> = {
  ACTIVE: {
    labelAr: 'نشط',
    bgToken: '--status-positive-bg',
    fgToken: '--status-positive',
  },
  SUSPENDED: {
    labelAr: 'موقوف',
    bgToken: '--status-danger-bg',
    fgToken: '--status-danger',
  },
  ARCHIVED: {
    labelAr: 'مؤرشف',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
};

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  [UserRole.ADMIN]: 'مدير النظام',
  [UserRole.DRIVER]: 'سائق',
  [UserRole.CUSTOMER]: 'عميل',
};

export const VEHICLE_TYPE_LABELS: Record<string, string> = {
  MICROBUS: 'ميكروباص',
  MINIBUS: 'ميني باص',
  VAN: 'فان',
  SEDAN: 'سيدان',
  BUS: 'أتوبيس',
};

export const TRIP_KIND_LABELS: Record<TripKind, string> = {
  [TripKind.FIXED_ROUTE]: 'خط ثابت',
  [TripKind.FLEXIBLE_TRIP]: 'رحلة مرنة',
};

export const NOTIFICATION_CHANNEL_LABELS: Record<NotificationChannel, string> = {
  IN_APP: 'داخل التطبيق',
  EMAIL: 'بريد إلكتروني',
  WHATSAPP: 'واتساب',
  PUSH: 'إشعار فوري',
};

export const NOTIFICATION_DELIVERY_META: Record<
  NotificationDeliveryStatus,
  { labelAr: string; bgToken: string; fgToken: string }
> = {
  PENDING: {
    labelAr: 'قيد الانتظار',
    bgToken: '--status-warning-bg',
    fgToken: '--status-warning',
  },
  SENT: {
    labelAr: 'تم الإرسال',
    bgToken: '--status-positive-bg',
    fgToken: '--status-positive',
  },
  FAILED: {
    labelAr: 'فشل الإرسال',
    bgToken: '--status-danger-bg',
    fgToken: '--status-danger',
  },
};

export const WEEKDAY_OPTIONS = [
  { day: 0, labelAr: 'الأحد' },
  { day: 1, labelAr: 'الاثنين' },
  { day: 2, labelAr: 'الثلاثاء' },
  { day: 3, labelAr: 'الأربعاء' },
  { day: 4, labelAr: 'الخميس' },
  { day: 5, labelAr: 'الجمعة' },
  { day: 6, labelAr: 'السبت' },
] as const;

export function sumDecimalAmounts(amounts: readonly (string | number | null | undefined)[]): string {
  let totalPiasters = 0;
  for (const raw of amounts) {
    if (raw === null || raw === undefined || raw === '') continue;
    try {
      totalPiasters += parseDecimalToPiasters(raw);
    } catch {
      // Ignore malformed entry safely in aggregation
    }
  }
  return formatPiastersToDecimal(totalPiasters);
}

/**
 * Computes net collected integer piasters (`max(0, amount - refundedAmount)`) without float arithmetic.
 */
export function computeNetPaymentPiasters(
  payment: Pick<AdminPaymentDetailDto, 'amount'> & { refundedAmount?: string | null },
): number {
  let amountPiasters = 0;
  let refundedPiasters = 0;
  try {
    if (payment.amount !== null && payment.amount !== undefined && payment.amount !== '') {
      amountPiasters = parseDecimalToPiasters(payment.amount);
    }
  } catch {
    amountPiasters = 0;
  }
  try {
    const rawRefunded = payment.refundedAmount ?? '0';
    if (rawRefunded !== '') {
      refundedPiasters = parseDecimalToPiasters(rawRefunded);
    }
  } catch {
    refundedPiasters = 0;
  }
  return Math.max(0, amountPiasters - Math.max(0, refundedPiasters));
}

export function sumNetCollectedAmounts(
  payments: readonly (Pick<AdminPaymentDetailDto, 'amount'> & { refundedAmount?: string | null })[],
): string {
  let totalPiasters = 0;
  for (const payment of payments) {
    totalPiasters += computeNetPaymentPiasters(payment);
  }
  return formatPiastersToDecimal(Math.max(0, totalPiasters));
}

export function resolveAdminErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiRequestError) {
    if (err.errorCode === 'GPS_PROVIDER_MANUAL_MODE') {
      return err.message || 'النظام يعمل في الوضع اليدوي (بدون مزود GPS خارجي)';
    }
    if (err.errorCode === 'GPS_UNSUPPORTED_OPERATION') {
      return 'مزود GPS في وضع الانتظار لحين تفعيل مواصفات الربط الرسمية';
    }
    return err.message || fallback;
  }
  return fallback;
}

export function isAdminAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

/* === REST Endpoints === */

export function getAdminSettings(signal?: AbortSignal): Promise<PublicBrandingSettings> {
  return apiClient.get<PublicBrandingSettings>('/admin/settings', { signal });
}

export function updateAdminSettings(
  payload: Partial<{
    companyName: string;
    logoUrl: string | null;
    contactPhone: string | null;
    contactEmail: string | null;
    supportWhatsapp: string | null;
    currency: string;
    timezone: string;
    holdTtlSeconds: number;
    cancellationCutoffMinutes: number;
  }>,
): Promise<PublicBrandingSettings> {
  return apiClient.patch<PublicBrandingSettings>('/admin/settings', payload);
}

export function getAdminGpsHealth(signal?: AbortSignal): Promise<AdminGpsHealthResponse> {
  return apiClient.get<AdminGpsHealthResponse>('/admin/gps/health', { signal });
}

export function listLiveGpsPositions(
  query: { freshness?: LocationFreshness; search?: string; page?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<LivePositionsResponse> {
  return apiClient.get<LivePositionsResponse>('/admin/gps/positions/live', { query, signal });
}

export function triggerGpsPollNow(externalDeviceIds?: string[]): Promise<PollNowResponse> {
  return apiClient.post<PollNowResponse>(
    '/admin/gps/poll-now',
    externalDeviceIds && externalDeviceIds.length > 0 ? { externalDeviceIds } : {},
  );
}

export function listGpsDevices(
  query: {
    providerKey?: 'mock' | 'itrack';
    isActive?: boolean;
    freshness?: LocationFreshness;
    linked?: boolean;
    search?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedGpsDevicesResponse> {
  return apiClient.get<PaginatedGpsDevicesResponse>('/admin/gps/devices', { query, signal });
}

export function createGpsDevice(payload: {
  providerKey?: 'mock' | 'itrack';
  externalDeviceId: string;
  imei?: string | null;
  label?: string | null;
  vehicleId?: string | null;
  isActive?: boolean;
}): Promise<GpsDeviceDto> {
  return apiClient.post<GpsDeviceDto>('/admin/gps/devices', payload);
}

export function updateGpsDevice(
  id: string,
  payload: {
    imei?: string | null;
    label?: string | null;
    isActive?: boolean;
    vehicleId?: string | null;
    reason?: string;
  },
): Promise<GpsDeviceDto> {
  return apiClient.patch<GpsDeviceDto>(`/admin/gps/devices/${id}`, payload);
}

export function getVehicleGpsHistory(
  vehicleId: string,
  query: { from?: string; to?: string; includeSpikes?: boolean; page?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PaginatedGpsHistoryResponse> {
  return apiClient.get<PaginatedGpsHistoryResponse>(`/admin/gps/vehicles/${vehicleId}/history`, {
    query,
    signal,
  });
}

export function listAdminVehicles(
  query: {
    search?: string;
    status?: VehicleStatus;
    vehicleType?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedAdminVehiclesResponse> {
  return apiClient.get<PaginatedAdminVehiclesResponse>('/admin/vehicles', { query, signal });
}

export function createAdminVehicle(payload: {
  plateNumber: string;
  fleetCode: string;
  make: string;
  model: string;
  modelYear?: number | null;
  color?: string | null;
  vehicleType: string;
  seatCapacity: number;
  status?: 'ACTIVE' | 'MAINTENANCE';
}): Promise<AdminVehicleDto> {
  return apiClient.post<AdminVehicleDto>('/admin/vehicles', payload);
}

export function updateAdminVehicle(
  id: string,
  payload: {
    plateNumber?: string;
    fleetCode?: string;
    make?: string;
    model?: string;
    modelYear?: number | null;
    color?: string | null;
    vehicleType?: string;
    seatCapacity?: number;
    status?: VehicleStatus;
    reason?: string;
  },
): Promise<AdminVehicleDto> {
  return apiClient.patch<AdminVehicleDto>(`/admin/vehicles/${id}`, payload);
}

/**
 * Manually pins or clears a vehicle's operational location (`MANUAL_ADMIN`).
 */
export function updateVehicleManualLocation(
  vehicleId: string,
  payload: VehicleManualLocationInput,
): Promise<AdminVehicleDto> {
  return apiClient.patch<AdminVehicleDto>(`/admin/vehicles/${vehicleId}/manual-location`, payload);
}

export const adminApi = {
  updateVehicleManualLocation,
};

export function assignDriverToVehicle(
  vehicleId: string,
  payload: { driverId: string; notes?: string | null },
): Promise<AdminVehicleAssignmentDto> {
  return apiClient.post<AdminVehicleAssignmentDto>(
    `/admin/vehicles/${vehicleId}/assign-driver`,
    payload,
  );
}

export function unassignDriverFromVehicle(
  vehicleId: string,
  payload: { reason?: string | null } = {},
): Promise<AdminVehicleAssignmentDto> {
  return apiClient.post<AdminVehicleAssignmentDto>(
    `/admin/vehicles/${vehicleId}/unassign-driver`,
    payload,
  );
}

export function listVehicleAssignments(
  vehicleId: string,
  query: { page?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PaginatedVehicleAssignmentsResponse> {
  return apiClient.get<PaginatedVehicleAssignmentsResponse>(
    `/admin/vehicles/${vehicleId}/assignments`,
    { query, signal },
  );
}

export function listAdminDrivers(
  query: {
    search?: string;
    status?: DriverStatus;
    isAvailableForFlexible?: boolean;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedAdminDriversResponse> {
  return apiClient.get<PaginatedAdminDriversResponse>('/admin/drivers', { query, signal });
}

export function createAdminDriver(payload: {
  userId?: string;
  user?: {
    fullName: string;
    phone: string;
    email?: string | null;
    password: string;
    preferredLocale?: 'ar' | 'en';
  };
  licenseNumber: string;
  licenseExpiryAt: string;
  nationalIdLast4?: string | null;
  status?: 'ACTIVE' | 'OFF_DUTY';
  isAvailableForFlexible?: boolean;
  notes?: string | null;
}): Promise<DriverDto> {
  return apiClient.post<DriverDto>('/admin/drivers', payload);
}

export function updateAdminDriver(
  id: string,
  payload: {
    licenseNumber?: string;
    licenseExpiryAt?: string;
    nationalIdLast4?: string | null;
    status?: DriverStatus;
    userStatus?: UserAccountStatus;
    isAvailableForFlexible?: boolean;
    notes?: string | null;
    reason?: string;
  },
): Promise<DriverDto> {
  return apiClient.patch<DriverDto>(`/admin/drivers/${id}`, payload);
}

export function listAdminRoutes(
  query: { search?: string; isActive?: boolean; page?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PaginatedAdminRoutesResponse> {
  return apiClient.get<PaginatedAdminRoutesResponse>('/admin/routes', { query, signal });
}

export function createAdminRoute(payload: {
  code: string;
  nameAr: string;
  nameEn?: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  estimatedDistanceMeters?: number | null;
  estimatedDurationMinutes?: number | null;
  seatPrice: string;
  fullVehiclePrice: string;
  defaultSeatCapacity: number;
  scheduleDays: number[];
  departureTimes: string[];
  defaultVehicleId?: string | null;
  defaultDriverId?: string | null;
  isActive?: boolean;
}): Promise<AdminRouteDto> {
  return apiClient.post<AdminRouteDto>('/admin/routes', payload);
}

export function updateAdminRoute(
  id: string,
  payload: Partial<{
    code: string;
    nameAr: string;
    nameEn: string | null;
    originNameAr: string;
    originLat: number;
    originLng: number;
    destinationNameAr: string;
    destinationLat: number;
    destinationLng: number;
    estimatedDistanceMeters: number | null;
    estimatedDurationMinutes: number | null;
    seatPrice: string;
    fullVehiclePrice: string;
    defaultSeatCapacity: number;
    scheduleDays: number[];
    departureTimes: string[];
    defaultVehicleId: string | null;
    defaultDriverId: string | null;
    isActive: boolean;
    reason: string;
  }>,
): Promise<AdminRouteDto> {
  return apiClient.patch<AdminRouteDto>(`/admin/routes/${id}`, payload);
}

export function replaceAdminRouteStops(
  routeId: string,
  stops: AdminRouteStopInput[],
): Promise<AdminRouteDto> {
  return apiClient.put<AdminRouteDto>(`/admin/routes/${routeId}/stops`, { stops });
}

export function archiveAdminRoute(routeId: string, reason?: string): Promise<AdminRouteDto> {
  return apiClient.post<AdminRouteDto>(
    `/admin/routes/${routeId}/archive`,
    reason?.trim() ? { reason: reason.trim() } : {},
  );
}

export function generateTripsForRoute(
  routeId: string,
  payload: { fromDate: string; days: number },
): Promise<GenerateTripsResult> {
  return apiClient.post<GenerateTripsResult>(`/admin/routes/${routeId}/generate-trips`, payload);
}

export function listAdminTrips(
  query: {
    status?: TripStatus;
    tripKind?: TripKind;
    routeId?: string;
    driverId?: string;
    vehicleId?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedAdminTripsResponse> {
  return apiClient.get<PaginatedAdminTripsResponse>('/admin/trips', { query, signal });
}

export function updateAdminTrip(
  tripId: string,
  payload: {
    vehicleId?: string | null;
    driverId?: string | null;
    seatPrice?: string;
    fullVehiclePrice?: string;
    totalSeatCapacity?: number;
    allowSeatBooking?: boolean;
    allowFullVehicleBooking?: boolean;
    reason?: string;
  },
): Promise<AdminTripDto> {
  return apiClient.patch<AdminTripDto>(`/admin/trips/${tripId}`, payload);
}

export function transitionAdminTripStatus(
  tripId: string,
  payload: { status: TripStatus; reason?: string },
): Promise<AdminTripDto> {
  return apiClient.post<AdminTripDto>(`/admin/trips/${tripId}/status`, payload);
}

export function listAdminBookings(
  query: {
    status?: BookingStatus;
    paymentStatus?: PaymentStatus;
    bookingType?: BookingType;
    tripId?: string;
    customerId?: string;
    search?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedAdminBookingsResponse> {
  return apiClient.get<PaginatedAdminBookingsResponse>('/admin/bookings', { query, signal });
}

export function getAdminBookingById(
  bookingId: string,
  signal?: AbortSignal,
): Promise<AdminBookingDto> {
  return apiClient.get<AdminBookingDto>(`/admin/bookings/${bookingId}`, { signal });
}

export function cancelAdminBooking(
  bookingId: string,
  payload: { reason: string; waivePenalty: boolean },
): Promise<{ booking: AdminBookingDto; cancellation: CancellationQuoteDto }> {
  return apiClient.post<{ booking: AdminBookingDto; cancellation: CancellationQuoteDto }>(
    `/admin/bookings/${bookingId}/cancel`,
    payload,
  );
}

export function listAdminTripRequests(
  query: {
    status?: TripRequestStatus;
    bookingType?: BookingType;
    customerId?: string;
    acceptedByDriverId?: string;
    search?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedAdminTripRequestsResponse> {
  return apiClient.get<PaginatedAdminTripRequestsResponse>('/admin/trip-requests', {
    query,
    signal,
  });
}

export function assignAdminTripRequest(
  requestId: string,
  payload: { driverId: string; vehicleId: string },
): Promise<{ tripRequest: AdminTripRequestDto; trip: DriverTripDto; booking: unknown }> {
  return apiClient.post(`/admin/trip-requests/${requestId}/assign`, payload);
}

export function rejectAdminTripRequest(
  requestId: string,
  payload: { reason: string },
): Promise<AdminTripRequestDto> {
  return apiClient.post<AdminTripRequestDto>(`/admin/trip-requests/${requestId}/reject`, payload);
}

export function listAdminUsers(
  query: {
    search?: string;
    role?: UserRole;
    status?: UserAccountStatus;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedAdminUsersResponse> {
  return apiClient.get<PaginatedAdminUsersResponse>('/admin/users', { query, signal });
}

export function updateAdminUserStatus(
  userId: string,
  payload: { status: UserAccountStatus; reason?: string },
): Promise<AdminUserDto> {
  return apiClient.patch<AdminUserDto>(`/admin/users/${userId}/status`, payload);
}

export function listAdminPayments(
  query: {
    status?: PaymentStatus;
    method?: PaymentMethod;
    providerKey?: string;
    bookingId?: string;
    search?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedAdminPaymentsResponse> {
  return apiClient.get<PaginatedAdminPaymentsResponse>('/admin/payments', { query, signal });
}

export function getAdminPaymentById(
  paymentId: string,
  signal?: AbortSignal,
): Promise<AdminPaymentDetailDto> {
  return apiClient.get<AdminPaymentDetailDto>(`/admin/payments/${paymentId}`, { signal });
}

export function collectAdminCashPayment(
  bookingId: string,
  payload: { collectedAmount: string | number; receiptReference?: string; notes?: string },
): Promise<CashCollectionOutcomeDto> {
  const cleanRef = payload.receiptReference?.trim();
  const cleanNotes = payload.notes?.trim();
  return apiClient.post<CashCollectionOutcomeDto>(
    `/admin/payments/${bookingId}/collect-cash`,
    {
      collectedAmount: payload.collectedAmount,
      ...(cleanRef ? { receiptReference: cleanRef } : {}),
      ...(cleanNotes ? { notes: cleanNotes } : {}),
    },
  );
}

export function refundAdminPayment(
  paymentId: string,
  payload: { amount: string | number; reason: string },
): Promise<RefundPaymentOutcomeDto> {
  return apiClient.post<RefundPaymentOutcomeDto>(`/admin/payments/${paymentId}/refund`, payload);
}

export function listPricingRules(
  query: {
    tripKind?: TripKind;
    isActive?: boolean;
    routeId?: string;
    vehicleType?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedPricingRulesResponse> {
  return apiClient.get<PaginatedPricingRulesResponse>('/admin/pricing-rules', { query, signal });
}

export function createPricingRule(payload: {
  nameAr: string;
  nameEn?: string | null;
  tripKind: TripKind;
  routeId?: string | null;
  vehicleType?: string | null;
  baseFare: string;
  perKmRate: string;
  minimumFare: string;
  fullVehicleMultiplier?: string;
  peakMultiplier?: string;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  isActive?: boolean;
}): Promise<PricingRuleDto> {
  return apiClient.post<PricingRuleDto>('/admin/pricing-rules', payload);
}

export function updatePricingRule(
  ruleId: string,
  payload: Partial<{
    nameAr: string;
    nameEn: string | null;
    tripKind: TripKind;
    routeId: string | null;
    vehicleType: string | null;
    baseFare: string;
    perKmRate: string;
    minimumFare: string;
    fullVehicleMultiplier: string;
    peakMultiplier: string;
    effectiveFrom: string;
    effectiveTo: string | null;
    isActive: boolean;
  }>,
): Promise<PricingRuleDto> {
  return apiClient.patch<PricingRuleDto>(`/admin/pricing-rules/${ruleId}`, payload);
}

export function getMatchingWeights(signal?: AbortSignal): Promise<MatchingWeights> {
  return apiClient.get<MatchingWeights>('/admin/matching/weights', { signal });
}

export function updateMatchingWeights(payload: MatchingWeights): Promise<MatchingWeights> {
  return apiClient.put<MatchingWeights>('/admin/matching/weights', payload);
}

export function listAdminNotifications(
  query: {
    userId?: string;
    channel?: NotificationChannel;
    deliveryStatus?: NotificationDeliveryStatus;
    type?: NotificationType;
    entityType?: string;
    entityId?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedAdminNotificationsResponse> {
  return apiClient.get<PaginatedAdminNotificationsResponse>('/admin/notifications', {
    query,
    signal,
  });
}

export function retryAdminNotification(id: string): Promise<NotificationDto> {
  return apiClient.post<NotificationDto>(`/admin/notifications/${id}/retry`, {});
}

export function listAdminRoles(signal?: AbortSignal): Promise<RoleSummaryDto[]> {
  return apiClient.get<RoleSummaryDto[]>('/admin/roles', { signal });
}

export function listAdminPermissions(signal?: AbortSignal): Promise<PermissionDto[]> {
  return apiClient.get<PermissionDto[]>('/admin/permissions', { signal });
}

export function updateAdminRolePermissions(
  roleId: string,
  permissions: string[],
): Promise<RoleSummaryDto> {
  return apiClient.put<RoleSummaryDto>(`/admin/roles/${roleId}/permissions`, { permissions });
}

export function listAuditLogs(
  query: {
    action?: string;
    entityType?: string;
    actorUserId?: string;
    entityId?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PaginatedAuditLogsResponse> {
  return apiClient.get<PaginatedAuditLogsResponse>('/admin/audit-logs', { query, signal });
}
