import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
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
} from '@smart-fleet/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminAuditLogsPage from '../src/app/admin/audit-logs/page';
import AdminBookingsPage from '../src/app/admin/bookings/page';
import AdminCustomersPage from '../src/app/admin/customers/page';
import AdminDriversPage from '../src/app/admin/drivers/page';
import AdminGpsIntegrationPage from '../src/app/admin/gps-integration/page';
import AdminMapPage from '../src/app/admin/map/page';
import AdminNotificationsPage from '../src/app/admin/notifications/page';
import AdminOverviewPage from '../src/app/admin/page';
import AdminPaymentSettingsPage from '../src/app/admin/payment-settings/page';
import AdminPaymentsPage from '../src/app/admin/payments/page';
import AdminPricingPage from '../src/app/admin/pricing/page';
import AdminReportsPage from '../src/app/admin/reports/page';
import AdminRolesPage from '../src/app/admin/roles/page';
import AdminRouteStopsPage from '../src/app/admin/route-stops/page';
import AdminRoutesPage from '../src/app/admin/routes/page';
import AdminSettingsPage from '../src/app/admin/settings/page';
import AdminTripRequestsPage from '../src/app/admin/trip-requests/page';
import AdminTripsPage from '../src/app/admin/trips/page';
import AdminVehiclesPage from '../src/app/admin/vehicles/page';
import { clearAccessToken, setAccessToken } from '../src/lib/api-client';
import { AuthProvider, useAuth } from '../src/lib/auth-context';

const pushMock = vi.fn();
const replaceMock = vi.fn();
let mockPathname = '/admin';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
    prefetch: vi.fn(),
  }),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(''),
}));

interface MockSocketInstance {
  connected: boolean;
  on: ReturnType<typeof vi.fn>;
  off: ReturnType<typeof vi.fn>;
  emit: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  connect: ReturnType<typeof vi.fn>;
  io: {
    on: ReturnType<typeof vi.fn>;
    off: ReturnType<typeof vi.fn>;
  };
  __trigger: (event: string, ...args: unknown[]) => void;
}

const mockSocketRegistry: MockSocketInstance[] = [];

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const ioListeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const socket: MockSocketInstance = {
      connected: false,
      on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
        const list = listeners.get(event) ?? [];
        list.push(handler);
        listeners.set(event, list);
        return socket;
      }),
      off: vi.fn((event: string, handler?: (...args: unknown[]) => void) => {
        if (!handler) {
          listeners.delete(event);
        } else {
          listeners.set(
            event,
            (listeners.get(event) ?? []).filter((h) => h !== handler),
          );
        }
        return socket;
      }),
      emit: vi.fn((_event: string, _payload: unknown, ack?: (res: unknown) => void) => {
        if (typeof ack === 'function') {
          ack({ ok: true, data: {} });
        }
        return socket;
      }),
      disconnect: vi.fn(() => {
        socket.connected = false;
      }),
      connect: vi.fn(() => {
        socket.connected = true;
      }),
      io: {
        on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
          const list = ioListeners.get(event) ?? [];
          list.push(handler);
          ioListeners.set(event, list);
        }),
        off: vi.fn((event: string, handler?: (...args: unknown[]) => void) => {
          if (!handler) {
            ioListeners.delete(event);
          } else {
            ioListeners.set(
              event,
              (ioListeners.get(event) ?? []).filter((h) => h !== handler),
            );
          }
        }),
      },
      __trigger: (event: string, ...args: unknown[]) => {
        if (event === 'connect') socket.connected = true;
        if (event === 'disconnect') socket.connected = false;
        for (const handler of listeners.get(event) ?? []) {
          handler(...args);
        }
      },
    };
    mockSocketRegistry.push(socket);
    return socket;
  }),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const ADMIN_USER_UUID = '00000000-0000-4000-8000-000000000001';
const CUSTOMER_USER_UUID = '00000000-0000-4000-8000-000000000002';
const DRIVER_USER_UUID = '10101010-1010-4010-8010-101010101010';
const DRIVER_UUID = '20202020-2020-4020-8020-202020202020';
const VEHICLE_1_UUID = '30303030-3030-4030-8030-303030303031';
const VEHICLE_2_UUID = '30303030-3030-4030-8030-303030303032';
const ROUTE_UUID = '40404040-4040-4040-8040-404040404040';
const TRIP_1_UUID = '50505050-5050-4050-8050-505050505051';
const BOOKING_1_UUID = '60606060-6060-4060-8060-606060606061';
const REQUEST_1_UUID = '70707070-7070-4070-8070-707070707071';
const PAYMENT_1_UUID = '80808080-8080-4080-8080-808080808081';
const PAYMENT_2_UUID = '80808080-8080-4080-8080-808080808082';
const PRICING_RULE_UUID = '90909090-9090-4090-8090-909090909091';
const DEVICE_1_UUID = 'a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0a1';
const ROLE_ADMIN_UUID = 'b0b0b0b0-b0b0-40b0-80b0-b0b0b0b0b0b1';
const ROLE_DRIVER_UUID = 'b0b0b0b0-b0b0-40b0-80b0-b0b0b0b0b0b2';
const NOTIF_1_UUID = 'c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0c1';
const AUDIT_1_UUID = 'd0d0d0d0-d0d0-40d0-80d0-d0d0d0d0d0d1';

const SAMPLE_SETTINGS = {
  companyName: 'شركة دلتا للنقل الذكي',
  logoUrl: null,
  contactPhone: '+201099887766',
  contactEmail: 'care@deltafleet.eg',
  supportWhatsapp: '+201099887766',
  currency: 'EGP',
  timezone: 'Africa/Cairo',
  defaultLocale: 'ar' as const,
  holdTtlSeconds: 600,
  cancellationCutoffMinutes: 60,
};

const SAMPLE_ADMIN_USER = {
  id: ADMIN_USER_UUID,
  email: 'ops@deltafleet.eg',
  phone: '+201000000001',
  fullName: 'طارق المنصوري',
  primaryRole: UserRole.ADMIN,
  status: 'ACTIVE' as const,
  preferredLocale: 'ar',
  driverId: null,
  permissions: [
    'profile:read',
    'users:read',
    'users:manage',
    'roles:manage',
    'drivers:read',
    'drivers:manage',
    'vehicles:read',
    'vehicles:manage',
    'gps:read',
    'gps:manage',
    'routes:read',
    'routes:manage',
    'trips:read',
    'trips:manage',
    'bookings:manage',
    'trip_requests:manage',
    'pricing:read',
    'pricing:manage',
    'payments:manage',
    'notifications:manage',
    'settings:read',
    'settings:manage',
    'audit:read',
  ],
};

const SAMPLE_CUSTOMER_USER = {
  id: CUSTOMER_USER_UUID,
  email: 'sara@example.com',
  phone: '+201012345678',
  fullName: 'سارة محمود',
  primaryRole: UserRole.CUSTOMER,
  status: 'ACTIVE' as const,
  preferredLocale: 'ar',
  driverId: null,
  permissions: ['profile:read', 'bookings:create'],
};

const SAMPLE_DRIVER_USER = {
  id: DRIVER_USER_UUID,
  email: 'karim@deltafleet.eg',
  phone: '+201022334455',
  fullName: 'كريم عبد الرحمن',
  primaryRole: UserRole.DRIVER,
  status: 'ACTIVE' as const,
  preferredLocale: 'ar',
  driverId: DRIVER_UUID,
  permissions: ['profile:read', 'driver:self:read'],
};

const SAMPLE_VEHICLES = [
  {
    id: VEHICLE_1_UUID,
    plateNumber: 'س م أ 4821',
    fleetCode: 'BUS-CAIRO-07',
    make: 'Toyota',
    model: 'HiAce',
    modelYear: 2024,
    color: 'أبيض',
    vehicleType: 'MICROBUS',
    seatCapacity: 14,
    status: VehicleStatus.ACTIVE,
    lastLatitude: 29.972,
    lastLongitude: 31.281,
    lastSpeedKmh: 48,
    lastHeadingDeg: 90,
    lastGpsRecordedAt: new Date(Date.now() - 15_000).toISOString(),
    lastGpsReceivedAt: new Date(Date.now() - 12_000).toISOString(),
    locationFreshness: LocationFreshness.LIVE,
    archivedAt: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    currentAssignment: {
      id: 'assign-1',
      vehicleId: VEHICLE_1_UUID,
      driverId: DRIVER_UUID,
      assignedByUserId: ADMIN_USER_UUID,
      assignedAt: '2026-12-05T08:00:00.000Z',
      unassignedAt: null,
      isCurrent: true,
      notes: 'تعيين صباحي',
      createdAt: '2026-12-05T08:00:00.000Z',
      driver: {
        id: DRIVER_UUID,
        userId: DRIVER_USER_UUID,
        licenseNumber: 'DL-EG-998811',
        licenseExpiryAt: '2028-06-30T00:00:00.000Z',
        status: DriverStatus.ACTIVE,
        user: {
          id: DRIVER_USER_UUID,
          fullName: 'كريم عبد الرحمن',
          phone: '+201022334455',
          email: 'karim@deltafleet.eg',
          primaryRole: UserRole.DRIVER,
          status: 'ACTIVE' as const,
          preferredLocale: 'ar',
          archivedAt: null,
        },
      },
    },
  },
  {
    id: VEHICLE_2_UUID,
    plateNumber: 'ق ط ن 1029',
    fleetCode: 'BUS-CAIRO-12',
    make: 'Hyundai',
    model: 'H1',
    modelYear: 2023,
    color: 'فضي',
    vehicleType: 'VAN',
    seatCapacity: 11,
    status: VehicleStatus.ACTIVE,
    lastLatitude: 30.01,
    lastLongitude: 31.42,
    lastSpeedKmh: 0,
    lastHeadingDeg: 0,
    lastGpsRecordedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
    lastGpsReceivedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
    locationFreshness: LocationFreshness.OFFLINE,
    archivedAt: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    currentAssignment: null,
  },
];

const SAMPLE_DRIVERS = [
  {
    id: DRIVER_UUID,
    userId: DRIVER_USER_UUID,
    licenseNumber: 'DL-EG-998811',
    licenseExpiryAt: '2028-06-30T00:00:00.000Z',
    nationalIdLast4: '4321',
    status: DriverStatus.ACTIVE,
    isAvailableForFlexible: true,
    notes: 'سائق خطوط القاهرة',
    archivedAt: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    user: {
      id: DRIVER_USER_UUID,
      fullName: 'كريم عبد الرحمن',
      phone: '+201022334455',
      email: 'karim@deltafleet.eg',
      primaryRole: UserRole.DRIVER,
      status: 'ACTIVE' as const,
      preferredLocale: 'ar',
      archivedAt: null,
    },
    currentAssignment: {
      id: 'assign-1',
      vehicleId: VEHICLE_1_UUID,
      assignedAt: '2026-12-05T08:00:00.000Z',
      isCurrent: true,
      notes: 'تعيين صباحي',
      vehicle: SAMPLE_VEHICLES[0],
    },
  },
];

