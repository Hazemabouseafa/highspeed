import type {
  BookingStatus,
  BookingType,
  DriverStatus,
  GpsSource,
  LocationFreshness,
  NotificationType,
  PaymentMethod,
  PaymentStatus,
  TelemetryMode,
  TripKind,
  TripRequestStatus,
  TripStatus,
  UserRole,
  VehicleStatus,
} from '@smart-fleet/shared/enums';
import type { GpsProviderOutageDto, LiveVehiclePositionDto } from '../gps/gps.schemas';
import type { AuthenticatedUser } from '../rbac/rbac.decorators';

export const REDIS_REALTIME_CHANNEL = 'fleet:realtime:events';
export const ADMIN_FLEET_ROOM = 'admin:fleet';

export const ACTIVE_TRIP_TRACKING_STATUSES: TripStatus[] = [
  'DRIVER_ASSIGNED',
  'READY',
  'IN_PROGRESS',
];

export function driverRoom(driverId: string): string {
  return `driver:${driverId}`;
}

export function customerRoom(userId: string): string {
  return `customer:${userId}`;
}

export function userRoom(userId: string): string {
  return `user:${userId}`;
}

export function tripRoom(tripId: string): string {
  return `trip:${tripId}`;
}

export function bookingRoom(bookingId: string): string {
  return `booking:${bookingId}`;
}

export const REALTIME_CLIENT_EVENTS = {
  SUBSCRIBE_TRIP: 'subscribe:trip',
  UNSUBSCRIBE_TRIP: 'unsubscribe:trip',
  SUBSCRIBE_BOOKING: 'subscribe:booking',
  UNSUBSCRIBE_BOOKING: 'unsubscribe:booking',
  SYNC_SNAPSHOT: 'sync:snapshot',
} as const;

export const REALTIME_SERVER_EVENTS = {
  CONNECTED: 'realtime:connected',
  ERROR: 'realtime:error',
  SNAPSHOT: 'realtime:snapshot',
  GPS_POSITION_UPDATED: 'gps.position.updated',
  GPS_FRESHNESS_CHANGED: 'gps.freshness.changed',
  GPS_OUTAGE_OPENED: 'gps.outage.opened',
  GPS_OUTAGE_UPDATED: 'gps.outage.updated',
  GPS_OUTAGE_RESOLVED: 'gps.outage.resolved',
  TRIP_STATUS_UPDATED: 'trip.status.updated',
  TRIP_REQUEST_UPDATED: 'trip_request.updated',
  BOOKING_UPDATED: 'booking.updated',
  NOTIFICATION_CREATED: 'notification.created',
} as const;

export interface SocketAuthenticatedUser extends AuthenticatedUser {
  driverStatus: DriverStatus | null;
}

export type SocketAck<T = unknown> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      errorCode: string;
      message: string;
      details?: unknown;
    };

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
  isSpikeFlagged: boolean;
  recordedAt: string;
  receivedAt: string;
}

export interface DriverGpsPositionPayload {
  type: 'gps.position.updated';
  vehicleId: string;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  recordedAt: string;
  receivedAt: string;
}

export interface CustomerTripGpsPositionPayload {
  type: 'gps.position.updated';
  tripId: string;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  recordedAt: string;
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

export interface DriverGpsFreshnessPayload {
  type: 'gps.freshness.changed';
  vehicleId: string;
  previousFreshness: LocationFreshness;
  nextFreshness: LocationFreshness;
  lastGpsRecordedAt: string | null;
  evaluatedAt: string;
}

export interface CustomerTripGpsFreshnessPayload {
  type: 'gps.freshness.changed';
  tripId: string;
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

export interface TripStatusUpdatedPayload {
  tripId: string;
  driverId?: string | null;
  previousStatus?: TripStatus;
  status: TripStatus;
  actualDepartureAt?: string | null;
  actualArrivalAt?: string | null;
  cancellationReason?: string | null;
  updatedAt: string;
}

export interface TripRequestUpdatedPayload {
  tripRequestId: string;
  customerId: string;
  previousStatus?: TripRequestStatus;
  status: TripRequestStatus;
  acceptedByDriverId?: string | null;
  targetDriverIds?: string[];
  tripId?: string | null;
  expiredAt?: string;
  updatedAt?: string;
}

export interface BookingUpdatedPayload {
  bookingId: string;
  bookingCode: string;
  customerId: string;
  tripId: string;
  driverId?: string | null;
  previousStatus?: BookingStatus;
  status: BookingStatus;
  paymentStatus?: PaymentStatus;
  releasedSeats?: number;
  expiredAt?: string;
  updatedAt?: string;
}

export interface NotificationCreatedPayload {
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
  isManualDispatchEnabled?: boolean;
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

export interface CustomerSnapshotBookingDto {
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
}

export interface CustomerSnapshotTrackedTripDto {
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
    lastGpsRecordedAt: string | null;
  } | null;
}

export interface CustomerRealtimeSnapshotDto {
  role: Extract<UserRole, 'CUSTOMER'>;
  generatedAtUtc: string;
  bookings: CustomerSnapshotBookingDto[];
  trackedTrips: CustomerSnapshotTrackedTripDto[];
}

export type RealtimeSnapshotDto =
  | AdminRealtimeSnapshotDto
  | DriverRealtimeSnapshotDto
  | CustomerRealtimeSnapshotDto;
