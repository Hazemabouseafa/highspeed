export const USER_ROLES = ['CUSTOMER', 'DRIVER', 'ADMIN'] as const;
export const UserRole = {
  CUSTOMER: 'CUSTOMER',
  DRIVER: 'DRIVER',
  ADMIN: 'ADMIN',
} as const;
export type UserRole = (typeof USER_ROLES)[number];

export const BOOKING_TYPES = ['SEAT', 'FULL_VEHICLE'] as const;
export const BookingType = {
  SEAT: 'SEAT',
  FULL_VEHICLE: 'FULL_VEHICLE',
} as const;
export type BookingType = (typeof BOOKING_TYPES)[number];

export const TRIP_KINDS = ['FIXED_ROUTE', 'FLEXIBLE_TRIP'] as const;
export const TripKind = {
  FIXED_ROUTE: 'FIXED_ROUTE',
  FLEXIBLE_TRIP: 'FLEXIBLE_TRIP',
} as const;
export type TripKind = (typeof TRIP_KINDS)[number];

export const BOOKING_STATUSES = [
  'PENDING',
  'AWAITING_APPROVAL',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
  'REJECTED',
] as const;
export const BookingStatus = {
  PENDING: 'PENDING',
  AWAITING_APPROVAL: 'AWAITING_APPROVAL',
  CONFIRMED: 'CONFIRMED',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
  REJECTED: 'REJECTED',
} as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PAYMENT_METHODS = ['CASH', 'ONLINE'] as const;
export const PaymentMethod = {
  CASH: 'CASH',
  ONLINE: 'ONLINE',
} as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = [
  'UNPAID',
  'PENDING',
  'PAID',
  'FAILED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;
export const PaymentStatus = {
  UNPAID: 'UNPAID',
  PENDING: 'PENDING',
  PAID: 'PAID',
  FAILED: 'FAILED',
  PARTIALLY_REFUNDED: 'PARTIALLY_REFUNDED',
  REFUNDED: 'REFUNDED',
} as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const TRIP_STATUSES = [
  'SCHEDULED',
  'ACCEPTING_REQUESTS',
  'DRIVER_ASSIGNED',
  'READY',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const;
export const TripStatus = {
  SCHEDULED: 'SCHEDULED',
  ACCEPTING_REQUESTS: 'ACCEPTING_REQUESTS',
  DRIVER_ASSIGNED: 'DRIVER_ASSIGNED',
  READY: 'READY',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

export const TRIP_REQUEST_STATUSES = [
  'OPEN',
  'ACCEPTED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
] as const;
export const TripRequestStatus = {
  OPEN: 'OPEN',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
  EXPIRED: 'EXPIRED',
  CANCELLED: 'CANCELLED',
} as const;
export type TripRequestStatus = (typeof TRIP_REQUEST_STATUSES)[number];

export const LOCATION_FRESHNESS_VALUES = ['LIVE', 'STALE', 'OFFLINE', 'UNKNOWN'] as const;
export const LocationFreshness = {
  LIVE: 'LIVE',
  STALE: 'STALE',
  OFFLINE: 'OFFLINE',
  UNKNOWN: 'UNKNOWN',
} as const;
export type LocationFreshness = (typeof LOCATION_FRESHNESS_VALUES)[number];

export const GPS_SOURCES = [
  'ITRACK_WEBHOOK',
  'ITRACK_POLL',
  'MOCK_DEV',
  'MANUAL_ADMIN',
  'MANUAL_DRIVER',
] as const;
export const GpsSource = {
  ITRACK_WEBHOOK: 'ITRACK_WEBHOOK',
  ITRACK_POLL: 'ITRACK_POLL',
  MOCK_DEV: 'MOCK_DEV',
  MANUAL_ADMIN: 'MANUAL_ADMIN',
  MANUAL_DRIVER: 'MANUAL_DRIVER',
} as const;
export type GpsSource = (typeof GPS_SOURCES)[number];

export const TELEMETRY_MODES = ['MANUAL', 'GPS', 'UNPINNED'] as const;
export const TelemetryMode = {
  MANUAL: 'MANUAL',
  GPS: 'GPS',
  UNPINNED: 'UNPINNED',
} as const;
export type TelemetryMode = (typeof TELEMETRY_MODES)[number];

export const GPS_PROVIDER_MODES = ['manual', 'mock', 'itrack'] as const;
export const GpsProviderMode = {
  MANUAL: 'manual',
  MOCK: 'mock',
  ITRACK: 'itrack',
} as const;
export type GpsProviderMode = (typeof GPS_PROVIDER_MODES)[number];

/**
 * Returns true when a GPS source represents an explicit manual admin or driver pin.
 */
export function isManualGpsSource(
  positionSource: GpsSource | string | null | undefined,
): boolean {
  return (
    positionSource === GpsSource.MANUAL_ADMIN ||
    positionSource === GpsSource.MANUAL_DRIVER
  );
}

/**
 * Derives honest telemetry provenance mode (`MANUAL`, `GPS`, or `UNPINNED`)
 * from persisted freshness, position source, and coordinate presence.
 */
export function deriveTelemetryMode(
  freshness: LocationFreshness,
  positionSource: GpsSource | null | undefined,
  hasCoordinates: boolean,
): TelemetryMode {
  if (!hasCoordinates) {
    return TelemetryMode.UNPINNED;
  }
  if (isManualGpsSource(positionSource)) {
    return TelemetryMode.MANUAL;
  }
  if (
    positionSource === GpsSource.ITRACK_POLL ||
    positionSource === GpsSource.ITRACK_WEBHOOK ||
    positionSource === GpsSource.MOCK_DEV
  ) {
    return TelemetryMode.GPS;
  }
  return freshness === LocationFreshness.UNKNOWN
    ? TelemetryMode.UNPINNED
    : TelemetryMode.GPS;
}

export const NOTIFICATION_TYPES = [
  'BOOKING_REQUESTED',
  'BOOKING_CONFIRMED',
  'BOOKING_REJECTED',
  'DRIVER_ACCEPTED',
  'TRIP_RESCHEDULED',
  'TRIP_STARTED',
  'TRIP_APPROACHING',
  'BOOKING_CANCELLED',
  'PAYMENT_SUCCEEDED',
  'PAYMENT_FAILED',
  'PAYMENT_EXPIRED',
] as const;
export const NotificationType = {
  BOOKING_REQUESTED: 'BOOKING_REQUESTED',
  BOOKING_CONFIRMED: 'BOOKING_CONFIRMED',
  BOOKING_REJECTED: 'BOOKING_REJECTED',
  DRIVER_ACCEPTED: 'DRIVER_ACCEPTED',
  TRIP_RESCHEDULED: 'TRIP_RESCHEDULED',
  TRIP_STARTED: 'TRIP_STARTED',
  TRIP_APPROACHING: 'TRIP_APPROACHING',
  BOOKING_CANCELLED: 'BOOKING_CANCELLED',
  PAYMENT_SUCCEEDED: 'PAYMENT_SUCCEEDED',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  PAYMENT_EXPIRED: 'PAYMENT_EXPIRED',
} as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const VEHICLE_STATUSES = ['ACTIVE', 'MAINTENANCE', 'ARCHIVED'] as const;
export const VehicleStatus = {
  ACTIVE: 'ACTIVE',
  MAINTENANCE: 'MAINTENANCE',
  ARCHIVED: 'ARCHIVED',
} as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

export const DRIVER_STATUSES = ['ACTIVE', 'OFF_DUTY', 'SUSPENDED', 'ARCHIVED'] as const;
export const DriverStatus = {
  ACTIVE: 'ACTIVE',
  OFF_DUTY: 'OFF_DUTY',
  SUSPENDED: 'SUSPENDED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type DriverStatus = (typeof DRIVER_STATUSES)[number];

export const GPS_ERROR_CODES = [
  'GPS_INVALID_COORDINATES',
  'GPS_CLOCK_SKEW',
  'GPS_TELEPORTATION_SPIKE',
  'GPS_DEVICE_UNLINKED',
  'GPS_PROVIDER_AUTH_FAILED',
  'GPS_PROVIDER_RATE_LIMITED',
  'GPS_PROVIDER_TIMEOUT',
  'GPS_PROVIDER_UNAVAILABLE',
  'GPS_CIRCUIT_OPEN',
  'GPS_WEBHOOK_INVALID',
  'GPS_UNSUPPORTED_OPERATION',
  'GPS_PROVIDER_MANUAL_MODE',
] as const;
export const GpsErrorCode = {
  GPS_INVALID_COORDINATES: 'GPS_INVALID_COORDINATES',
  GPS_CLOCK_SKEW: 'GPS_CLOCK_SKEW',
  GPS_TELEPORTATION_SPIKE: 'GPS_TELEPORTATION_SPIKE',
  GPS_DEVICE_UNLINKED: 'GPS_DEVICE_UNLINKED',
  GPS_PROVIDER_AUTH_FAILED: 'GPS_PROVIDER_AUTH_FAILED',
  GPS_PROVIDER_RATE_LIMITED: 'GPS_PROVIDER_RATE_LIMITED',
  GPS_PROVIDER_TIMEOUT: 'GPS_PROVIDER_TIMEOUT',
  GPS_PROVIDER_UNAVAILABLE: 'GPS_PROVIDER_UNAVAILABLE',
  GPS_CIRCUIT_OPEN: 'GPS_CIRCUIT_OPEN',
  GPS_WEBHOOK_INVALID: 'GPS_WEBHOOK_INVALID',
  GPS_UNSUPPORTED_OPERATION: 'GPS_UNSUPPORTED_OPERATION',
  GPS_PROVIDER_MANUAL_MODE: 'GPS_PROVIDER_MANUAL_MODE',
} as const;
export type GpsErrorCode = (typeof GPS_ERROR_CODES)[number];

export type StatusTone =
  | 'live'
  | 'stale'
  | 'offline'
  | 'unknown'
  | 'positive'
  | 'warning'
  | 'danger'
  | 'primary'
  | 'signal';

export interface StatusMetadata {
  labelAr: string;
  labelEn: string;
  tone: StatusTone;
  bgToken: string;
  fgToken: string;
}

export const LOCATION_FRESHNESS_META: Record<LocationFreshness, StatusMetadata> = {
  LIVE: {
    labelAr: 'مباشر',
    labelEn: 'Live',
    tone: 'live',
    bgToken: '--status-live-bg',
    fgToken: '--status-live',
  },
  STALE: {
    labelAr: 'تحديث متأخر',
    labelEn: 'Stale',
    tone: 'stale',
    bgToken: '--status-stale-bg',
    fgToken: '--status-stale',
  },
  OFFLINE: {
    labelAr: 'غير متصل',
    labelEn: 'Offline',
    tone: 'offline',
    bgToken: '--status-offline-bg',
    fgToken: '--status-offline',
  },
  UNKNOWN: {
    labelAr: 'لا توجد إشارة',
    labelEn: 'No signal',
    tone: 'unknown',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
};

export const BOOKING_STATUS_META: Record<BookingStatus, StatusMetadata> = {
  PENDING: {
    labelAr: 'حجز مؤقت',
    labelEn: 'Pending hold',
    tone: 'warning',
    bgToken: '--status-warning-bg',
    fgToken: '--status-warning',
  },
  AWAITING_APPROVAL: {
    labelAr: 'بانتظار الموافقة',
    labelEn: 'Awaiting approval',
    tone: 'signal',
    bgToken: '--accent-signal-subtle',
    fgToken: '--accent-signal',
  },
  CONFIRMED: {
    labelAr: 'مؤكد',
    labelEn: 'Confirmed',
    tone: 'positive',
    bgToken: '--status-positive-bg',
    fgToken: '--status-positive',
  },
  IN_PROGRESS: {
    labelAr: 'جارٍ التنفيذ',
    labelEn: 'In progress',
    tone: 'primary',
    bgToken: '--accent-primary-subtle',
    fgToken: '--accent-primary',
  },
  COMPLETED: {
    labelAr: 'مكتمل',
    labelEn: 'Completed',
    tone: 'positive',
    bgToken: '--status-positive-bg',
    fgToken: '--status-positive',
  },
  CANCELLED: {
    labelAr: 'ملغي',
    labelEn: 'Cancelled',
    tone: 'danger',
    bgToken: '--status-danger-bg',
    fgToken: '--status-danger',
  },
  EXPIRED: {
    labelAr: 'منتهي الصلاحية',
    labelEn: 'Expired',
    tone: 'unknown',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
  REJECTED: {
    labelAr: 'مرفوض',
    labelEn: 'Rejected',
    tone: 'danger',
    bgToken: '--status-danger-bg',
    fgToken: '--status-danger',
  },
};

export const PAYMENT_STATUS_META: Record<PaymentStatus, StatusMetadata> = {
  UNPAID: {
    labelAr: 'غير مدفوع',
    labelEn: 'Unpaid',
    tone: 'unknown',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
  PENDING: {
    labelAr: 'قيد المعالجة',
    labelEn: 'Pending',
    tone: 'warning',
    bgToken: '--status-warning-bg',
    fgToken: '--status-warning',
  },
  PAID: {
    labelAr: 'مدفوع',
    labelEn: 'Paid',
    tone: 'positive',
    bgToken: '--status-positive-bg',
    fgToken: '--status-positive',
  },
  FAILED: {
    labelAr: 'فشل الدفع',
    labelEn: 'Failed',
    tone: 'danger',
    bgToken: '--status-danger-bg',
    fgToken: '--status-danger',
  },
  PARTIALLY_REFUNDED: {
    labelAr: 'استرداد جزئي',
    labelEn: 'Partially refunded',
    tone: 'warning',
    bgToken: '--status-warning-bg',
    fgToken: '--status-warning',
  },
  REFUNDED: {
    labelAr: 'مسترد بالكامل',
    labelEn: 'Refunded',
    tone: 'unknown',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
};

export const TRIP_STATUS_META: Record<TripStatus, StatusMetadata> = {
  SCHEDULED: {
    labelAr: 'مجدولة',
    labelEn: 'Scheduled',
    tone: 'unknown',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
  ACCEPTING_REQUESTS: {
    labelAr: 'تستقبل الطلبات',
    labelEn: 'Accepting requests',
    tone: 'primary',
    bgToken: '--accent-primary-subtle',
    fgToken: '--accent-primary',
  },
  DRIVER_ASSIGNED: {
    labelAr: 'تم تعيين السائق',
    labelEn: 'Driver assigned',
    tone: 'primary',
    bgToken: '--accent-primary-subtle',
    fgToken: '--accent-primary',
  },
  READY: {
    labelAr: 'جاهزة للانطلاق',
    labelEn: 'Ready',
    tone: 'signal',
    bgToken: '--accent-signal-subtle',
    fgToken: '--accent-signal',
  },
  IN_PROGRESS: {
    labelAr: 'في الطريق',
    labelEn: 'In progress',
    tone: 'live',
    bgToken: '--status-live-bg',
    fgToken: '--status-live',
  },
  COMPLETED: {
    labelAr: 'مكتملة',
    labelEn: 'Completed',
    tone: 'positive',
    bgToken: '--status-positive-bg',
    fgToken: '--status-positive',
  },
  CANCELLED: {
    labelAr: 'ملغاة',
    labelEn: 'Cancelled',
    tone: 'danger',
    bgToken: '--status-danger-bg',
    fgToken: '--status-danger',
  },
};

export const TRIP_REQUEST_STATUS_META: Record<TripRequestStatus, StatusMetadata> = {
  OPEN: {
    labelAr: 'متاح للسائقين',
    labelEn: 'Open',
    tone: 'signal',
    bgToken: '--accent-signal-subtle',
    fgToken: '--accent-signal',
  },
  ACCEPTED: {
    labelAr: 'تم القبول',
    labelEn: 'Accepted',
    tone: 'positive',
    bgToken: '--status-positive-bg',
    fgToken: '--status-positive',
  },
  REJECTED: {
    labelAr: 'مرفوض',
    labelEn: 'Rejected',
    tone: 'danger',
    bgToken: '--status-danger-bg',
    fgToken: '--status-danger',
  },
  EXPIRED: {
    labelAr: 'منتهي',
    labelEn: 'Expired',
    tone: 'unknown',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
  CANCELLED: {
    labelAr: 'ملغي',
    labelEn: 'Cancelled',
    tone: 'unknown',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
};