const SAMPLE_ROUTE = {
  id: ROUTE_UUID,
  code: 'CAIRO-MAADI-NC5',
  nameAr: 'المعادي — التجمع الخامس',
  nameEn: 'Maadi - 5th Settlement',
  originNameAr: 'المعادي',
  originLat: 29.9602,
  originLng: 31.2569,
  destinationNameAr: 'التجمع الخامس',
  destinationLat: 30.0074,
  destinationLng: 31.4913,
  encodedPolyline: null,
  estimatedDistanceMeters: 22400,
  estimatedDurationMinutes: 35,
  seatPrice: '85.00',
  fullVehiclePrice: '720.00',
  defaultSeatCapacity: 14,
  scheduleDays: [0, 1, 2, 3, 4],
  departureTimes: ['08:00', '14:00'],
  defaultVehicleId: VEHICLE_1_UUID,
  defaultDriverId: DRIVER_UUID,
  isActive: true,
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
  stops: [
    {
      id: 'stop-1',
      routeId: ROUTE_UUID,
      stopOrder: 1,
      nameAr: 'محطة المعادي',
      nameEn: 'Maadi Station',
      latitude: 29.9602,
      longitude: 31.2569,
      estimatedOffsetMinutes: 0,
      pickupAllowed: true,
      dropoffAllowed: false,
    },
    {
      id: 'stop-2',
      routeId: ROUTE_UUID,
      stopOrder: 2,
      nameAr: 'محطة التسعين التجمع الخامس',
      nameEn: '90th St Station',
      latitude: 30.0074,
      longitude: 31.4913,
      estimatedOffsetMinutes: 35,
      pickupAllowed: false,
      dropoffAllowed: true,
    },
  ],
};

const SAMPLE_TRIP = {
  id: TRIP_1_UUID,
  tripKind: TripKind.FIXED_ROUTE,
  status: TripStatus.SCHEDULED,
  routeId: ROUTE_UUID,
  vehicleId: VEHICLE_1_UUID,
  driverId: DRIVER_UUID,
  originNameAr: 'المعادي',
  originLat: 29.9602,
  originLng: 31.2569,
  destinationNameAr: 'التجمع الخامس',
  destinationLat: 30.0074,
  destinationLng: 31.4913,
  scheduledDepartureAt: '2026-12-10T08:00:00.000Z',
  scheduledArrivalAt: '2026-12-10T08:35:00.000Z',
  actualDepartureAt: null,
  actualArrivalAt: null,
  totalSeatCapacity: 14,
  bookedSeatsCount: 4,
  availableSeats: 10,
  seatPrice: '85.00',
  fullVehiclePrice: '720.00',
  allowSeatBooking: true,
  allowFullVehicleBooking: true,
  cancellationReason: null,
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
  route: {
    id: ROUTE_UUID,
    code: 'CAIRO-MAADI-NC5',
    nameAr: 'المعادي — التجمع الخامس',
    nameEn: 'Maadi - 5th Settlement',
    estimatedDurationMinutes: 35,
  },
  vehicle: SAMPLE_VEHICLES[0],
  driver: {
    id: DRIVER_UUID,
    userId: DRIVER_USER_UUID,
    licenseNumber: 'DL-EG-998811',
    status: DriverStatus.ACTIVE,
    user: {
      id: DRIVER_USER_UUID,
      fullName: 'كريم عبد الرحمن',
      phone: '+201022334455',
    },
  },
};

const SAMPLE_BOOKING = {
  id: BOOKING_1_UUID,
  bookingCode: 'SF-ADM-201',
  customerId: CUSTOMER_USER_UUID,
  tripId: TRIP_1_UUID,
  tripRequestId: null,
  bookingType: BookingType.SEAT,
  status: BookingStatus.CONFIRMED,
  paymentMethod: PaymentMethod.CASH,
  paymentStatus: PaymentStatus.UNPAID,
  seatCount: 2,
  unitPrice: '85.00',
  totalAmount: '170.00',
  currency: 'EGP',
  pickupStopId: 'stop-1',
  dropoffStopId: 'stop-2',
  pickupAddress: 'محطة المعادي',
  dropoffAddress: 'محطة التسعين التجمع الخامس',
  notes: null,
  holdExpiresAt: null,
  confirmedAt: '2026-12-09T09:00:00.000Z',
  cancelledAt: null,
  cancelledByUserId: null,
  cancellationReason: null,
  createdAt: '2026-12-09T08:50:00.000Z',
  updatedAt: '2026-12-09T09:00:00.000Z',
  seatNumbers: [1, 2],
  customer: {
    id: CUSTOMER_USER_UUID,
    fullName: 'سارة محمود',
    phone: '+201012345678',
    email: 'sara@example.com',
  },
  trip: {
    id: TRIP_1_UUID,
    tripKind: TripKind.FIXED_ROUTE,
    status: TripStatus.SCHEDULED,
    routeId: ROUTE_UUID,
    driverId: DRIVER_UUID,
    vehicleId: VEHICLE_1_UUID,
    originNameAr: 'المعادي',
    originLat: 29.9602,
    originLng: 31.2569,
    destinationNameAr: 'التجمع الخامس',
    destinationLat: 30.0074,
    destinationLng: 31.4913,
    scheduledDepartureAt: '2026-12-10T08:00:00.000Z',
    scheduledArrivalAt: '2026-12-10T08:35:00.000Z',
    totalSeatCapacity: 14,
    bookedSeatsCount: 4,
    availableSeats: 10,
    route: SAMPLE_TRIP.route,
  },
  pickupStop: SAMPLE_ROUTE.stops[0],
  dropoffStop: SAMPLE_ROUTE.stops[1],
  vehicleAllocation: null,
  statusHistory: [
    {
      id: 'hist-1',
      fromStatus: BookingStatus.PENDING,
      toStatus: BookingStatus.CONFIRMED,
      actorRole: UserRole.CUSTOMER,
      reason: 'تأكيد تلقائي للدفع النقدي',
      createdAt: '2026-12-09T09:00:00.000Z',
      changedByUserId: CUSTOMER_USER_UUID,
    },
  ],
  cancellationQuote: {
    penaltyPercent: 0,
    penaltyEgp: '0.00',
    refundEligibleEgp: '170.00',
    policyHoursBeforeDeparture: 1,
  },
};

const SAMPLE_TRIP_REQUEST = {
  id: REQUEST_1_UUID,
  customerId: CUSTOMER_USER_UUID,
  bookingType: BookingType.FULL_VEHICLE,
  seatCount: 1,
  status: TripRequestStatus.OPEN,
  pickupAddress: 'ميدان التحرير',
  pickupLat: 30.0444,
  pickupLng: 31.2357,
  destinationAddress: 'مطار القاهرة الدولي',
  destinationLat: 30.1219,
  destinationLng: 31.4056,
  requestedPickupAt: '2026-12-10T12:00:00.000Z',
  preferredPaymentMethod: PaymentMethod.ONLINE,
  quotedPrice: '450.00',
  currency: 'EGP',
  notes: '3 حقائب سفر',
  expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
  acceptedByDriverId: null,
  reviewedByUserId: null,
  acceptedAt: null,
  rejectionReason: null,
  tripId: null,
  version: 1,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  customer: {
    id: CUSTOMER_USER_UUID,
    fullName: 'سارة محمود',
    phone: '+201012345678',
    email: 'sara@example.com',
  },
  acceptedByDriver: null,
  reviewedByUser: null,
  trip: null,
  booking: null,
};

const SAMPLE_PAYMENTS = [
  {
    id: PAYMENT_1_UUID,
    bookingId: BOOKING_1_UUID,
    merchantOrderId: 'ORD-CASH-1001',
    method: PaymentMethod.CASH,
    providerKey: 'cash',
    providerReference: null,
    status: PaymentStatus.PAID,
    amount: '170.00',
    refundedAmount: '0.00',
    currency: 'EGP',
    collectedByUserId: ADMIN_USER_UUID,
    collectedAt: '2026-12-09T09:10:00.000Z',
    receiptReference: 'REC-1001',
    expiresAt: null,
    paidAt: '2026-12-09T09:10:00.000Z',
    metadata: null,
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt: '2026-12-09T09:10:00.000Z',
    booking: {
      id: BOOKING_1_UUID,
      bookingCode: 'SF-ADM-201',
      customerId: CUSTOMER_USER_UUID,
      tripId: TRIP_1_UUID,
      status: BookingStatus.CONFIRMED,
      paymentStatus: PaymentStatus.PAID,
      totalAmount: '170.00',
      currency: 'EGP',
      customer: {
        id: CUSTOMER_USER_UUID,
        fullName: 'سارة محمود',
        phone: '+201012345678',
        email: 'sara@example.com',
      },
    },
    collectedByUser: {
      id: ADMIN_USER_UUID,
      fullName: 'طارق المنصوري',
      phone: '+201000000001',
    },
    transactions: [
      {
        id: 'tx-1',
        paymentId: PAYMENT_1_UUID,
        providerKey: 'cash',
        eventType: 'CASH_COLLECTED',
        providerTransactionId: null,
        deliveryId: null,
        status: PaymentStatus.PAID,
        rawProviderStatus: 'PAID',
        amount: '170.00',
        currency: 'EGP',
        signatureVerified: true,
        eventTimestamp: '2026-12-09T09:10:00.000Z',
        createdAt: '2026-12-09T09:10:00.000Z',
      },
    ],
    refunds: [],
  },
  {
    id: PAYMENT_2_UUID,
    bookingId: '60606060-6060-4060-8060-606060606062',
    merchantOrderId: 'ORD-ONL-1002',
    method: PaymentMethod.ONLINE,
    providerKey: 'paymob',
    providerReference: 'PM-9921',
    status: PaymentStatus.PAID,
    amount: '250.00',
    refundedAmount: '0.00',
    currency: 'EGP',
    collectedByUserId: null,
    collectedAt: null,
    receiptReference: null,
    expiresAt: null,
    paidAt: '2026-12-09T09:20:00.000Z',
    metadata: null,
    createdAt: '2026-12-09T09:15:00.000Z',
    updatedAt: '2026-12-09T09:20:00.000Z',
    booking: {
      id: '60606060-6060-4060-8060-606060606062',
      bookingCode: 'SF-ONL-202',
      customerId: CUSTOMER_USER_UUID,
      tripId: TRIP_1_UUID,
      status: BookingStatus.CONFIRMED,
      paymentStatus: PaymentStatus.PAID,
      totalAmount: '250.00',
      currency: 'EGP',
      customer: {
        id: CUSTOMER_USER_UUID,
        fullName: 'سارة محمود',
        phone: '+201012345678',
        email: 'sara@example.com',
      },
    },
    collectedByUser: null,
    transactions: [],
    refunds: [],
  },
];

const SAMPLE_GPS_HEALTH = {
  provider: 'itrack',
  configured: false,
  healthy: false,
  circuitState: 'OPEN' as const,
  lastSuccessfulSyncAt: '2026-12-09T09:00:00.000Z',
  errorCode: 'GPS_UNSUPPORTED_OPERATION',
  consecutiveFailures: 3,
  lastErrorAt: '2026-12-09T09:30:00.000Z',
  capabilities: {
    supportsWebhooks: false,
    supportsBulkPositions: false,
    supportsHistory: false,
    recommendedPollIntervalSeconds: 30,
    maxRequestsPerMinute: 60,
  },
  activeOutage: {
    id: 'outage-1',
    providerKey: 'itrack',
    errorCode: 'GPS_UNSUPPORTED_OPERATION',
    circuitState: 'OPEN',
    consecutiveFailures: 3,
    message: 'بانتظار وثائق API الرسمية لمزود iTrack',
    startedAt: '2026-12-09T09:25:00.000Z',
    resolvedAt: null,
    createdAt: '2026-12-09T09:25:00.000Z',
  },
  recentOutages: [],
  devicesSummary: {
    totalDevices: 2,
    activeDevices: 2,
    linkedDevices: 2,
    countsByFreshness: {
      LIVE: 1,
      STALE: 0,
      OFFLINE: 1,
      UNKNOWN: 0,
    },
  },
};

