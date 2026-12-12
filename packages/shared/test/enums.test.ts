import { describe, expect, it } from 'vitest';
import {
  BOOKING_STATUSES,
  BOOKING_STATUS_META,
  BookingStatus,
  BookingType,
  DriverStatus,
  GPS_PROVIDER_MODES,
  GPS_SOURCES,
  GpsErrorCode,
  GpsProviderMode,
  GpsSource,
  LOCATION_FRESHNESS_META,
  LOCATION_FRESHNESS_VALUES,
  LocationFreshness,
  NOTIFICATION_TYPES,
  NotificationType,
  PAYMENT_STATUSES,
  PAYMENT_STATUS_META,
  PaymentMethod,
  PaymentStatus,
  TELEMETRY_MODES,
  TRIP_REQUEST_STATUSES,
  TRIP_REQUEST_STATUS_META,
  TRIP_STATUSES,
  TRIP_STATUS_META,
  TelemetryMode,
  TripKind,
  TripRequestStatus,
  TripStatus,
  UserRole,
  VehicleStatus,
  deriveTelemetryMode,
} from '../src/enums';

describe('Canonical domain enums & Arabic metadata', () => {
  it('defines exact uppercase roles, booking types, trip kinds, and payment methods', () => {
    expect(Object.values(UserRole)).toEqual(['CUSTOMER', 'DRIVER', 'ADMIN']);
    expect(Object.values(BookingType)).toEqual(['SEAT', 'FULL_VEHICLE']);
    expect(Object.values(TripKind)).toEqual(['FIXED_ROUTE', 'FLEXIBLE_TRIP']);
    expect(Object.values(PaymentMethod)).toEqual(['CASH', 'ONLINE']);
  });

  it('keeps BookingStatus, PaymentStatus, TripStatus, and TripRequestStatus strictly decoupled', () => {
    expect(BOOKING_STATUSES).toEqual([
      'PENDING',
      'AWAITING_APPROVAL',
      'CONFIRMED',
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
      'EXPIRED',
      'REJECTED',
    ]);
    expect(Object.values(BookingStatus)).toEqual([...BOOKING_STATUSES]);

    expect(PAYMENT_STATUSES).toEqual([
      'UNPAID',
      'PENDING',
      'PAID',
      'FAILED',
      'PARTIALLY_REFUNDED',
      'REFUNDED',
    ]);
    expect(Object.values(PaymentStatus)).toEqual([...PAYMENT_STATUSES]);
    expect(PAYMENT_STATUSES).not.toContain('CANCELLED');

    expect(TRIP_STATUSES).toEqual([
      'SCHEDULED',
      'ACCEPTING_REQUESTS',
      'DRIVER_ASSIGNED',
      'READY',
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
    ]);
    expect(Object.values(TripStatus)).toEqual([...TRIP_STATUSES]);

    expect(TRIP_REQUEST_STATUSES).toEqual([
      'OPEN',
      'ACCEPTED',
      'REJECTED',
      'EXPIRED',
      'CANCELLED',
    ]);
    expect(Object.values(TripRequestStatus)).toEqual([...TRIP_REQUEST_STATUSES]);
  });

  it('defines GPS enums and all 11 PART 16 notification event types', () => {
    expect(LOCATION_FRESHNESS_VALUES).toEqual(['LIVE', 'STALE', 'OFFLINE', 'UNKNOWN']);
    expect(Object.values(LocationFreshness)).toEqual([...LOCATION_FRESHNESS_VALUES]);

    expect(GPS_SOURCES).toEqual([
      'ITRACK_WEBHOOK',
      'ITRACK_POLL',
      'MOCK_DEV',
      'MANUAL_ADMIN',
      'MANUAL_DRIVER',
    ]);
    expect(Object.values(GpsSource)).toEqual([...GPS_SOURCES]);
    expect(GpsSource.MANUAL_ADMIN).toBe('MANUAL_ADMIN');
    expect(GpsSource.MANUAL_DRIVER).toBe('MANUAL_DRIVER');

    expect(TELEMETRY_MODES).toEqual(['MANUAL', 'GPS', 'UNPINNED']);
    expect(Object.values(TelemetryMode)).toEqual([...TELEMETRY_MODES]);

    expect(GPS_PROVIDER_MODES).toEqual(['manual', 'mock', 'itrack']);
    expect(Object.values(GpsProviderMode)).toEqual([...GPS_PROVIDER_MODES]);

    expect(NOTIFICATION_TYPES).toHaveLength(11);
    expect(Object.values(NotificationType)).toEqual([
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
    ]);
  });

  it('defines vehicle, driver, and GPS error code enums', () => {
    expect(Object.values(VehicleStatus)).toEqual(['ACTIVE', 'MAINTENANCE', 'ARCHIVED']);
    expect(Object.values(DriverStatus)).toEqual(['ACTIVE', 'OFF_DUTY', 'SUSPENDED', 'ARCHIVED']);
    expect(Object.values(GpsErrorCode)).toContain('GPS_INVALID_COORDINATES');
    expect(Object.values(GpsErrorCode)).toContain('GPS_CLOCK_SKEW');
    expect(Object.values(GpsErrorCode)).toContain('GPS_TELEPORTATION_SPIKE');
    expect(Object.values(GpsErrorCode)).toContain('GPS_PROVIDER_MANUAL_MODE');
  });

  it('derives honest TelemetryMode from freshness, positionSource, and coordinates', () => {
    expect(
      deriveTelemetryMode(LocationFreshness.LIVE, GpsSource.MANUAL_ADMIN, true),
    ).toBe('MANUAL');
    expect(
      deriveTelemetryMode(LocationFreshness.LIVE, GpsSource.MANUAL_DRIVER, true),
    ).toBe('MANUAL');
    expect(
      deriveTelemetryMode(LocationFreshness.LIVE, GpsSource.ITRACK_POLL, true),
    ).toBe('GPS');
    expect(
      deriveTelemetryMode(LocationFreshness.STALE, GpsSource.MOCK_DEV, true),
    ).toBe('GPS');
    expect(
      deriveTelemetryMode(LocationFreshness.LIVE, null, true),
    ).toBe('GPS');
    expect(
      deriveTelemetryMode(LocationFreshness.UNKNOWN, null, false),
    ).toBe('UNPINNED');
    expect(
      deriveTelemetryMode(LocationFreshness.LIVE, GpsSource.MANUAL_ADMIN, false),
    ).toBe('UNPINNED');
    expect(
      deriveTelemetryMode(LocationFreshness.UNKNOWN, null, true),
    ).toBe('UNPINNED');
  });

  it('attaches exact Arabic labels and semantic CSS tokens matching docs/DESIGN_SYSTEM.md', () => {
    expect(LOCATION_FRESHNESS_META.LIVE).toMatchObject({
      labelAr: 'مباشر',
      bgToken: '--status-live-bg',
      fgToken: '--status-live',
    });
    expect(LOCATION_FRESHNESS_META.STALE).toMatchObject({
      labelAr: 'تحديث متأخر',
      bgToken: '--status-stale-bg',
      fgToken: '--status-stale',
    });
    expect(LOCATION_FRESHNESS_META.OFFLINE).toMatchObject({
      labelAr: 'غير متصل',
      bgToken: '--status-offline-bg',
      fgToken: '--status-offline',
    });
    expect(LOCATION_FRESHNESS_META.UNKNOWN).toMatchObject({
      labelAr: 'لا توجد إشارة',
      bgToken: '--status-unknown-bg',
      fgToken: '--status-unknown',
    });

    expect(BOOKING_STATUS_META.PENDING.labelAr).toBe('حجز مؤقت');
    expect(BOOKING_STATUS_META.AWAITING_APPROVAL.labelAr).toBe('بانتظار الموافقة');
    expect(BOOKING_STATUS_META.CONFIRMED.labelAr).toBe('مؤكد');
    expect(PAYMENT_STATUS_META.PAID.labelAr).toBe('مدفوع');
    expect(PAYMENT_STATUS_META.UNPAID.labelAr).toBe('غير مدفوع');
    expect(TRIP_STATUS_META.IN_PROGRESS.labelAr).toBe('في الطريق');
    expect(TRIP_REQUEST_STATUS_META.OPEN.labelAr).toBe('متاح للسائقين');
  });
});