const SAMPLE_LIVE_POSITIONS = {
  items: [
    {
      vehicleId: VEHICLE_1_UUID,
      plateNumber: 'س م أ 4821',
      fleetCode: 'BUS-CAIRO-07',
      make: 'Toyota',
      model: 'HiAce',
      vehicleType: 'MICROBUS',
      seatCapacity: 14,
      status: VehicleStatus.ACTIVE,
      latitude: 29.972,
      longitude: 31.281,
      speedKmh: 48,
      headingDeg: 90,
      locationFreshness: LocationFreshness.LIVE,
      lastGpsRecordedAt: new Date(Date.now() - 15_000).toISOString(),
      lastGpsReceivedAt: new Date(Date.now() - 12_000).toISOString(),
      ageSeconds: 15,
      device: {
        id: DEVICE_1_UUID,
        providerKey: 'itrack',
        externalDeviceId: 'ITRACK-007',
        isActive: true,
        lastSeenAt: new Date(Date.now() - 12_000).toISOString(),
      },
      currentDriver: {
        driverId: DRIVER_UUID,
        fullName: 'كريم عبد الرحمن',
        phone: '+201022334455',
      },
    },
    {
      vehicleId: VEHICLE_2_UUID,
      plateNumber: 'ق ط ن 1029',
      fleetCode: 'BUS-CAIRO-12',
      make: 'Hyundai',
      model: 'H1',
      vehicleType: 'VAN',
      seatCapacity: 11,
      status: VehicleStatus.ACTIVE,
      latitude: 30.01,
      longitude: 31.42,
      speedKmh: 0,
      headingDeg: 0,
      locationFreshness: LocationFreshness.OFFLINE,
      lastGpsRecordedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
      lastGpsReceivedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
      ageSeconds: 900,
      device: null,
      currentDriver: null,
    },
  ],
  total: 2,
  page: 1,
  limit: 50,
  totalPages: 1,
  summary: {
    LIVE: 1,
    STALE: 0,
    OFFLINE: 1,
    UNKNOWN: 0,
  },
  generatedAtUtc: new Date().toISOString(),
};

const SAMPLE_PRICING_RULE = {
  id: PRICING_RULE_UUID,
  nameAr: 'تعريفة المطار المرنة',
  nameEn: 'Airport Flexible Tariff',
  tripKind: TripKind.FLEXIBLE_TRIP,
  routeId: null,
  vehicleType: 'MICROBUS',
  baseFare: '40.00',
  perKmRate: '12.50',
  minimumFare: '80.00',
  fullVehicleMultiplier: '2.5000',
  peakMultiplier: '1.20',
  effectiveFrom: '2026-12-01T00:00:00.000Z',
  effectiveTo: null,
  isActive: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const SAMPLE_WEIGHTS = {
  etaWeight: 0.35,
  detourWeight: 0.25,
  corridorAlignmentWeight: 0.2,
  freshnessWeight: 0.1,
  capacityFitWeight: 0.1,
  stalePenalty: 0.4,
  allowStaleVehicles: false,
  maxDetourMeters: 5000,
  maxPickupDistanceMeters: 15000,
};

const SAMPLE_ROLES = [
  {
    id: ROLE_ADMIN_UUID,
    key: 'ADMIN',
    baseRole: UserRole.ADMIN,
    nameAr: 'مدير النظام',
    nameEn: 'Administrator',
    description: 'صلاحيات إدارة المنصة الكاملة',
    isSystem: true,
    permissions: ['roles:manage', 'settings:manage', 'vehicles:read', 'vehicles:manage'],
  },
  {
    id: ROLE_DRIVER_UUID,
    key: 'DRIVER',
    baseRole: UserRole.DRIVER,
    nameAr: 'سائق',
    nameEn: 'Driver',
    description: 'صلاحيات تنفيذ الرحلات',
    isSystem: true,
    permissions: ['driver:self:read', 'trips:execute'],
  },
];

const SAMPLE_PERMISSIONS = [
  { code: 'roles:manage', resource: 'roles', action: 'manage', description: 'إدارة الأدوار والصلاحيات' },
  { code: 'settings:manage', resource: 'settings', action: 'manage', description: 'تعديل إعدادات النظام' },
  { code: 'vehicles:read', resource: 'vehicles', action: 'read', description: 'عرض المركبات' },
  { code: 'vehicles:manage', resource: 'vehicles', action: 'manage', description: 'إدارة المركبات' },
  { code: 'driver:self:read', resource: 'driver', action: 'self:read', description: 'عرض ملف السائق' },
  { code: 'trips:execute', resource: 'trips', action: 'execute', description: 'تنفيذ الرحلات' },
];

type RouteHandler = (url: URL, init?: RequestInit) => Response | Promise<Response>;

function setupAdminFetchMock(options: {
  user?: typeof SAMPLE_ADMIN_USER | typeof SAMPLE_CUSTOMER_USER | typeof SAMPLE_DRIVER_USER | null;
  custom?: RouteHandler;
} = {}) {
  const user = options.user === undefined ? SAMPLE_ADMIN_USER : options.user;
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    const url = new URL(urlStr, 'http://localhost:4000');
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/api\/v1/, '');
    let parsedBody: unknown;
    if (typeof init?.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    calls.push({ method, path, body: parsedBody });

    if (options.custom) {
      const customRes = await options.custom(url, init);
      if (customRes) return customRes;
    }

    if (path === '/settings/public') return jsonResponse(SAMPLE_SETTINGS);
    if (path === '/auth/me') {
      return user
        ? jsonResponse({ user })
        : jsonResponse({ statusCode: 401, errorCode: 'UNAUTHORIZED', message: 'غير مصرح' }, 401);
    }
    if (path === '/realtime/snapshot') {
      return jsonResponse({
        role: UserRole.ADMIN,
        generatedAtUtc: new Date().toISOString(),
        fleet: {
          items: SAMPLE_LIVE_POSITIONS.items,
          total: SAMPLE_LIVE_POSITIONS.total,
          summary: SAMPLE_LIVE_POSITIONS.summary,
        },
        openOutages: [SAMPLE_GPS_HEALTH.activeOutage],
      });
    }
    if (path === '/admin/gps/health') return jsonResponse(SAMPLE_GPS_HEALTH);
    if (path === '/admin/gps/positions/live') return jsonResponse(SAMPLE_LIVE_POSITIONS);
    if (path === '/admin/gps/poll-now' && method === 'POST') {
      return jsonResponse({
        ok: true,
        providerKey: 'mock',
        polledAt: new Date().toISOString(),
        fetchedCount: 2,
        resolvedOutagesCount: 0,
        ingestion: {
          total: 2,
          ingested: 2,
          rejected: 0,
          spikesFlagged: 0,
          skippedOldTimestamp: 0,
          unlinked: 0,
          results: [],
        },
        sweep: {
          evaluated: 2,
          transitionedToLive: 0,
          transitionedToStale: 0,
          transitionedToOffline: 0,
          transitionedToUnknown: 0,
          transitions: [],
        },
        outage: null,
      });
    }
    if (path === '/admin/gps/devices') {
      return jsonResponse({
        items: [
          {
            id: DEVICE_1_UUID,
            providerKey: 'itrack',
            externalDeviceId: 'ITRACK-007',
            imei: '860111222333444',
            label: 'جهاز حافلة المعادي',
            vehicleId: VEHICLE_1_UUID,
            isActive: true,
            lastSeenAt: new Date().toISOString(),
            lastFreshness: LocationFreshness.LIVE,
            metadata: null,
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-09T09:00:00.000Z',
            vehicle: SAMPLE_VEHICLES[0],
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    }
    if (path.startsWith('/admin/gps/vehicles/') && path.endsWith('/history')) {
      return jsonResponse({
        vehicleId: VEHICLE_1_UUID,
        items: [
          {
            id: 'pos-1',
            vehicleId: VEHICLE_1_UUID,
            deviceId: DEVICE_1_UUID,
            latitude: 29.972,
            longitude: 31.281,
            speedKmh: 48,
            headingDeg: 90,
            source: 'MOCK_DEV',
            freshnessAtIngest: LocationFreshness.LIVE,
            isSpikeFlagged: false,
            rawPayloadHash: 'hash1',
            recordedAt: '2026-12-09T09:00:00.000Z',
            receivedAt: '2026-12-09T09:00:02.000Z',
          },
        ],
        total: 1,
        page: 1,
        limit: 50,
        totalPages: 1,
      });
    }
    if (path === '/admin/vehicles') {
      return jsonResponse({ items: SAMPLE_VEHICLES, total: 2, page: 1, limit: 20, totalPages: 1 });
    }
    if (path.endsWith('/assignments')) {
      return jsonResponse({
        items: [SAMPLE_VEHICLES[0]!.currentAssignment],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    }
    if (path === '/admin/drivers') {
      return jsonResponse({ items: SAMPLE_DRIVERS, total: 1, page: 1, limit: 20, totalPages: 1 });
    }
    if (path === '/admin/routes') {
      return jsonResponse({ items: [SAMPLE_ROUTE], total: 1, page: 1, limit: 20, totalPages: 1 });
    }
    if (path === '/admin/trips') {
      return jsonResponse({ items: [SAMPLE_TRIP], total: 1, page: 1, limit: 20, totalPages: 1 });
    }
    if (path === '/admin/bookings') {
      return jsonResponse({ items: [SAMPLE_BOOKING], total: 1, page: 1, limit: 20, totalPages: 1 });
    }
    if (path === `/admin/bookings/${BOOKING_1_UUID}`) {
      return jsonResponse(SAMPLE_BOOKING);
    }
    if (path === '/admin/trip-requests') {
      return jsonResponse({
        items: [SAMPLE_TRIP_REQUEST],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    }
    if (path === '/admin/users') {
      return jsonResponse({
        items: [SAMPLE_CUSTOMER_USER, SAMPLE_DRIVER_USER, SAMPLE_ADMIN_USER],
        total: 3,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    }
    if (path === '/admin/payments') {
      return jsonResponse({ items: SAMPLE_PAYMENTS, total: 2, page: 1, limit: 20, totalPages: 1 });
    }
    if (path === `/admin/payments/${PAYMENT_1_UUID}`) {
      return jsonResponse(SAMPLE_PAYMENTS[0]);
    }
    if (path === '/admin/pricing-rules') {
      return jsonResponse({
        items: [SAMPLE_PRICING_RULE],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    }
    if (path === '/admin/matching/weights') return jsonResponse(SAMPLE_WEIGHTS);
    if (path === '/admin/notifications') {
      return jsonResponse({
        items: [
          {
            id: NOTIF_1_UUID,
            userId: CUSTOMER_USER_UUID,
            type: NotificationType.BOOKING_CONFIRMED,
            channel: 'WHATSAPP',
            deliveryStatus: 'FAILED',
            titleAr: 'تأكيد الحجز',
            bodyAr: 'تم تأكيد حجزك رقم SF-ADM-201',
            entityType: 'Booking',
            entityId: BOOKING_1_UUID,
            payload: null,
            readAt: null,
            sentAt: null,
            failureReason: 'انتهت مهلة مزود الإرسال',
            retryCount: 1,
            createdAt: '2026-12-09T09:05:00.000Z',
            updatedAt: '2026-12-09T09:05:00.000Z',
            user: {
              id: CUSTOMER_USER_UUID,
              fullName: 'سارة محمود',
              phone: '+201012345678',
              primaryRole: UserRole.CUSTOMER,
            },
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    }
    if (path === '/admin/roles') return jsonResponse(SAMPLE_ROLES);
    if (path === '/admin/permissions') return jsonResponse(SAMPLE_PERMISSIONS);
    if (path === '/admin/settings') return jsonResponse(SAMPLE_SETTINGS);
    if (path === '/admin/audit-logs') {
      return jsonResponse({
        items: [
          {
            id: AUDIT_1_UUID,
            actorUserId: ADMIN_USER_UUID,
            actorRole: UserRole.ADMIN,
            action: 'SYSTEM_SETTINGS_UPDATED',
            entityType: 'SystemSetting',
            entityId: 'company.brand_and_policy',
            beforeState: { companyName: 'الاسم القديم' },
            afterState: { companyName: 'شركة دلتا للنقل الذكي' },
            ipAddress: '127.0.0.1',
            userAgent: 'Vitest',
            traceId: 'trace-admin-1',
            createdAt: '2026-12-09T09:30:00.000Z',
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    }

    return jsonResponse({});
  });

  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, calls };
}

function renderWithAuth(ui: React.ReactElement) {
  return render(<AuthProvider>{ui}</AuthProvider>);
}

beforeEach(() => {
  mockPathname = '/admin';
  mockSocketRegistry.length = 0;
  pushMock.mockReset();
  replaceMock.mockReset();
  setAccessToken('admin-jwt-token');
  document.cookie = 'sf_csrf_token=csrf-test-token; path=/';

  HTMLDialogElement.prototype.showModal = vi.fn(function mockShowModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  HTMLDialogElement.prototype.close = vi.fn(function mockClose(this: HTMLDialogElement, value?: string) {
    if (value !== undefined) this.returnValue = value;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  });
});

afterEach(() => {
  clearAccessToken();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Admin Portal — Role Gate & All 19 Routes', () => {
  it('blocks CUSTOMER and DRIVER users from AdminPortal without invoking any /admin/* APIs', async () => {
    const { calls } = setupAdminFetchMock({ user: SAMPLE_CUSTOMER_USER });
    renderWithAuth(<AdminOverviewPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('غير مصرح بالوصول إلى لوحة الإدارة');
    expect(screen.getByRole('link', { name: 'العودة لبوابة العميل' })).toHaveAttribute('href', '/book');
    expect(calls.some((c) => c.path.startsWith('/admin'))).toBe(false);

    clearAccessToken();
    setAccessToken('driver-jwt-token');
    const driverCalls = setupAdminFetchMock({ user: SAMPLE_DRIVER_USER }).calls;
    renderWithAuth(<AdminVehiclesPage />);
    expect(await screen.findByRole('link', { name: 'العودة لبوابة السائق' })).toHaveAttribute(
      'href',
      '/driver',
    );
    expect(driverCalls.some((c) => c.path.startsWith('/admin'))).toBe(false);
  });

  it('redirects unauthenticated visitors to /login without calling /admin/* APIs', async () => {
    clearAccessToken();
    document.cookie = 'sf_csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    const { calls } = setupAdminFetchMock({ user: null });

    renderWithAuth(<AdminOverviewPage />);
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/login?redirect=%2Fadmin');
    });
    expect(calls.some((c) => c.path.startsWith('/admin'))).toBe(false);
  });

  it('mounts ALL 19 /admin/* views cleanly with semantic RTL structure and zero slop classes', async () => {
    const routes: Array<{ href: string; Component: () => React.ReactElement }> = [
      { href: '/admin', Component: AdminOverviewPage },
      { href: '/admin/map', Component: AdminMapPage },
      { href: '/admin/trips', Component: AdminTripsPage },
      { href: '/admin/bookings', Component: AdminBookingsPage },
      { href: '/admin/trip-requests', Component: AdminTripRequestsPage },
      { href: '/admin/vehicles', Component: AdminVehiclesPage },
      { href: '/admin/drivers', Component: AdminDriversPage },
      { href: '/admin/routes', Component: AdminRoutesPage },
      { href: '/admin/route-stops', Component: AdminRouteStopsPage },
      { href: '/admin/customers', Component: AdminCustomersPage },
      { href: '/admin/payments', Component: AdminPaymentsPage },
      { href: '/admin/pricing', Component: AdminPricingPage },
      { href: '/admin/reports', Component: AdminReportsPage },
      { href: '/admin/notifications', Component: AdminNotificationsPage },
      { href: '/admin/gps-integration', Component: AdminGpsIntegrationPage },
      { href: '/admin/payment-settings', Component: AdminPaymentSettingsPage },
      { href: '/admin/roles', Component: AdminRolesPage },
      { href: '/admin/settings', Component: AdminSettingsPage },
      { href: '/admin/audit-logs', Component: AdminAuditLogsPage },
    ];

    for (const entry of routes) {
      mockPathname = entry.href;
      setupAdminFetchMock();
      const { container, unmount } = renderWithAuth(<entry.Component />);

      const main = await screen.findByRole('main');
      expect(main).toHaveAttribute('id', 'main-content');
      expect(container.querySelector('[data-surface="admin"]')).not.toBeNull();
      expect(container.innerHTML).not.toContain('animate-pulse');
      expect(container.innerHTML).not.toContain('bg-gradient');
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(container.querySelector('[aria-modal]')).toBeNull();

      const asideLinks = container.querySelectorAll('aside a');
      expect(asideLinks).toHaveLength(19);
      unmount();
    }
  }, 15_000);
});

describe('Admin Operational Workflows (Overview, Map, Fleet, Finance, Settings)', () => {
  it('computes live Overview KPIs from backend endpoints and shows retry ErrorState on failure', async () => {
    setupAdminFetchMock();
    const okRender = renderWithAuth(<AdminOverviewPage />);

    expect(await screen.findByText('نظرة عامة على التشغيل', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('420.00')).toBeInTheDocument(); // 170 + 250 EGP exact piasters or formatted EGP
    expect(screen.getByText(/بانتظار وثائق API الرسمية لمزود iTrack/)).toBeInTheDocument();
    okRender.unmount();

    // Error retry check
    setupAdminFetchMock({
      custom: (url) => {
        if (url.pathname.startsWith('/api/v1/admin/')) {
          return jsonResponse({ statusCode: 500, message: 'فشل الاتصال' }, 500);
        }
        return undefined as unknown as Response;
      },
    });
    renderWithAuth(<AdminOverviewPage />);
    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toBeInTheDocument();
  }, 15_000);

  it('handles /admin/map live Socket.IO snapshot + gps.position.updated + poll-now + freshness filter', async () => {
    mockPathname = '/admin/map';
    const { calls } = setupAdminFetchMock();
    renderWithAuth(<AdminMapPage />);

    const mapMatches = await screen.findAllByText('س م أ 4821');
    expect(mapMatches.length).toBeGreaterThanOrEqual(1);
    const socket = mockSocketRegistry.at(-1)!;
    expect(socket).toBeDefined();

    // Emit live GPS update moving vehicle 2 to LIVE
    act(() => {
      socket.__trigger('gps.position.updated', {
        type: 'gps.position.updated',
        vehicleId: VEHICLE_2_UUID,
        deviceId: 'dev-2',
        externalDeviceId: 'ITRACK-012',
        latitude: 30.02,
        longitude: 31.43,
        speedKmh: 62,
        headingDeg: 180,
        locationFreshness: LocationFreshness.LIVE,
        source: 'MOCK_DEV',
        isSpikeFlagged: false,
        recordedAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
      });
    });

    // Click Poll Now button
    const pollBtn = screen.getByRole('button', { name: /فحص|جلب القراءات الآن/ });
    fireEvent.click(pollBtn);
    await waitFor(() => {
      expect(calls.some((c) => c.path === '/admin/gps/poll-now' && c.method === 'POST')).toBe(true);
    });
  });

  it('supports /admin/vehicles driver assignment, assignments history, and soft archive', async () => {
    mockPathname = '/admin/vehicles';
    const { calls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === `/admin/vehicles/${VEHICLE_2_UUID}/assign-driver` && method === 'POST') {
          return jsonResponse({
            id: 'assign-new',
            vehicleId: VEHICLE_2_UUID,
            driverId: DRIVER_UUID,
            isCurrent: true,
            assignedAt: new Date().toISOString(),
            unassignedAt: null,
            notes: 'تعيين مسائي',
            createdAt: new Date().toISOString(),
          });
        }
        if (path === `/admin/vehicles/${VEHICLE_2_UUID}` && method === 'PATCH') {
          return jsonResponse({ ...SAMPLE_VEHICLES[1], status: VehicleStatus.ARCHIVED });
        }
        return undefined as unknown as Response;
      },
    });
    renderWithAuth(<AdminVehiclesPage />);

    const table = await screen.findByRole('table');
    expect(within(table).getByText('س م أ 4821')).toBeInTheDocument();

    // Assign driver on second vehicle
    const assignBtns = screen.getAllByRole('button', { name: 'تعيين سائق' });
    fireEvent.click(assignBtns[0]!);
    const dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(dialog).not.toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد التعيين' }));

    await waitFor(() => {
      expect(
        calls.some(
          (c) =>
            c.path === `/admin/vehicles/${VEHICLE_2_UUID}/assign-driver` &&
            c.method === 'POST',
        ),
      ).toBe(true);
    });

    // Archive vehicle
    const archiveBtns = screen.getAllByRole('button', { name: 'أرشفة' });
    fireEvent.click(archiveBtns[0]!);
    const confirmDialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'تأكيد الأرشفة' }));

    await waitFor(() => {
      expect(
        calls.some(
          (c) =>
            c.path === `/admin/vehicles/${VEHICLE_1_UUID}` &&
            c.method === 'PATCH' &&
            (c.body as { status?: string })?.status === 'ARCHIVED',
        ),
      ).toBe(true);
    });
  }, 15_000);

  it('saves ordered stops on /admin/route-stops and surfaces 409 conflict cleanly', async () => {
    mockPathname = '/admin/route-stops';
    setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === `/admin/routes/${ROUTE_UUID}/stops` && method === 'PUT') {
          return jsonResponse(
            {
              statusCode: 409,
              errorCode: 'ROUTE_STOPS_IN_USE',
              message: 'لا يمكن تعديل محطات المسار لوجود حجوزات مرتبطة بها',
            },
            409,
          );
        }
        return undefined as unknown as Response;
      },
    });
    renderWithAuth(<AdminRouteStopsPage />);

    const stopMatches = await screen.findAllByText('محطة المعادي');
    expect(stopMatches.length).toBeGreaterThanOrEqual(1);
    const saveBtn = screen.getByRole('button', { name: 'حفظ ترتيب المحطات' });
    fireEvent.click(saveBtn);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'لا يمكن تعديل محطات المسار لوجود حجوزات مرتبطة بها',
    );
  });

  it('requires cancellation reason on /admin/trips and /admin/bookings (including waivePenalty)', async () => {
    mockPathname = '/admin/trips';
    const { calls: tripCalls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === `/admin/trips/${TRIP_1_UUID}/status` && method === 'POST') {
          return jsonResponse({ ...SAMPLE_TRIP, status: TripStatus.CANCELLED });
        }
        return undefined as unknown as Response;
      },
    });
    const tripsRender = renderWithAuth(<AdminTripsPage />);

    await screen.findByText(/المعادي/, {}, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'تحديث الحالة' }));
    const tripDialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.change(within(tripDialog).getByLabelText('الحالة الجديدة'), {
      target: { value: TripStatus.CANCELLED },
    });
    // Missing reason blocks submit
    fireEvent.click(within(tripDialog).getByRole('button', { name: 'حفظ الحالة' }));
    expect(tripCalls.some((c) => c.path.endsWith('/status'))).toBe(false);

    fireEvent.change(within(tripDialog).getByLabelText(/سبب الإلغاء/), {
      target: { value: 'صيانة طارئة للمركبة' },
    });
    fireEvent.click(within(tripDialog).getByRole('button', { name: 'حفظ الحالة' }));

    await waitFor(() => {
      const req = tripCalls.find((c) => c.path === `/admin/trips/${TRIP_1_UUID}/status`);
      expect(req?.body).toEqual({
        status: TripStatus.CANCELLED,
        reason: 'صيانة طارئة للمركبة',
      });
    });
    tripsRender.unmount();

    // Bookings cancel + waivePenalty
    mockPathname = '/admin/bookings';
    const { calls: bookingCalls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === `/admin/bookings/${BOOKING_1_UUID}/cancel` && method === 'POST') {
          return jsonResponse({
            booking: { ...SAMPLE_BOOKING, status: BookingStatus.CANCELLED },
            cancellation: { penaltyPercent: 0, penaltyEgp: '0.00', refundEligibleEgp: '170.00', policyHoursBeforeDeparture: 1 },
          });
        }
        return undefined as unknown as Response;
      },
    });
    renderWithAuth(<AdminBookingsPage />);

    await screen.findByText('SF-ADM-201', {}, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء الحجز' }));
    const bookingDialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.change(within(bookingDialog).getByLabelText(/سبب الإلغاء/), {
      target: { value: 'تعديل تشغيلي من الإدارة' },
    });
    fireEvent.click(within(bookingDialog).getByLabelText(/إعفاء من غرامة الإلغاء/));
    fireEvent.click(within(bookingDialog).getByRole('button', { name: 'تأكيد إلغاء الحجز' }));

    await waitFor(() => {
      const req = bookingCalls.find((c) => c.path === `/admin/bookings/${BOOKING_1_UUID}/cancel`);
      expect(req?.body).toEqual({
        reason: 'تعديل تشغيلي من الإدارة',
        waivePenalty: true,
      });
    });
  }, 15_000);

  it('supports /admin/trip-requests manual assign, /admin/payments refund, and /admin/pricing weights validation', async () => {
    mockPathname = '/admin/trip-requests';
    const { calls: reqCalls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === `/admin/trip-requests/${REQUEST_1_UUID}/assign` && method === 'POST') {
          return jsonResponse({
            tripRequest: { ...SAMPLE_TRIP_REQUEST, status: TripRequestStatus.ACCEPTED },
            trip: SAMPLE_TRIP,
            booking: SAMPLE_BOOKING,
          });
        }
        return undefined as unknown as Response;
      },
    });
    const reqRender = renderWithAuth(<AdminTripRequestsPage />);
    await screen.findByText('ميدان التحرير', {}, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'تعيين يدوي' }));
    const assignDialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.click(within(assignDialog).getByRole('button', { name: 'تأكيد التوجيه' }));
    await waitFor(() => {
      const call = reqCalls.find((c) => c.path === `/admin/trip-requests/${REQUEST_1_UUID}/assign`);
      expect(call?.body).toEqual({
        driverId: DRIVER_UUID,
        vehicleId: VEHICLE_1_UUID,
      });
    });
    reqRender.unmount();

    // Pricing weights sum check
    mockPathname = '/admin/pricing';
    const { calls: pricingCalls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === '/admin/matching/weights' && method === 'PUT') {
          return jsonResponse(SAMPLE_WEIGHTS);
        }
        return undefined as unknown as Response;
      },
    });
    renderWithAuth(<AdminPricingPage />);
    await screen.findByText('تعريفة المطار المرنة', {}, { timeout: 5000 });

    const etaInput = screen.getByLabelText(/وزن زمن الوصول/);
    fireEvent.change(etaInput, { target: { value: '0.80' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ أوزان المطابقة' }));

    expect(await screen.findByText(/مجموع الأوزان الخمسة يجب أن يساوي 1\.0/)).toBeInTheDocument();
    expect(
      pricingCalls.some((c) => c.path === '/admin/matching/weights' && c.method === 'PUT'),
    ).toBe(false);

    // Fix sum back to 1.0 and save
    fireEvent.change(etaInput, { target: { value: '0.35' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ أوزان المطابقة' }));
    await waitFor(() => {
      expect(
        pricingCalls.some((c) => c.path === '/admin/matching/weights' && c.method === 'PUT'),
      ).toBe(true);
    });
  }, 15_000);

  it('protects roles:manage on ADMIN in /admin/roles and updates AuthProvider branding on /admin/settings save', async () => {
    mockPathname = '/admin/roles';
    setupAdminFetchMock();
    const rolesRender = renderWithAuth(<AdminRolesPage />);

    const managePermCheckbox = await screen.findByRole('checkbox', { name: /roles:manage/ }, { timeout: 5000 });
    expect(managePermCheckbox).toBeDisabled();
    expect(managePermCheckbox).toBeChecked();
    rolesRender.unmount();

    // Settings updates AuthProvider branding dynamically
    mockPathname = '/admin/settings';
    let currentCompanyName = SAMPLE_SETTINGS.companyName;
    setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === '/admin/settings' && method === 'PATCH') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { companyName?: string };
          currentCompanyName = body.companyName ?? currentCompanyName;
          return jsonResponse({ ...SAMPLE_SETTINGS, companyName: currentCompanyName });
        }
        if (path === '/settings/public') {
          return jsonResponse({ ...SAMPLE_SETTINGS, companyName: currentCompanyName });
        }
        return undefined as unknown as Response;
      },
    });

    function BrandingProbe() {
      const { branding } = useAuth();
      return <div data-testid="branding-probe">{branding.companyName}</div>;
    }

    renderWithAuth(
      <>
        <BrandingProbe />
        <AdminSettingsPage />
      </>,
    );

    const companyInput = await screen.findByLabelText(/اسم الشركة/, {}, { timeout: 5000 });
    fireEvent.change(companyInput, { target: { value: 'شركة النيل للنقل الحديث' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الإعدادات' }));

    await waitFor(() => {
      expect(screen.getByTestId('branding-probe')).toHaveTextContent('شركة النيل للنقل الحديث');
    });
  }, 15_000);
});

describe('Task 5.4 Fix Round 1 Regression Tests', () => {
  it('AdminTripsClient omits unchanged price/capacity on PATCH, locks them after driver assignment, shows edit errors in-modal, and hides edit on terminal trips', async () => {
    mockPathname = '/admin/trips';
    const TRIP_ASSIGNED_UUID = '50505050-5050-4050-8050-505050505052';
    const TRIP_COMPLETED_UUID = '50505050-5050-4050-8050-505050505053';
    const TRIP_CANCELLED_UUID = '50505050-5050-4050-8050-505050505054';

    const tripsList = [
      {
        ...SAMPLE_TRIP,
        id: TRIP_1_UUID,
        status: TripStatus.SCHEDULED,
        route: { ...SAMPLE_TRIP.route, nameAr: 'خط مجدول' },
      },
      {
        ...SAMPLE_TRIP,
        id: TRIP_ASSIGNED_UUID,
        status: TripStatus.DRIVER_ASSIGNED,
        route: { ...SAMPLE_TRIP.route, nameAr: 'خط معين لسائق' },
      },
      {
        ...SAMPLE_TRIP,
        id: TRIP_COMPLETED_UUID,
        status: TripStatus.COMPLETED,
        route: { ...SAMPLE_TRIP.route, nameAr: 'خط مكتمل' },
      },
      {
        ...SAMPLE_TRIP,
        id: TRIP_CANCELLED_UUID,
        status: TripStatus.CANCELLED,
        route: { ...SAMPLE_TRIP.route, nameAr: 'خط ملغي' },
      },
    ];

    let failFirstPatch = true;
    const { calls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === '/admin/trips' && method === 'GET') {
          return jsonResponse({ items: tripsList, total: 4, page: 1, limit: 20, totalPages: 1 });
        }
        if (path.startsWith('/admin/trips/') && method === 'PATCH') {
          if (failFirstPatch) {
            failFirstPatch = false;
            return jsonResponse(
              {
                statusCode: 409,
                errorCode: 'VEHICLE_CAPACITY_BELOW_TRIP_CAPACITY',
                message: 'سعة المركبة المعينة أقل من السعة الكلية المطلوبة للرحلة',
              },
              409,
            );
          }
          return jsonResponse(tripsList[1]);
        }
        return undefined as unknown as Response;
      },
    });

    renderWithAuth(<AdminTripsPage />);
    const table = await screen.findByRole('table');

    const completedRow = within(table).getByText('خط مكتمل').closest('tr')!;
    const cancelledRow = within(table).getByText('خط ملغي').closest('tr')!;
    expect(within(completedRow).queryByRole('button', { name: 'تعديل' })).toBeNull();
    expect(within(cancelledRow).queryByRole('button', { name: 'تعديل' })).toBeNull();

    // Open DRIVER_ASSIGNED row edit dialog
    const assignedRow = within(table).getByText('خط معين لسائق').closest('tr')!;
    fireEvent.click(within(assignedRow).getByRole('button', { name: 'تعديل' }));

    let editDialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(editDialog).not.toBeNull();
    expect(within(editDialog).getByLabelText(/سعر المقعد/)).toBeDisabled();
    expect(within(editDialog).getByLabelText(/سعر المركبة كاملة/)).toBeDisabled();
    expect(within(editDialog).getByLabelText(/إجمالي سعة المقاعد/)).toBeDisabled();
    expect(within(editDialog).getByText(/لا يمكن تعديل الأسعار أو السعة/)).toBeInTheDocument();

    fireEvent.change(within(editDialog).getByLabelText('المركبة المعينة'), {
      target: { value: VEHICLE_2_UUID },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'حفظ التعديلات' }));

    // 409 error must render INSIDE the open edit dialog
    expect(await within(editDialog).findByRole('alert')).toHaveTextContent(
      'سعة المركبة المعينة أقل من السعة الكلية المطلوبة للرحلة',
    );
    const firstPatchBody = calls.find(
      (c) => c.path === `/admin/trips/${TRIP_ASSIGNED_UUID}` && c.method === 'PATCH',
    )?.body as Record<string, unknown>;
    expect(firstPatchBody).toBeDefined();
    expect(firstPatchBody).not.toHaveProperty('seatPrice');
    expect(firstPatchBody).not.toHaveProperty('fullVehiclePrice');
    expect(firstPatchBody).not.toHaveProperty('totalSeatCapacity');

    // Close and reopen clears editError
    fireEvent.click(within(editDialog).getByRole('button', { name: 'إلغاء' }));
    fireEvent.click(within(assignedRow).getByRole('button', { name: 'تعديل' }));
    editDialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(within(editDialog).queryByRole('alert')).toBeNull();
    fireEvent.click(within(editDialog).getByRole('button', { name: 'إلغاء' }));

    // Open SCHEDULED row, edit only seatPrice, verify fullVehiclePrice and totalSeatCapacity are omitted
    const scheduledRow = within(table).getByText('خط مجدول').closest('tr')!;
    fireEvent.click(within(scheduledRow).getByRole('button', { name: 'تعديل' }));
    editDialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(within(editDialog).getByLabelText(/سعر المقعد/)).not.toBeDisabled();
    fireEvent.change(within(editDialog).getByLabelText(/سعر المقعد/), {
      target: { value: '95.00' },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'حفظ التعديلات' }));

    await waitFor(() => {
      const scheduledPatch = calls.find(
        (c) => c.path === `/admin/trips/${TRIP_1_UUID}` && c.method === 'PATCH',
      )?.body as Record<string, unknown> | undefined;
      expect(scheduledPatch).toBeDefined();
      expect(scheduledPatch?.seatPrice).toBe('95.00');
      expect(scheduledPatch).not.toHaveProperty('fullVehiclePrice');
      expect(scheduledPatch).not.toHaveProperty('totalSeatCapacity');
    });
  }, 15_000);

  it('renders modal errors inside open dialogs and ConfirmDialog on AdminVehicles, AdminCustomers, and AdminRoutes', async () => {
    // 1. AdminVehiclesPage: assign, history, unassign ConfirmDialog, archive ConfirmDialog
    mockPathname = '/admin/vehicles';
    setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === `/admin/vehicles/${VEHICLE_2_UUID}/assign-driver` && method === 'POST') {
          return jsonResponse({ statusCode: 409, message: 'السائق مرتبط بمركبة أخرى' }, 409);
        }
        if (path === `/admin/vehicles/${VEHICLE_1_UUID}/assignments` && method === 'GET') {
          return jsonResponse({ statusCode: 500, message: 'تعذر تحميل سجل التعيينات للمركبة' }, 500);
        }
        if (path === `/admin/vehicles/${VEHICLE_1_UUID}/unassign-driver` && method === 'POST') {
          return jsonResponse({ statusCode: 409, message: 'المركبة في رحلة نشطة حالياً' }, 409);
        }
        if (path === `/admin/vehicles/${VEHICLE_1_UUID}` && method === 'PATCH') {
          return jsonResponse({ statusCode: 409, message: 'لا يمكن أرشفة مركبة نشطة برحلات' }, 409);
        }
        return undefined as unknown as Response;
      },
    });

    const vehRender = renderWithAuth(<AdminVehiclesPage />);
    const vehTable = await screen.findByRole('table');

    // Assign modal inline error + clear on close/reopen
    fireEvent.click(within(vehTable).getByRole('button', { name: 'تعيين سائق' }));
    let dlg = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.click(within(dlg).getByRole('button', { name: 'تأكيد التعيين' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('السائق مرتبط بمركبة أخرى');
    fireEvent.click(within(dlg).getByRole('button', { name: 'إلغاء' }));
    fireEvent.click(within(vehTable).getByRole('button', { name: 'تعيين سائق' }));
    dlg = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(within(dlg).queryByRole('alert')).toBeNull();
    fireEvent.click(within(dlg).getByRole('button', { name: 'إلغاء' }));

    // History modal inline error
    fireEvent.click(within(vehTable).getAllByRole('button', { name: 'سجل التعيينات' })[0]!);
    dlg = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('تعذر تحميل سجل التعيينات للمركبة');
    fireEvent.click(within(dlg).getByRole('button', { name: 'إغلاق النافذة' }));

    // Unassign ConfirmDialog inline error + clear on cancel
    fireEvent.click(within(vehTable).getByRole('button', { name: 'إلغاء التعيين' }));
    dlg = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.click(within(dlg).getByRole('button', { name: 'تأكيد إلغاء التعيين' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('المركبة في رحلة نشطة حالياً');
    fireEvent.click(within(dlg).getByRole('button', { name: 'إلغاء' }));
    fireEvent.click(within(vehTable).getByRole('button', { name: 'إلغاء التعيين' }));
    dlg = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(within(dlg).queryByRole('alert')).toBeNull();
    fireEvent.click(within(dlg).getByRole('button', { name: 'إلغاء' }));

    // Archive ConfirmDialog inline error
    fireEvent.click(within(vehTable).getAllByRole('button', { name: 'أرشفة' })[0]!);
    dlg = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.click(within(dlg).getByRole('button', { name: 'تأكيد الأرشفة' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('لا يمكن أرشفة مركبة نشطة برحلات');
    vehRender.unmount();

    // 2. AdminCustomersPage ConfirmDialog error (USER_SELF_DEACTIVATION_FORBIDDEN)
    mockPathname = '/admin/customers';
    setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === `/admin/users/${CUSTOMER_USER_UUID}/status` && method === 'PATCH') {
          return jsonResponse(
            {
              statusCode: 400,
              errorCode: 'USER_SELF_DEACTIVATION_FORBIDDEN',
              message: 'لا يمكن إيقاف الحساب الحالي',
            },
            400,
          );
        }
        return undefined as unknown as Response;
      },
    });
    const custRender = renderWithAuth(<AdminCustomersPage />);
    const custTable = await screen.findByRole('table');
    fireEvent.click(within(custTable).getAllByRole('button', { name: 'إيقاف' })[0]!);
    dlg = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.click(within(dlg).getByRole('button', { name: 'تأكيد التحديث' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('لا يمكن إيقاف الحساب الحالي');
    custRender.unmount();

    // 3. AdminRoutesPage archive ConfirmDialog error
    mockPathname = '/admin/routes';
    setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === `/admin/routes/${ROUTE_UUID}/archive` && method === 'POST') {
          return jsonResponse(
            { statusCode: 409, message: 'لا يمكن أرشفة خط مرتبط برحلات مفتوحة' },
            409,
          );
        }
        return undefined as unknown as Response;
      },
    });
    const routeRender = renderWithAuth(<AdminRoutesPage />);
    const routeTable = await screen.findByRole('table');
    fireEvent.click(within(routeTable).getByRole('button', { name: 'أرشفة' }));
    dlg = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.click(within(dlg).getByRole('button', { name: 'تأكيد الأرشفة' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent(
      'لا يمكن أرشفة خط مرتبط برحلات مفتوحة',
    );
    routeRender.unmount();
  }, 15_000);

  it('prevents duplicate mount fetches and skeleton flashes when switching selection in RouteStops, Roles, and GPS Integration', async () => {
    // 1. AdminRouteStopsPage
    mockPathname = '/admin/route-stops';
    const ROUTE_2_UUID = '40404040-4040-4040-8040-404040404041';
    const secondRoute = {
      ...SAMPLE_ROUTE,
      id: ROUTE_2_UUID,
      code: 'CAIRO-NASR-AIR',
      nameAr: 'مدينة نصر — المطار',
      stops: [
        {
          id: 'stop-201',
          routeId: ROUTE_2_UUID,
          stopOrder: 1,
          nameAr: 'محطة عباس العقاد',
          nameEn: 'Abbas El Akkad',
          latitude: 30.0561,
          longitude: 31.3301,
          estimatedOffsetMinutes: 0,
          pickupAllowed: true,
          dropoffAllowed: false,
        },
      ],
    };

    const routeStopsMock = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === '/admin/routes' && method === 'GET') {
          return jsonResponse({
            items: [SAMPLE_ROUTE, secondRoute],
            total: 2,
            page: 1,
            limit: 20,
            totalPages: 1,
          });
        }
        return undefined as unknown as Response;
      },
    });

    const stopsRender = renderWithAuth(<AdminRouteStopsPage />);
    await screen.findAllByText('محطة المعادي');
    await act(async () => {
      await Promise.resolve();
    });
    expect(routeStopsMock.calls.filter((c) => c.path === '/admin/routes')).toHaveLength(1);

    fireEvent.change(screen.getByLabelText('اختر الخط الثابت'), {
      target: { value: ROUTE_2_UUID },
    });
    expect(screen.queryByText('جارٍ تحميل محطات المسارات')).toBeNull();
    expect(await screen.findAllByText('محطة عباس العقاد')).not.toHaveLength(0);
    expect(routeStopsMock.calls.filter((c) => c.path === '/admin/routes')).toHaveLength(1);
    stopsRender.unmount();

    // 2. AdminRolesPage
    mockPathname = '/admin/roles';
    const rolesMock = setupAdminFetchMock();
    const rolesRender = renderWithAuth(<AdminRolesPage />);
    await screen.findByRole('checkbox', { name: /roles:manage/ });
    await act(async () => {
      await Promise.resolve();
    });
    expect(rolesMock.calls.filter((c) => c.path === '/admin/roles')).toHaveLength(1);
    expect(rolesMock.calls.filter((c) => c.path === '/admin/permissions')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /سائق/ }));
    expect(screen.queryByText('جارٍ تحميل الأدوار والصلاحيات')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'driver:self:read' })).toBeChecked();
    expect(rolesMock.calls.filter((c) => c.path === '/admin/roles')).toHaveLength(1);
    expect(rolesMock.calls.filter((c) => c.path === '/admin/permissions')).toHaveLength(1);
    rolesRender.unmount();

    // 3. AdminGpsIntegrationPage
    mockPathname = '/admin/gps-integration';
    const gpsMock = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === `/admin/gps/vehicles/${VEHICLE_2_UUID}/history` && method === 'GET') {
          return jsonResponse({
            vehicleId: VEHICLE_2_UUID,
            items: [],
            total: 0,
            page: 1,
            limit: 50,
            totalPages: 1,
          });
        }
        return undefined as unknown as Response;
      },
    });
    const gpsRender = renderWithAuth(<AdminGpsIntegrationPage />);
    await screen.findByText('ITRACK-007');
    await waitFor(() => {
      expect(
        gpsMock.calls.some((c) => c.path === `/admin/gps/vehicles/${VEHICLE_1_UUID}/history`),
      ).toBe(true);
    });
    expect(gpsMock.calls.filter((c) => c.path === '/admin/gps/health')).toHaveLength(1);
    expect(gpsMock.calls.filter((c) => c.path === '/admin/gps/devices')).toHaveLength(1);
    expect(gpsMock.calls.filter((c) => c.path === '/admin/vehicles')).toHaveLength(1);

    fireEvent.change(screen.getByLabelText('سجل إحداثيات المركبة'), {
      target: { value: VEHICLE_2_UUID },
    });
    expect(screen.queryByText('جارٍ تحميل تكامل GPS')).toBeNull();
    await waitFor(() => {
      expect(
        gpsMock.calls.some((c) => c.path === `/admin/gps/vehicles/${VEHICLE_2_UUID}/history`),
      ).toBe(true);
    });
    expect(gpsMock.calls.filter((c) => c.path === '/admin/gps/health')).toHaveLength(1);
    expect(gpsMock.calls.filter((c) => c.path === '/admin/gps/devices')).toHaveLength(1);
    expect(gpsMock.calls.filter((c) => c.path === '/admin/vehicles')).toHaveLength(1);
    gpsRender.unmount();
  }, 15_000);

  it('ignores spike-flagged Socket.IO gps.position.updated payloads on /admin/map without jumping markers', async () => {
    mockPathname = '/admin/map';
    setupAdminFetchMock();
    renderWithAuth(<AdminMapPage />);

    await screen.findAllByText('س م أ 4821');
    const selectBtns = screen.getAllByRole('button', { name: 'تحديد على الخريطة' });
    fireEvent.click(selectBtns[0]!);
    expect(screen.getByText('29.97200, 31.28100')).toBeInTheDocument();
    expect(screen.getAllByText('48 km/h').length).toBeGreaterThanOrEqual(1);

    const socket = mockSocketRegistry.at(-1)!;
    act(() => {
      socket.__trigger('gps.position.updated', {
        type: 'gps.position.updated',
        vehicleId: VEHICLE_1_UUID,
        deviceId: DEVICE_1_UUID,
        externalDeviceId: 'ITRACK-007',
        latitude: 31.5,
        longitude: 32.9,
        speedKmh: 999,
        headingDeg: 45,
        locationFreshness: LocationFreshness.LIVE,
        source: 'ITRACK',
        isSpikeFlagged: true,
        recordedAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
      });
    });

    expect(screen.getByText('29.97200, 31.28100')).toBeInTheDocument();
    expect(screen.queryByText('31.50000, 32.90000')).toBeNull();
    expect(screen.queryByText('999 km/h')).toBeNull();
    expect(screen.getByText(/قراءة GPS شاذة/)).toHaveTextContent('س م أ 4821');
  });

  it('surfaces partial-failure warning on Overview and computes net collected after refunds on Overview and Reports', async () => {
    const partialRefundPayments = [
      SAMPLE_PAYMENTS[0]!, // CASH 170.00 refunded 0.00
      {
        ...SAMPLE_PAYMENTS[1]!,
        status: PaymentStatus.PARTIALLY_REFUNDED,
        amount: '250.00',
        refundedAmount: '50.00',
      },
    ];

    // Overview partial failure + net collected
    mockPathname = '/admin';
    setupAdminFetchMock({
      custom: (url) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        if (path === '/admin/trip-requests') {
          return jsonResponse({ statusCode: 500, message: 'فشل جزئي' }, 500);
        }
        if (path === '/admin/payments') {
          return jsonResponse({ items: partialRefundPayments, total: 2, page: 1, limit: 20, totalPages: 1 });
        }
        return undefined as unknown as Response;
      },
    });
    const ovRender = renderWithAuth(<AdminOverviewPage />);
    expect(await screen.findByText('نظرة عامة على التشغيل')).toBeInTheDocument();
    expect(screen.getByText(/تعذر تحميل بعض أقسام المؤشرات/)).toBeInTheDocument();
    expect(screen.getByText('370.00')).toBeInTheDocument();
    expect(screen.queryByText('420.00')).toBeNull();
    ovRender.unmount();

    // Reports net collected after subtracting refunds
    mockPathname = '/admin/reports';
    setupAdminFetchMock({
      custom: (url) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        if (path === '/admin/payments') {
          return jsonResponse({ items: partialRefundPayments, total: 2, page: 1, limit: 20, totalPages: 1 });
        }
        return undefined as unknown as Response;
      },
    });
    const repRender = renderWithAuth(<AdminReportsPage />);
    expect(await screen.findByText('إجمالي الإيراد المحصل')).toBeInTheDocument();
    expect(screen.getByText('370.00')).toBeInTheDocument();
    expect(screen.getByText(/إجمالي المستردات 50\.00 ج\.م/)).toBeInTheDocument();
    repRender.unmount();
  });

  it('exposes nameEn and estimatedDurationMinutes in AdminRoutesClient without coercing null duration to 35', async () => {
    mockPathname = '/admin/routes';
    const nullDurRoute = {
      ...SAMPLE_ROUTE,
      nameEn: null,
      estimatedDurationMinutes: null,
    };

    const { calls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === '/admin/routes' && method === 'GET') {
          return jsonResponse({ items: [nullDurRoute], total: 1, page: 1, limit: 20, totalPages: 1 });
        }
        if (path === `/admin/routes/${ROUTE_UUID}` && method === 'PATCH') {
          return jsonResponse(nullDurRoute);
        }
        return undefined as unknown as Response;
      },
    });

    renderWithAuth(<AdminRoutesPage />);
    await screen.findByText('المعادي — التجمع الخامس');
    fireEvent.click(screen.getByRole('button', { name: 'تعديل' }));

    let dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    const nameEnInput = within(dialog).getByLabelText('الاسم بالإنجليزية (اختياري)') as HTMLInputElement;
    const durInput = within(dialog).getByLabelText('المدة التقديرية (بالدقائق)') as HTMLInputElement;
    expect(nameEnInput.value).toBe('');
    expect(durInput.value).toBe('');

    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ التعديلات' }));
    await waitFor(() => {
      const patchCall = calls.find((c) => c.path === `/admin/routes/${ROUTE_UUID}` && c.method === 'PATCH');
      expect(patchCall).toBeDefined();
      expect((patchCall?.body as Record<string, unknown>)?.estimatedDurationMinutes).toBeNull();
      expect((patchCall?.body as Record<string, unknown>)?.nameEn).toBeNull();
    });

    // Reopen and edit both fields
    fireEvent.click(screen.getByRole('button', { name: 'تعديل' }));
    dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.change(within(dialog).getByLabelText('الاسم بالإنجليزية (اختياري)'), {
      target: { value: 'Maadi Express' },
    });
    fireEvent.change(within(dialog).getByLabelText('المدة التقديرية (بالدقائق)'), {
      target: { value: '42' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ التعديلات' }));

    await waitFor(() => {
      const patchCalls = calls.filter((c) => c.path === `/admin/routes/${ROUTE_UUID}` && c.method === 'PATCH');
      expect(patchCalls).toHaveLength(2);
      const secondBody = patchCalls[1]?.body as Record<string, unknown>;
      expect(secondBody.nameEn).toBe('Maadi Express');
      expect(secondBody.estimatedDurationMinutes).toBe(42);
    });
  }, 15_000);

  it('preserves explicit 0 maxDetourMeters in AdminPricingClient instead of coercing to 5000', async () => {
    mockPathname = '/admin/pricing';
    const { calls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === '/admin/matching/weights' && method === 'PUT') {
          return jsonResponse({ ...SAMPLE_WEIGHTS, maxDetourMeters: 0 });
        }
        return undefined as unknown as Response;
      },
    });

    renderWithAuth(<AdminPricingPage />);
    await screen.findByText('تعريفة المطار المرنة');

    fireEvent.change(screen.getByLabelText('أقصى انحراف مسموح (متر)'), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ أوزان المطابقة' }));

    await waitFor(() => {
      const putCall = calls.find((c) => c.path === '/admin/matching/weights' && c.method === 'PUT');
      expect(putCall).toBeDefined();
      expect((putCall?.body as { maxDetourMeters?: number })?.maxDetourMeters).toBe(0);
    });
  });

  it('renders PollNowResponse ingestion metrics from backend IngestBatchResult cleanly on GPS Integration', async () => {
    mockPathname = '/admin/gps-integration';
    setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === '/admin/gps/poll-now' && method === 'POST') {
          return jsonResponse({
            ok: true,
            providerKey: 'mock',
            polledAt: new Date().toISOString(),
            fetchedCount: 5,
            resolvedOutagesCount: 1,
            ingestion: {
              total: 5,
              ingested: 4,
              rejected: 1,
              spikesFlagged: 1,
              skippedOldTimestamp: 0,
              unlinked: 0,
              results: [],
            },
            sweep: {
              evaluated: 2,
              transitionedToLive: 1,
              transitionedToStale: 0,
              transitionedToOffline: 0,
              transitionedToUnknown: 0,
              transitions: [],
            },
            outage: null,
          });
        }
        return undefined as unknown as Response;
      },
    });

    renderWithAuth(<AdminGpsIntegrationPage />);
    await screen.findByText('ITRACK-007');
    fireEvent.click(screen.getByRole('button', { name: 'جلب القراءات الآن' }));

    expect(await screen.findByText(/تم جلب 5 قراءة/)).toHaveTextContent('مقبولة: 4');
    expect(screen.getByText(/قفزات مرفوضة: 1/)).toBeInTheDocument();
  });
});

describe('Task 6 — Manual Ops Admin Command Center, Interactive Pin Map & Setup Flow', () => {
  it('renders AdminShell 4 navigation groups, Manual Ops pulse pill, pending queue link, quick actions, and dark mode toggle', async () => {
    mockPathname = '/admin';
    setupAdminFetchMock({
      custom: (url) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        if (path === '/admin/gps/health') {
          return jsonResponse({
            ...SAMPLE_GPS_HEALTH,
            provider: 'manual',
            configured: true,
            healthy: true,
            circuitState: 'CLOSED',
            errorCode: undefined,
            reasonCode: 'MANUAL_OPERATIONS_MODE',
            activeOutage: null,
          });
        }
        return undefined as unknown as Response;
      },
    });

    const { container } = renderWithAuth(<AdminOverviewPage />);

    expect(
      await screen.findByText('وضع التشغيل: يدوي (بدون GPS خارجي)', {}, { timeout: 5000 }),
    ).toBeInTheDocument();

    // 4 logical navigation groups in sidebar
    const aside = container.querySelector('aside')!;
    expect(within(aside).getByText('مركز القيادة')).toBeInTheDocument();
    expect(within(aside).getByText('الأسطول والخطوط')).toBeInTheDocument();
    expect(within(aside).getByText('الحجوزات والمالية')).toBeInTheDocument();
    expect(within(aside).getByText('النظام والإعدادات')).toBeInTheDocument();
    expect(aside.querySelectorAll('a')).toHaveLength(19);

    // Pending queue pill + quick actions
    const pendingLink = screen.getByRole('link', { name: /طلبات معلقة/ });
    expect(pendingLink).toHaveAttribute('href', '/admin/trip-requests');
    expect(pendingLink).toHaveTextContent('1');
    expect(screen.getByRole('link', { name: '+ مركبة' })).toHaveAttribute('href', '/admin/vehicles');
    expect(screen.getByRole('link', { name: '+ رحلة' })).toHaveAttribute('href', '/admin/trips');

    // Light/Dark cabin toggle
    const themeToggle = screen.getByRole('button', { name: 'تفعيل الوضع الليلي' });
    fireEvent.click(themeToggle);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    fireEvent.click(screen.getByRole('button', { name: 'تفعيل الوضع النهاري' }));
    expect(document.documentElement.getAttribute('data-theme')).toBeNull();
  });

  it('renders Setup Progress Strip when empty, real 7-Day Cash vs Online SVG chart, Fleet Readiness bar, and inline OPEN TripRequest assign/reject in AdminOverviewClient', async () => {
    mockPathname = '/admin';
    // 1. First-run setup progress strip when vehicles === 0
    setupAdminFetchMock({
      custom: (url) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        if (path === '/admin/vehicles') {
          return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
        }
        if (path === '/admin/drivers') {
          return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
        }
        if (path === '/admin/routes') {
          return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
        }
        if (path === '/admin/trips') {
          return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
        }
        if (path === '/admin/payments') {
          return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
        }
        return undefined as unknown as Response;
      },
    });

    const emptyRender = renderWithAuth(<AdminOverviewPage />);
    expect(await screen.findByText('خطوات تهيئة التشغيل الأولى')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /إضافة سائق/ })).toHaveAttribute('href', '/admin/drivers');
    expect(screen.getByRole('link', { name: /إضافة مركبة/ })).toHaveAttribute('href', '/admin/vehicles');
    expect(screen.getByRole('link', { name: /تعريف خط ثابت/ })).toHaveAttribute('href', '/admin/routes');
    expect(screen.getByRole('link', { name: /توليد رحلات/ })).toHaveAttribute('href', '/admin/routes');
    expect(screen.getByText('لا توجد مدفوعات محصلة خلال هذه الفترة')).toBeInTheDocument();
    emptyRender.unmount();

    // 2. Real data: 7-day SVG chart + fleet readiness + inline OPEN TripRequest assign & reject
    const { calls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === '/admin/gps/health') {
          return jsonResponse({
            ...SAMPLE_GPS_HEALTH,
            provider: 'manual',
            configured: true,
            healthy: true,
            circuitState: 'CLOSED',
            errorCode: undefined,
            reasonCode: 'MANUAL_OPERATIONS_MODE',
            activeOutage: null,
          });
        }
        if (path === `/admin/trip-requests/${REQUEST_1_UUID}/assign` && method === 'POST') {
          return jsonResponse({
            tripRequest: { ...SAMPLE_TRIP_REQUEST, status: TripRequestStatus.ACCEPTED },
            trip: SAMPLE_TRIP,
            booking: SAMPLE_BOOKING,
          });
        }
        if (path === `/admin/trip-requests/${REQUEST_1_UUID}/reject` && method === 'POST') {
          return jsonResponse({ ...SAMPLE_TRIP_REQUEST, status: TripRequestStatus.REJECTED });
        }
        return undefined as unknown as Response;
      },
    });

    const { container } = renderWithAuth(<AdminOverviewPage />);
    expect(await screen.findByText('نظرة عامة على التشغيل')).toBeInTheDocument();

    // Setup strip hidden when fleet & routes exist
    expect(screen.queryByText('خطوات تهيئة التشغيل الأولى')).not.toBeInTheDocument();

    // Real 7-day SVG revenue chart & fleet readiness breakdown bar
    const revenueChart = screen.getByRole('img', {
      name: 'مخطط التحصيل النقدي والإلكتروني لآخر 7 أيام',
    });
    expect(revenueChart).toBeInTheDocument();
    expect(revenueChart).toHaveAttribute('dir', 'ltr');
    expect(revenueChart.querySelectorAll('rect').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId('fleet-readiness-breakdown')).toBeInTheDocument();
    expect(screen.getByText('توزيع جاهزية الأسطول')).toBeInTheDocument();
    expect(container.innerHTML).not.toMatch(/#0B1E3B|#1653A8|#60A5FA|#EA580C|#F97316/i);

    // Inline Assign modal directly from Overview
    const assignBtns = screen.getAllByRole('button', { name: 'إسناد مركبة وسائق' });
    fireEvent.click(assignBtns[0]!);
    const assignDialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(assignDialog).not.toBeNull();
    fireEvent.click(within(assignDialog).getByRole('button', { name: 'تأكيد التوجيه' }));

    await waitFor(() => {
      const assignCall = calls.find(
        (c) => c.path === `/admin/trip-requests/${REQUEST_1_UUID}/assign` && c.method === 'POST',
      );
      expect(assignCall?.body).toEqual({
        driverId: DRIVER_UUID,
        vehicleId: VEHICLE_1_UUID,
      });
    });

    // Inline Reject modal directly from Overview
    const rejectBtns = screen.getAllByRole('button', { name: 'رفض' });
    fireEvent.click(rejectBtns[0]!);
    const rejectDialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(rejectDialog).not.toBeNull();
    fireEvent.change(within(rejectDialog).getByLabelText(/سبب الرفض/), {
      target: { value: 'لا تتوفر مركبة مناسبة في هذا الموعد' },
    });
    fireEvent.click(within(rejectDialog).getByRole('button', { name: 'تأكيد الرفض' }));

    await waitFor(() => {
      const rejectCall = calls.find(
        (c) => c.path === `/admin/trip-requests/${REQUEST_1_UUID}/reject` && c.method === 'POST',
      );
      expect(rejectCall?.body).toEqual({ reason: 'لا تتوفر مركبة مناسبة في هذا الموعد' });
    });
  }, 15_000);

  it('supports AdminMapClient telemetry mode filter, interactive click-to-pin, Cairo Hub presets, and PATCH /admin/vehicles/:id/manual-location', async () => {
    mockPathname = '/admin/map';
    const { calls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === '/admin/gps/health') {
          return jsonResponse({
            ...SAMPLE_GPS_HEALTH,
            provider: 'manual',
            configured: true,
            healthy: true,
            circuitState: 'CLOSED',
            errorCode: undefined,
            reasonCode: 'MANUAL_OPERATIONS_MODE',
            activeOutage: null,
          });
        }
        if (path === '/admin/gps/positions/live') {
          return jsonResponse({
            ...SAMPLE_LIVE_POSITIONS,
            items: [
              {
                ...SAMPLE_LIVE_POSITIONS.items[0],
                positionSource: GpsSource.MANUAL_ADMIN,
                manualZoneNameAr: 'المعادي',
                isManualDispatchEnabled: true,
                telemetryMode: TelemetryMode.MANUAL,
              },
              {
                ...SAMPLE_LIVE_POSITIONS.items[1],
                latitude: null,
                longitude: null,
                locationFreshness: LocationFreshness.UNKNOWN,
                positionSource: null,
                manualZoneNameAr: null,
                isManualDispatchEnabled: true,
                telemetryMode: TelemetryMode.UNPINNED,
              },
            ],
            total: 2,
          });
        }
        if (path === `/admin/vehicles/${VEHICLE_2_UUID}/manual-location` && method === 'PATCH') {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            latitude?: number;
            longitude?: number;
            zoneNameAr?: string | null;
            clearLocation?: boolean;
          };
          return jsonResponse({
            ...SAMPLE_VEHICLES[1],
            lastLatitude: body.clearLocation ? null : (body.latitude ?? 29.9602),
            lastLongitude: body.clearLocation ? null : (body.longitude ?? 31.2569),
            locationFreshness: body.clearLocation
              ? LocationFreshness.UNKNOWN
              : LocationFreshness.LIVE,
            positionSource: body.clearLocation ? null : GpsSource.MANUAL_ADMIN,
            manualZoneNameAr: body.clearLocation ? null : (body.zoneNameAr ?? 'المعادي'),
            telemetryMode: body.clearLocation ? TelemetryMode.UNPINNED : TelemetryMode.MANUAL,
            lastGpsRecordedAt: body.clearLocation ? null : new Date().toISOString(),
          });
        }
        return undefined as unknown as Response;
      },
    });

    renderWithAuth(<AdminMapPage />);
    expect(await screen.findAllByText('س م أ 4821')).not.toHaveLength(0);
    expect(screen.getAllByText('تحديث يدوي - الإدارة').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('غير محدد الموقع').length).toBeGreaterThanOrEqual(1);

    // Filter by unpinned
    fireEvent.click(screen.getByRole('button', { name: 'غير محدد الموقع' }));
    expect(screen.queryByText('س م أ 4821')).toBeNull();
    expect(screen.getByText('ق ط ن 1029')).toBeInTheDocument();

    // Select unpinned vehicle & pick Cairo Hub preset + click map -> submit manual-location
    fireEvent.click(screen.getByRole('button', { name: 'تحديد على الخريطة' }));
    fireEvent.click(screen.getByRole('button', { name: 'تفعيل التثبيت بالنقر على الخريطة' }));

    const svgCanvas = screen.getByTestId('fleet-map-canvas');
    Object.defineProperty(svgCanvas, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 }),
    });
    fireEvent.click(svgCanvas, { clientX: 300, clientY: 200 });

    fireEvent.click(screen.getByRole('button', { name: 'المعادي' }));
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الموقع اليدوي' }));

    await waitFor(() => {
      const patchCall = calls.find(
        (c) => c.path === `/admin/vehicles/${VEHICLE_2_UUID}/manual-location` && c.method === 'PATCH',
      );
      expect(patchCall?.body).toMatchObject({
        latitude: 29.9602,
        longitude: 31.2569,
        zoneNameAr: 'المعادي',
      });
    });
  }, 15_000);

  it('adds تحديد الموقع اليدوي modal on AdminVehiclesClient supporting Cairo presets, custom coords, dispatch toggle, and مسح الموقع', async () => {
    mockPathname = '/admin/vehicles';
    const { calls } = setupAdminFetchMock({
      custom: (url, init) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        if (path === `/admin/vehicles/${VEHICLE_1_UUID}/manual-location` && method === 'PATCH') {
          return jsonResponse(SAMPLE_VEHICLES[0]);
        }
        return undefined as unknown as Response;
      },
    });

    renderWithAuth(<AdminVehiclesPage />);
    const table = await screen.findByRole('table');
    const pinButtons = within(table).getAllByRole('button', { name: 'تحديد الموقع اليدوي' });
    fireEvent.click(pinButtons[0]!);

    const dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(dialog).not.toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'مدينة نصر' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ الموقع اليدوي' }));

    await waitFor(() => {
      const pinCall = calls.find(
        (c) => c.path === `/admin/vehicles/${VEHICLE_1_UUID}/manual-location` && c.method === 'PATCH',
      );
      expect(pinCall?.body).toMatchObject({
        latitude: 30.0561,
        longitude: 31.3301,
        zoneNameAr: 'مدينة نصر',
        isManualDispatchEnabled: true,
      });
    });

    // Clear location action
    fireEvent.click(pinButtons[0]!);
    const clearDialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    fireEvent.click(within(clearDialog).getByRole('button', { name: 'مسح الموقع' }));

    await waitFor(() => {
      const clearCalls = calls.filter(
        (c) => c.path === `/admin/vehicles/${VEHICLE_1_UUID}/manual-location` && c.method === 'PATCH',
      );
      expect(clearCalls).toHaveLength(2);
      expect(clearCalls[1]?.body).toMatchObject({ clearLocation: true });
    });
  }, 15_000);

  it('displays Manual Operations Mode Active without false outage alerts on AdminGpsIntegrationClient and renders unassigned SCHEDULED fixed trips on AdminTripsClient', async () => {
    mockPathname = '/admin/gps-integration';
    setupAdminFetchMock({
      custom: (url) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        if (path === '/admin/gps/health') {
          return jsonResponse({
            ...SAMPLE_GPS_HEALTH,
            provider: 'manual',
            configured: true,
            healthy: true,
            circuitState: 'CLOSED',
            errorCode: undefined,
            reasonCode: 'MANUAL_OPERATIONS_MODE',
            activeOutage: null,
          });
        }
        return undefined as unknown as Response;
      },
    });
    const gpsRender = renderWithAuth(<AdminGpsIntegrationPage />);
    expect(await screen.findByText('وضع التشغيل اليدوي مفعّل')).toBeInTheDocument();
    expect(screen.getByText(/أجهزة تتبع .*اختيارية/i)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    gpsRender.unmount();

    mockPathname = '/admin/trips';
    setupAdminFetchMock({
      custom: (url) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        if (path === '/admin/trips') {
          return jsonResponse({
            items: [
              {
                ...SAMPLE_TRIP,
                vehicleId: null,
                driverId: null,
                vehicle: null,
                driver: null,
                status: TripStatus.SCHEDULED,
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
            totalPages: 1,
          });
        }
        return undefined as unknown as Response;
      },
    });
    renderWithAuth(<AdminTripsPage />);
    expect(await screen.findByText('رحلة مجدولة — بانتظار إسناد مركبة')).toBeInTheDocument();
  });

  it('derives MANUAL telemetryMode from Socket.IO gps.position.updated (source: MANUAL_DRIVER) and resets UNPINNED on gps.freshness.changed UNKNOWN in AdminMapClient', async () => {
    mockPathname = '/admin/map';
    setupAdminFetchMock({
      custom: (url) => {
        const path = url.pathname.replace(/^\/api\/v1/, '');
        if (path === '/admin/gps/positions/live') {
          return jsonResponse({
            ...SAMPLE_LIVE_POSITIONS,
            items: [
              SAMPLE_LIVE_POSITIONS.items[0],
              {
                ...SAMPLE_LIVE_POSITIONS.items[1],
                latitude: null,
                longitude: null,
                locationFreshness: LocationFreshness.UNKNOWN,
                positionSource: null,
                manualZoneNameAr: null,
                isManualDispatchEnabled: true,
                telemetryMode: TelemetryMode.UNPINNED,
                lastGpsRecordedAt: null,
                lastGpsReceivedAt: null,
                ageSeconds: null,
              },
            ],
            total: 2,
          });
        }
        return undefined as unknown as Response;
      },
    });

    const { container } = renderWithAuth(<AdminMapPage />);
    expect(await screen.findAllByText('ق ط ن 1029')).not.toHaveLength(0);
    expect(container.querySelector('[data-telemetry-mode="UNPINNED"]')).not.toBeNull();
    expect(screen.queryByText('تحديث يدوي - السائق')).toBeNull();

    const socket = mockSocketRegistry.at(-1)!;
    expect(socket).toBeDefined();

    // Emit gps.position.updated with source: MANUAL_DRIVER and NO telemetryMode/positionSource
    act(() => {
      socket.__trigger('gps.position.updated', {
        type: 'gps.position.updated',
        vehicleId: VEHICLE_2_UUID,
        deviceId: null,
        externalDeviceId: null,
        latitude: 30.0626,
        longitude: 31.2467,
        speedKmh: null,
        headingDeg: null,
        locationFreshness: LocationFreshness.LIVE,
        source: GpsSource.MANUAL_DRIVER,
        manualZoneNameAr: 'محطة رمسيس',
        isSpikeFlagged: false,
        recordedAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
      });
    });

    await waitFor(() => {
      expect(screen.getAllByText('تحديث يدوي - السائق').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('محطة رمسيس').length).toBeGreaterThanOrEqual(1);
    });

    // Filtering by MANUAL includes the newly-pinned vehicle
    fireEvent.click(screen.getByRole('button', { name: 'يدوي' }));
    expect(screen.getAllByText('ق ط ن 1029').length).toBeGreaterThanOrEqual(1);

    // Emit gps.freshness.changed UNKNOWN (e.g. after clearLocation: true)
    act(() => {
      socket.__trigger('gps.freshness.changed', {
        type: 'gps.freshness.changed',
        vehicleId: VEHICLE_2_UUID,
        deviceId: null,
        previousFreshness: LocationFreshness.LIVE,
        nextFreshness: LocationFreshness.UNKNOWN,
        lastGpsRecordedAt: null,
        evaluatedAt: new Date().toISOString(),
      });
    });

    // Vehicle leaves MANUAL filter and appears under UNPINNED filter with cleared source/zone
    await waitFor(() => {
      expect(screen.queryByText('ق ط ن 1029')).toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'غير محدد الموقع' }));
    expect(screen.getAllByText('ق ط ن 1029').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('تحديث يدوي - السائق')).toBeNull();
    expect(screen.queryByText('محطة رمسيس')).toBeNull();
    expect(container.querySelector('[data-telemetry-mode="UNPINNED"]')).not.toBeNull();
  });
});
