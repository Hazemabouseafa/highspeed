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
import DriverHomePage from '../src/app/driver/page';
import DriverPaymentsPage from '../src/app/driver/payments/page';
import DriverProfilePage from '../src/app/driver/profile/page';
import DriverRequestsPage from '../src/app/driver/requests/page';
import { clearAccessToken, setAccessToken } from '../src/lib/api-client';
import { AuthProvider } from '../src/lib/auth-context';

const pushMock = vi.fn();
const replaceMock = vi.fn();
let mockPathname = '/driver';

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

vi.mock('socket.io-client', () => {
  return {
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
  };
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const DRIVER_USER_UUID = '10101010-1010-4010-8010-101010101010';
const DRIVER_UUID = '20202020-2020-4020-8020-202020202020';
const VEHICLE_UUID = '30303030-3030-4030-8030-303030303030';
const ROUTE_UUID = '40404040-4040-4040-8040-404040404040';
const TRIP_ACTIVE_UUID = '50505050-5050-4050-8050-505050505051';
const TRIP_COMPLETED_UUID = '50505050-5050-4050-8050-505050505052';
const BOOKING_CASH_UUID = '60606060-6060-4060-8060-606060606061';
const BOOKING_ONLINE_UUID = '60606060-6060-4060-8060-606060606062';
const REQUEST_1_UUID = '70707070-7070-4070-8070-707070707071';
const REQUEST_2_UUID = '70707070-7070-4070-8070-707070707072';
const NOTIF_1_UUID = '80808080-8080-4080-8080-808080808081';
const NOTIF_2_UUID = '80808080-8080-4080-8080-808080808082';

const SAMPLE_BRANDING = {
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

const SAMPLE_DRIVER_USER = {
  id: DRIVER_USER_UUID,
  email: 'karim.driver@deltafleet.eg',
  phone: '+201022334455',
  fullName: 'كريم عبد الرحمن',
  primaryRole: UserRole.DRIVER,
  status: 'ACTIVE' as const,
  preferredLocale: 'ar',
  driverId: DRIVER_UUID,
  permissions: [
    'profile:read',
    'driver:self:read',
    'driver:self:vehicle:read',
    'trips:read',
    'trips:execute',
    'bookings:read_assigned',
    'trip_requests:read_open',
    'trip_requests:accept',
    'payments:collect_cash',
    'notifications:read_own',
  ],
};

const SAMPLE_CUSTOMER_USER = {
  id: 'cust-101',
  email: 'sara@example.com',
  phone: '+201012345678',
  fullName: 'سارة محمود',
  primaryRole: UserRole.CUSTOMER,
  status: 'ACTIVE' as const,
  preferredLocale: 'ar',
  driverId: null,
  permissions: ['profile:read', 'bookings:create', 'bookings:read_own'],
};

const SAMPLE_VEHICLE = {
  id: VEHICLE_UUID,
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
  lastGpsRecordedAt: new Date(Date.now() - 20_000).toISOString(),
  lastGpsReceivedAt: new Date(Date.now() - 18_000).toISOString(),
  locationFreshness: LocationFreshness.LIVE,
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
};

const SAMPLE_DRIVER_PROFILE = {
  id: DRIVER_UUID,
  userId: DRIVER_USER_UUID,
  licenseNumber: 'DL-EG-998811',
  licenseExpiryAt: '2028-06-30T00:00:00.000Z',
  nationalIdLast4: '4321',
  status: DriverStatus.ACTIVE,
  isAvailableForFlexible: true,
  notes: null,
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
  user: {
    id: DRIVER_USER_UUID,
    fullName: SAMPLE_DRIVER_USER.fullName,
    phone: SAMPLE_DRIVER_USER.phone,
    email: SAMPLE_DRIVER_USER.email,
    primaryRole: UserRole.DRIVER,
    status: 'ACTIVE' as const,
    preferredLocale: 'ar',
    archivedAt: null,
  },
  currentAssignment: {
    id: 'assign-1',
    vehicleId: VEHICLE_UUID,
    assignedAt: '2026-12-05T08:00:00.000Z',
    isCurrent: true,
    notes: null,
    vehicle: SAMPLE_VEHICLE,
  },
};

const SAMPLE_DRIVER_SELF_VEHICLE = {
  driverId: DRIVER_UUID,
  assigned: true,
  assignment: {
    id: 'assign-1',
    vehicleId: VEHICLE_UUID,
    assignedAt: '2026-12-05T08:00:00.000Z',
    isCurrent: true,
    notes: null,
  },
  vehicle: SAMPLE_VEHICLE,
};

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
  scheduleDays: [0, 1, 2, 3, 4, 5, 6],
  departureTimes: ['08:00', '14:00'],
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

function makeTrip(status: TripStatus, overrides: Record<string, unknown> = {}) {
  return {
    id: TRIP_ACTIVE_UUID,
    tripKind: TripKind.FIXED_ROUTE,
    status,
    routeId: ROUTE_UUID,
    vehicleId: VEHICLE_UUID,
    driverId: DRIVER_UUID,
    originNameAr: 'المعادي',
    originLat: 29.9602,
    originLng: 31.2569,
    destinationNameAr: 'التجمع الخامس',
    destinationLat: 30.0074,
    destinationLng: 31.4913,
    scheduledDepartureAt: '2026-12-10T08:00:00.000Z',
    scheduledArrivalAt: '2026-12-10T08:35:00.000Z',
    actualDepartureAt: status === TripStatus.IN_PROGRESS ? '2026-12-10T08:02:00.000Z' : null,
    actualArrivalAt: status === TripStatus.COMPLETED ? '2026-12-10T08:36:00.000Z' : null,
    totalSeatCapacity: 14,
    bookedSeatsCount: 3,
    availableSeats: 11,
    seatPrice: '85.00',
    fullVehiclePrice: '720.00',
    allowSeatBooking: true,
    allowFullVehicleBooking: true,
    cancellationReason: null,
    route: {
      id: ROUTE_UUID,
      code: 'CAIRO-MAADI-NC5',
      nameAr: 'المعادي — التجمع الخامس',
      nameEn: 'Maadi - 5th Settlement',
      estimatedDurationMinutes: 35,
    },
    vehicle: SAMPLE_VEHICLE,
    ...overrides,
  };
}

const SAMPLE_MANIFEST_ITEMS = [
  {
    bookingId: BOOKING_CASH_UUID,
    bookingCode: 'SF-CASH-101',
    bookingType: BookingType.SEAT,
    status: BookingStatus.CONFIRMED,
    paymentMethod: PaymentMethod.CASH,
    paymentStatus: PaymentStatus.UNPAID,
    seatCount: 2,
    seatNumbers: [1, 2],
    totalAmount: '170.00',
    currency: 'EGP',
    notes: 'بوابة المعادي الرئيسية',
    pickupAddress: 'محطة المعادي',
    dropoffAddress: 'محطة التسعين التجمع الخامس',
    pickupStop: {
      id: 'stop-1',
      stopOrder: 1,
      nameAr: 'محطة المعادي',
      nameEn: 'Maadi Station',
      latitude: 29.9602,
      longitude: 31.2569,
      estimatedOffsetMinutes: 0,
    },
    dropoffStop: {
      id: 'stop-2',
      stopOrder: 2,
      nameAr: 'محطة التسعين التجمع الخامس',
      nameEn: '90th St Station',
      latitude: 30.0074,
      longitude: 31.4913,
      estimatedOffsetMinutes: 35,
    },
    confirmedAt: '2026-12-09T09:00:00.000Z',
    createdAt: '2026-12-09T09:00:00.000Z',
    passenger: {
      fullName: 'أحمد حسن',
      phone: '+201055544433',
    },
  },
  {
    bookingId: BOOKING_ONLINE_UUID,
    bookingCode: 'SF-ONL-102',
    bookingType: BookingType.SEAT,
    status: BookingStatus.CONFIRMED,
    paymentMethod: PaymentMethod.ONLINE,
    paymentStatus: PaymentStatus.PAID,
    seatCount: 1,
    seatNumbers: [3],
    totalAmount: '85.00',
    currency: 'EGP',
    notes: null,
    pickupAddress: 'محطة المعادي',
    dropoffAddress: 'محطة التسعين التجمع الخامس',
    pickupStop: null,
    dropoffStop: null,
    confirmedAt: '2026-12-09T09:05:00.000Z',
    createdAt: '2026-12-09T09:05:00.000Z',
    passenger: {
      fullName: 'منى عادل',
      phone: '+201122334455',
    },
  },
];

const SAMPLE_OPEN_REQUESTS = [
  {
    id: REQUEST_1_UUID,
    bookingType: BookingType.SEAT,
    seatCount: 2,
    status: TripRequestStatus.OPEN,
    pickupAddress: 'شارع 9 المعادي',
    pickupLat: 29.9602,
    pickupLng: 31.2569,
    destinationAddress: 'مطار القاهرة صالة 3',
    destinationLat: 30.1219,
    destinationLng: 31.4056,
    requestedPickupAt: '2026-12-10T11:30:00.000Z',
    preferredPaymentMethod: PaymentMethod.CASH,
    quotedPrice: '240.00',
    currency: 'EGP',
    notes: 'حقيبتا سفر',
    expiresAt: new Date(Date.now() + 8 * 60_000).toISOString(),
    version: 1,
    createdAt: '2026-12-10T11:00:00.000Z',
    customerName: 'طارق فؤاد',
    distanceToPickupKm: '1.80',
  },
  {
    id: REQUEST_2_UUID,
    bookingType: BookingType.FULL_VEHICLE,
    seatCount: 1,
    status: TripRequestStatus.OPEN,
    pickupAddress: 'الزمالك شارع 26 يوليو',
    pickupLat: 30.0609,
    pickupLng: 31.2197,
    destinationAddress: 'الشيخ زايد أركان',
    destinationLat: 30.0444,
    destinationLng: 30.9856,
    requestedPickupAt: '2026-12-10T13:00:00.000Z',
    preferredPaymentMethod: PaymentMethod.ONLINE,
    quotedPrice: '650.00',
    currency: 'EGP',
    notes: null,
    expiresAt: new Date(Date.now() + 12 * 60_000).toISOString(),
    version: 1,
    createdAt: '2026-12-10T11:05:00.000Z',
    customerName: 'ليلى سمير',
    distanceToPickupKm: '4.25',
  },
];

const SAMPLE_NOTIFICATIONS = [
  {
    id: NOTIF_1_UUID,
    userId: DRIVER_USER_UUID,
    type: NotificationType.DRIVER_ACCEPTED,
    channel: 'IN_APP',
    deliveryStatus: 'SENT',
    titleAr: 'تم تعيين رحلة جديدة لك',
    bodyAr: 'رحلة المعادي — التجمع الخامس مجدولة للانطلاق الساعة 08:00',
    entityType: 'Trip',
    entityId: TRIP_ACTIVE_UUID,
    payload: null,
    readAt: null,
    sentAt: '2026-12-09T08:00:00.000Z',
    failureReason: null,
    retryCount: 0,
    createdAt: '2026-12-09T08:00:00.000Z',
    updatedAt: '2026-12-09T08:00:00.000Z',
  },
  {
    id: NOTIF_2_UUID,
    userId: DRIVER_USER_UUID,
    type: NotificationType.BOOKING_CONFIRMED,
    channel: 'IN_APP',
    deliveryStatus: 'SENT',
    titleAr: 'حجز مقعدين جديد',
    bodyAr: 'قام أحمد حسن بحجز مقعدين بالدفع النقدي',
    entityType: 'Booking',
    entityId: BOOKING_CASH_UUID,
    payload: null,
    readAt: '2026-12-09T09:10:00.000Z',
    sentAt: '2026-12-09T09:01:00.000Z',
    failureReason: null,
    retryCount: 0,
    createdAt: '2026-12-09T09:01:00.000Z',
    updatedAt: '2026-12-09T09:10:00.000Z',
  },
];

function setupNativeDialogPolyfill() {
  HTMLDialogElement.prototype.showModal = vi.fn(function mockShowModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  HTMLDialogElement.prototype.close = vi.fn(function mockClose(this: HTMLDialogElement, value?: string) {
    if (value !== undefined) this.returnValue = value;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  });
}

describe('Task 5.3 — Driver Mobile-First Portal (/driver/*)', () => {
  beforeEach(() => {
    clearAccessToken();
    document.cookie = 'sf_csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    localStorage.clear();
    sessionStorage.clear();
    pushMock.mockReset();
    replaceMock.mockReset();
    mockPathname = '/driver';
    mockSocketRegistry.length = 0;
    setupNativeDialogPolyfill();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearAccessToken();
  });

  it('redirects unauthenticated visitors on /driver to /login and blocks CUSTOMER role without mounting driver or edit controls', async () => {
    const fetchUnauth = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchUnauth);

    const { unmount } = render(
      <AuthProvider>
        <DriverHomePage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /تسجيل الدخول لبوابة السائق/ })).toBeInTheDocument();
      expect(replaceMock).toHaveBeenCalledWith('/login?redirect=%2Fdriver');
    });
    const loginLink = screen.getByRole('link', { name: 'تسجيل الدخول' });
    expect(loginLink).toHaveAttribute('href', '/login?redirect=%2Fdriver');
    expect(fetchUnauth.mock.calls.some(([u]) => String(u).includes('/driver/'))).toBe(false);
    unmount();

    // Now test CUSTOMER role guard
    setAccessToken('customer-token');
    const fetchCustomer = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_CUSTOMER_USER });
      return jsonResponse({}, 403);
    });
    vi.stubGlobal('fetch', fetchCustomer);

    render(
      <AuthProvider>
        <DriverHomePage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/غير مصرح/);
    });
    expect(screen.queryByTestId('driver-bottom-nav')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /العودة لبوابة العميل/ })).toHaveAttribute('href', '/book');
    expect(fetchCustomer.mock.calls.some(([u]) => String(u).includes('/driver/'))).toBe(false);
  });

  it('renders /driver with [data-surface="driver"], ZERO tables, live FleetMap, manifest cards, and progresses DRIVER_ASSIGNED -> READY -> IN_PROGRESS -> COMPLETED via ConfirmDialog', async () => {
    setAccessToken('driver-token');
    let currentTrip = makeTrip(TripStatus.DRIVER_ASSIGNED);
    const statusTransitions: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.endsWith('/driver/me/vehicle')) return jsonResponse(SAMPLE_DRIVER_SELF_VEHICLE);
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({
          eligible: true,
          ineligibilityReason: null,
          items: SAMPLE_OPEN_REQUESTS,
          total: 2,
          page: 1,
          limit: 50,
          totalPages: 1,
        });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({
          items: SAMPLE_NOTIFICATIONS,
          total: 2,
          unreadCount: 1,
          page: 1,
          limit: 20,
          totalPages: 1,
        });
      }
      if (url.includes(`/driver/trips/${TRIP_ACTIVE_UUID}/bookings`)) {
        return jsonResponse({
          tripId: TRIP_ACTIVE_UUID,
          items: SAMPLE_MANIFEST_ITEMS,
          total: 2,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      if (url.endsWith(`/driver/trips/${TRIP_ACTIVE_UUID}/status`) && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { status: TripStatus };
        statusTransitions.push(body.status);
        currentTrip = makeTrip(body.status);
        return jsonResponse(currentTrip);
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({
          items: [currentTrip],
          total: 1,
          page: 1,
          limit: 50,
          totalPages: 1,
        });
      }
      if (url.endsWith(`/routes/${ROUTE_UUID}`)) {
        return jsonResponse(SAMPLE_ROUTE);
      }
      if (url.endsWith('/realtime/snapshot')) {
        return jsonResponse({
          role: UserRole.DRIVER,
          generatedAtUtc: new Date().toISOString(),
          driverId: DRIVER_UUID,
          driverStatus: DriverStatus.ACTIVE,
          vehicle: null,
          trips: [],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <DriverHomePage />
      </AuthProvider>,
    );

    // Enforces [data-surface="driver"] and DriverBottomNav with requestsCount=2
    await waitFor(() => {
      expect(container.querySelector('[data-surface="driver"]')).toBeInTheDocument();
      expect(screen.getByTestId('driver-bottom-nav')).toBeInTheDocument();
      expect(screen.getByText('أحمد حسن')).toBeInTheDocument();
    });

    // ZERO <table> elements anywhere inside Driver portal
    expect(container.querySelectorAll('table')).toHaveLength(0);

    // Seats booked / total capacity & passenger manifest StatusBadges + zero forbidden edit controls
    expect(screen.getByText('3 / 14')).toBeInTheDocument();
    expect(screen.getByText('SF-CASH-101')).toBeInTheDocument();
    expect(screen.getByText('SF-ONL-102')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /إلغاء الرحلة/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/تعديل السعر/)).not.toBeInTheDocument();

    // Live FleetMap displays route stops and vehicle marker
    await waitFor(() => {
      expect(screen.getByTestId('fleet-map-canvas')).toBeInTheDocument();
      expect(container.querySelectorAll('[data-stop-order]')).toHaveLength(2);
      expect(container.querySelector('[data-freshness="LIVE"]')).not.toBeNull();
    });

    // ConnectionBanner visible while socket is reconnecting, then hides on connect,
    // sync:snapshot updates bookedSeatsCount, gps.position.updated updates FreshnessBadge,
    // and dynamic Socket.IO trip_request.updated updates DriverBottomNav badge
    expect(screen.getByText(/جارٍ إعادة المزامنة/)).toBeInTheDocument();
    const socket = mockSocketRegistry[mockSocketRegistry.length - 1];
    expect(socket).toBeDefined();
    if (socket) {
      socket.emit.mockImplementation((event: string, _payload: unknown, ack?: (res: unknown) => void) => {
        if (event === 'sync:snapshot' && typeof ack === 'function') {
          ack({
            ok: true,
            data: {
              role: UserRole.DRIVER,
              generatedAtUtc: new Date().toISOString(),
              driverId: DRIVER_UUID,
              driverStatus: DriverStatus.ACTIVE,
              vehicle: null,
              trips: [
                {
                  id: TRIP_ACTIVE_UUID,
                  tripKind: TripKind.FIXED_ROUTE,
                  status: TripStatus.DRIVER_ASSIGNED,
                  routeId: ROUTE_UUID,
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
                  bookedSeatsCount: 6,
                  availableSeats: 8,
                  seatPrice: '85.00',
                  fullVehiclePrice: '720.00',
                },
              ],
            },
          });
        } else if (typeof ack === 'function') {
          ack({ ok: true, data: {} });
        }
        return socket;
      });
    }
    act(() => {
      socket?.__trigger('connect');
      socket?.__trigger('gps.position.updated', {
        type: 'gps.position.updated',
        vehicleId: VEHICLE_UUID,
        latitude: 29.985,
        longitude: 31.32,
        speedKmh: 52,
        headingDeg: 45,
        locationFreshness: LocationFreshness.STALE,
        recordedAt: new Date(Date.now() - 180_000).toISOString(),
        receivedAt: new Date(Date.now() - 175_000).toISOString(),
      });
      socket?.__trigger('trip_request.updated', {
        tripRequestId: 'req-new',
        customerId: 'cust-9',
        status: TripRequestStatus.OPEN,
      });
    });

    await waitFor(() => {
      expect(screen.queryByText(/جارٍ إعادة المزامنة/)).not.toBeInTheDocument();
      expect(screen.getByText('6 / 14')).toBeInTheDocument();
      expect(container.querySelector('[data-freshness="STALE"]')).not.toBeNull();
      const nav = screen.getByTestId('driver-bottom-nav');
      expect(within(nav).getByText('3')).toBeInTheDocument();
    });

    // Step 1: DRIVER_ASSIGNED -> READY
    const readyBtn = screen.getByRole('button', { name: 'تأكيد الجاهزية للانطلاق' });
    expect(readyBtn.className).toContain('min-h-[56px]');
    fireEvent.click(readyBtn);

    await waitFor(() => {
      expect(statusTransitions).toEqual([TripStatus.READY]);
      expect(screen.getByRole('button', { name: 'بدء الرحلة' })).toBeInTheDocument();
    });

    // Step 2: READY -> IN_PROGRESS
    const startBtn = screen.getByRole('button', { name: 'بدء الرحلة' });
    expect(startBtn.className).toContain('min-h-[56px]');
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(statusTransitions).toEqual([TripStatus.READY, TripStatus.IN_PROGRESS]);
      expect(screen.getByRole('button', { name: 'إنهاء الرحلة' })).toBeInTheDocument();
    });

    // Step 3: IN_PROGRESS -> ConfirmDialog -> COMPLETED
    const finishBtn = screen.getByRole('button', { name: 'إنهاء الرحلة' });
    fireEvent.click(finishBtn);

    const dialog = await waitFor(() => {
      const d = container.querySelector('dialog[open]');
      expect(d).not.toBeNull();
      return d as HTMLElement;
    });
    const confirmFinish = within(dialog).getByRole('button', { name: 'إنهاء الرحلة' });
    fireEvent.click(confirmFinish);

    await waitFor(() => {
      expect(statusTransitions).toEqual([
        TripStatus.READY,
        TripStatus.IN_PROGRESS,
        TripStatus.COMPLETED,
      ]);
    });
  });

  it('handles 403 DRIVER_ACCOUNT_NOT_ACTIVE gracefully without crashing', async () => {
    setAccessToken('driver-token');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.endsWith('/driver/me/vehicle')) return jsonResponse(SAMPLE_DRIVER_SELF_VEHICLE);
      if (url.includes('/driver/trips')) {
        return jsonResponse(
          {
            statusCode: 403,
            errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
            message: 'حساب السائق موقوف أو مؤرشف ولا يمكنه تنفيذ الرحلات',
          },
          403,
        );
      }
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse(
          {
            statusCode: 403,
            errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
            message: 'حساب السائق موقوف أو مؤرشف ولا يمكنه عرض طلبات الرحلات',
          },
          403,
        );
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <DriverHomePage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/موقوف/);
    });
  });

  it('renders /driver/requests queue with ZERO tables, handles skip, accept, and 409 TRIP_REQUEST_ALREADY_CLAIMED', async () => {
    mockPathname = '/driver/requests';
    setAccessToken('driver-token');

    let acceptAttempt = 0;
    const rejectedIds: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({
          eligible: true,
          ineligibilityReason: null,
          items: SAMPLE_OPEN_REQUESTS,
          total: SAMPLE_OPEN_REQUESTS.length,
          page: 1,
          limit: 50,
          totalPages: 1,
        });
      }
      if (url.endsWith(`/driver/trip-requests/${REQUEST_2_UUID}/reject`) && method === 'POST') {
        rejectedIds.push(REQUEST_2_UUID);
        return jsonResponse({ id: REQUEST_2_UUID, status: TripRequestStatus.OPEN, declined: true });
      }
      if (url.endsWith(`/driver/trip-requests/${REQUEST_1_UUID}/accept`) && method === 'POST') {
        acceptAttempt += 1;
        if (acceptAttempt === 1) {
          return jsonResponse(
            {
              statusCode: 409,
              errorCode: 'TRIP_REQUEST_ALREADY_CLAIMED',
              message: 'تم قبول طلب الرحلة بالفعل بواسطة سائق آخر',
            },
            409,
          );
        }
        return jsonResponse({
          tripRequest: { ...SAMPLE_OPEN_REQUESTS[0], status: TripRequestStatus.ACCEPTED },
          trip: makeTrip(TripStatus.DRIVER_ASSIGNED, { tripKind: TripKind.FLEXIBLE_TRIP }),
          booking: { id: 'bk-flex', bookingCode: 'SF-FLX-1', status: BookingStatus.CONFIRMED },
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <DriverRequestsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('شارع 9 المعادي')).toBeInTheDocument();
      expect(screen.getByText('الزمالك شارع 26 يوليو')).toBeInTheDocument();
    });

    expect(container.querySelectorAll('table')).toHaveLength(0);
    expect(screen.getByText('مركبة كاملة')).toBeInTheDocument();

    // Skip second request
    const skipButtons = screen.getAllByRole('button', { name: 'تخطي' });
    expect(skipButtons[1]?.className).toContain('min-h-[48px]');
    fireEvent.click(skipButtons[1]!);

    await waitFor(() => {
      expect(rejectedIds).toEqual([REQUEST_2_UUID]);
      expect(screen.queryByText('الزمالك شارع 26 يوليو')).not.toBeInTheDocument();
    });

    // Accept first request -> 409 TRIP_REQUEST_ALREADY_CLAIMED graceful Arabic feedback
    const acceptBtn = screen.getByRole('button', { name: 'قبول الطلب' });
    expect(acceptBtn.className).toContain('min-h-[48px]');
    fireEvent.click(acceptBtn);

    await waitFor(() => {
      expect(screen.getByText(/تم قبول الطلب بالفعل من سائق آخر/)).toBeInTheDocument();
    });
  });

  it('renders crisp Arabic ineligibility explanation when driver is OFF_DUTY on /driver/requests', async () => {
    mockPathname = '/driver/requests';
    setAccessToken('driver-token');

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({
          eligible: false,
          ineligibilityReason: 'DRIVER_OFF_DUTY',
          items: [],
          total: 0,
          page: 1,
          limit: 50,
          totalPages: 1,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <DriverRequestsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/خارج الخدمة/)).toBeInTheDocument();
    });
  });

  it('renders /driver/payments cash collection list, opens ConfirmDialog with exact totalAmount and .sf-input-shell receipt ref, and updates StatusBadge to PAID', async () => {
    mockPathname = '/driver/payments';
    setAccessToken('driver-token');

    let collectPayload: Record<string, unknown> | null = null;
    let isCollected = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes(`/driver/trips/${TRIP_ACTIVE_UUID}/bookings`)) {
        return jsonResponse({
          tripId: TRIP_ACTIVE_UUID,
          items: SAMPLE_MANIFEST_ITEMS.map((item) =>
            item.bookingId === BOOKING_CASH_UUID && isCollected
              ? { ...item, paymentStatus: PaymentStatus.PAID }
              : item,
          ),
          total: 2,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({
          items: [makeTrip(TripStatus.IN_PROGRESS)],
          total: 1,
          page: 1,
          limit: 50,
          totalPages: 1,
        });
      }
      if (url.endsWith(`/driver/payments/${BOOKING_CASH_UUID}/collect-cash`) && method === 'POST') {
        collectPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        isCollected = true;
        return jsonResponse({
          payment: {
            id: 'pay-cash-1',
            bookingId: BOOKING_CASH_UUID,
            merchantOrderId: 'ORD-1',
            method: PaymentMethod.CASH,
            providerKey: 'cash',
            providerReference: null,
            status: PaymentStatus.PAID,
            amount: '170.00',
            refundedAmount: '0.00',
            currency: 'EGP',
            collectedByUserId: DRIVER_USER_UUID,
            collectedAt: '2026-12-10T08:15:00.000Z',
            receiptReference: 'REC-7788',
            expiresAt: null,
            paidAt: '2026-12-10T08:15:00.000Z',
            metadata: null,
            createdAt: '2026-12-10T08:15:00.000Z',
            updatedAt: '2026-12-10T08:15:00.000Z',
          },
          bookingId: BOOKING_CASH_UUID,
          bookingCode: 'SF-CASH-101',
          bookingStatus: BookingStatus.CONFIRMED,
          bookingPaymentStatus: PaymentStatus.PAID,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <DriverPaymentsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('SF-CASH-101')).toBeInTheDocument();
    });
    expect(container.querySelectorAll('table')).toHaveLength(0);
    // Online paid booking shouldn't have a collect cash CTA
    expect(screen.getAllByRole('button', { name: 'تحصيل نقدي مؤكد' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'تحصيل نقدي مؤكد' }));

    const dialog = await waitFor(() => {
      const d = container.querySelector('dialog[open]');
      expect(d).not.toBeNull();
      return d as HTMLElement;
    });

    // Receipt input uses .sf-input-shell
    const receiptInput = within(dialog).getByLabelText(/مرجع الإيصال/);
    expect(receiptInput.closest('.sf-input-shell')).not.toBeNull();
    fireEvent.change(receiptInput, { target: { value: 'REC-7788' } });

    const confirmBtn = within(dialog).getByRole('button', { name: 'تأكيد التحصيل النقدي' });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(collectPayload).toEqual({
        collectedAmount: '170.00',
        receiptReference: 'REC-7788',
      });
      expect(screen.getByText('مدفوع')).toBeInTheDocument();
      expect(screen.getByText(/تم تحصيل المبلغ النقدي/)).toBeInTheDocument();
    });
  });

  it('renders /driver/profile with vehicle <bdi dir="ltr">, FreshnessBadge, trip history, mark-read notifications, and logout', async () => {
    mockPathname = '/driver/profile';
    setAccessToken('driver-token');
    document.cookie = 'sf_csrf_token=csrf-test-token; path=/';

    let readOneCalled = false;
    let readAllCalled = false;
    let logoutCalled = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.endsWith('/auth/logout') && method === 'POST') {
        logoutCalled = true;
        return jsonResponse({ loggedOut: true });
      }
      if (url.endsWith('/driver/me')) return jsonResponse(SAMPLE_DRIVER_PROFILE);
      if (url.endsWith('/driver/me/vehicle')) return jsonResponse(SAMPLE_DRIVER_SELF_VEHICLE);
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({
          items: [
            makeTrip(TripStatus.COMPLETED, { id: TRIP_COMPLETED_UUID }),
            makeTrip(TripStatus.CANCELLED, {
              id: '50505050-5050-4050-8050-505050505053',
              cancellationReason: 'تغيير تشغيلي',
            }),
          ],
          total: 2,
          page: 1,
          limit: 50,
          totalPages: 1,
        });
      }
      if (url.endsWith(`/notifications/${NOTIF_1_UUID}/read`) && method === 'PATCH') {
        readOneCalled = true;
        return jsonResponse({ ...SAMPLE_NOTIFICATIONS[0], readAt: '2026-12-10T10:00:00.000Z' });
      }
      if (url.endsWith('/notifications/read-all') && method === 'POST') {
        readAllCalled = true;
        return jsonResponse({ updatedCount: 1, unreadCount: 0 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({
          items: SAMPLE_NOTIFICATIONS,
          total: 2,
          unreadCount: 1,
          page: 1,
          limit: 50,
          totalPages: 1,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <DriverProfilePage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'كريم عبد الرحمن' })).toBeInTheDocument();
      expect(screen.getByText('س م أ 4821')).toBeInTheDocument();
    });

    expect(container.querySelectorAll('table')).toHaveLength(0);

    // Plate number wrapped inside <bdi dir="ltr">
    const plateNode = screen.getByText('س م أ 4821');
    const plateBdi = plateNode.closest('bdi');
    expect(plateBdi).not.toBeNull();
    expect(plateBdi).toHaveAttribute('dir', 'ltr');

    // FreshnessBadge & VehicleStatus present
    expect(container.querySelector('[data-freshness="LIVE"]')).not.toBeNull();
    expect(screen.getByText('نشطة')).toBeInTheDocument();

    // Trip history shows completed/cancelled trips
    expect(screen.getByText('مكتملة')).toBeInTheDocument();
    expect(screen.getByText('ملغاة')).toBeInTheDocument();

    // Mark single notification read
    const markReadBtn = screen.getByRole('button', { name: 'تحديد كمقروء' });
    fireEvent.click(markReadBtn);
    await waitFor(() => {
      expect(readOneCalled).toBe(true);
    });

    // Trigger new unread notification via socket or test read-all
    const socket = mockSocketRegistry[mockSocketRegistry.length - 1];
    act(() => {
      socket?.__trigger('notification.created', {
        notificationId: 'notif-3',
        userId: DRIVER_USER_UUID,
        type: NotificationType.TRIP_RESCHEDULED,
        titleAr: 'تحديث موعد',
        bodyAr: 'تم تعديل توقيت الرحلة',
        createdAt: '2026-12-10T10:05:00.000Z',
      });
    });

    const markAllBtn = await waitFor(() => screen.getByRole('button', { name: 'تحديد الكل كمقروء' }));
    fireEvent.click(markAllBtn);
    await waitFor(() => {
      expect(readAllCalled).toBe(true);
    });

    // Logout button
    const logoutBtn = screen.getByRole('button', { name: 'تسجيل الخروج' });
    fireEvent.click(logoutBtn);
    await waitFor(() => {
      expect(logoutCalled).toBe(true);
      expect(replaceMock).toHaveBeenCalledWith('/login');
    });
  });

  it('finds active READY trip on /driver even when unfiltered page 1 has 50 COMPLETED trips (totalPages > 1)', async () => {
    mockPathname = '/driver';
    setAccessToken('driver-token');

    const completedHistoryPage1 = Array.from({ length: 50 }, (_, idx) =>
      makeTrip(TripStatus.COMPLETED, {
        id: `50505050-5050-4050-8050-${String(idx + 1).padStart(12, '0')}`,
        scheduledDepartureAt: `2026-10-${String((idx % 28) + 1).padStart(2, '0')}T08:00:00.000Z`,
      }),
    );
    const activeReadyTrip = makeTrip(TripStatus.READY, {
      id: TRIP_ACTIVE_UUID,
      originNameAr: 'الزمالك',
      destinationNameAr: 'الشيخ زايد',
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost:4000');
      const path = url.pathname;

      if (path.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (path.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (path.endsWith('/driver/me/vehicle')) return jsonResponse(SAMPLE_DRIVER_SELF_VEHICLE);
      if (path.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (path.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (path.endsWith(`/driver/trips/${TRIP_ACTIVE_UUID}/bookings`)) {
        return jsonResponse({
          tripId: TRIP_ACTIVE_UUID,
          items: SAMPLE_MANIFEST_ITEMS,
          total: 2,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      if (path.endsWith('/driver/trips')) {
        const status = url.searchParams.get('status');
        const page = Number(url.searchParams.get('page') ?? '1');
        if (!status) {
          return jsonResponse({
            items: page === 1 ? completedHistoryPage1 : [activeReadyTrip],
            total: 51,
            page,
            limit: 50,
            totalPages: 2,
          });
        }
        if (status === TripStatus.READY) {
          return jsonResponse({
            items: [activeReadyTrip],
            total: 1,
            page: 1,
            limit: 100,
            totalPages: 1,
          });
        }
        return jsonResponse({ items: [], total: 0, page: 1, limit: 100, totalPages: 1 });
      }
      if (path.endsWith(`/routes/${ROUTE_UUID}`)) return jsonResponse(SAMPLE_ROUTE);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <DriverHomePage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'بدء الرحلة' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /الزمالك.*الشيخ زايد/ })).toBeInTheDocument();
    });
    expect(screen.queryByText(/لا توجد رحلة نشطة معينة لك حالياً/)).not.toBeInTheDocument();
  });

  it('loads unpaid CASH booking on active trip #25 on /driver/payments behind 24 completed trips', async () => {
    mockPathname = '/driver/payments';
    setAccessToken('driver-token');

    const completedTrips24 = Array.from({ length: 24 }, (_, idx) =>
      makeTrip(TripStatus.COMPLETED, {
        id: `50505050-5050-4050-8050-${String(idx + 1).padStart(12, '0')}`,
        scheduledDepartureAt: `2026-12-01T${String(idx).padStart(2, '0')}:00:00.000Z`,
      }),
    );
    const activeTrip25 = makeTrip(TripStatus.READY, {
      id: '50505050-5050-4050-8050-000000000025',
      originNameAr: 'مدينة نصر',
      destinationNameAr: 'المطار',
      scheduledDepartureAt: '2026-12-10T18:00:00.000Z',
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost:4000');
      const path = url.pathname;

      if (path.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (path.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (path.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (path.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (path.endsWith('/driver/trips')) {
        const status = url.searchParams.get('status');
        if (!status) {
          return jsonResponse({
            items: [...completedTrips24, activeTrip25],
            total: 25,
            page: 1,
            limit: 50,
            totalPages: 1,
          });
        }
        if (status === TripStatus.COMPLETED) {
          return jsonResponse({
            items: completedTrips24,
            total: 24,
            page: 1,
            limit: 100,
            totalPages: 1,
          });
        }
        if (status === TripStatus.READY) {
          return jsonResponse({
            items: [activeTrip25],
            total: 1,
            page: 1,
            limit: 100,
            totalPages: 1,
          });
        }
        return jsonResponse({ items: [], total: 0, page: 1, limit: 100, totalPages: 1 });
      }
      if (path.endsWith(`/driver/trips/${activeTrip25.id}/bookings`)) {
        return jsonResponse({
          tripId: activeTrip25.id,
          items: [
            {
              ...SAMPLE_MANIFEST_ITEMS[0],
              bookingId: 'bk-cash-25',
              bookingCode: 'SF-CASH-25',
              totalAmount: '310.00',
            },
          ],
          total: 1,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      if (path.includes('/driver/trips/') && path.endsWith('/bookings')) {
        return jsonResponse({
          tripId: 'completed',
          items: [],
          total: 0,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <DriverPaymentsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('SF-CASH-25')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'تحصيل نقدي مؤكد' })).toBeInTheDocument();
    });
  });

  it('shows top-level suspension alert on /driver/payments on 403 DRIVER_ACCOUNT_NOT_ACTIVE and ErrorState on 500 manifest failure', async () => {
    mockPathname = '/driver/payments';
    setAccessToken('driver-token');

    const fetch403 = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes(`/driver/trips/${TRIP_ACTIVE_UUID}/bookings`)) {
        return jsonResponse(
          {
            statusCode: 403,
            errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
            message: 'حساب السائق موقوف ولا يمكنه الاطلاع على التحصيل النقدي',
          },
          403,
        );
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({
          items: [makeTrip(TripStatus.IN_PROGRESS)],
          total: 1,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetch403);

    const { unmount } = render(
      <AuthProvider>
        <DriverPaymentsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/موقوف/);
    });
    unmount();

    // Now verify 500 manifest failure surfaces ErrorState cleanly instead of EmptyState
    const fetch500 = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes(`/driver/trips/${TRIP_ACTIVE_UUID}/bookings`)) {
        return jsonResponse(
          {
            statusCode: 500,
            errorCode: 'INTERNAL_SERVER_ERROR',
            message: 'تعذر تحميل كشف الركاب من الخادم',
          },
          500,
        );
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({
          items: [makeTrip(TripStatus.IN_PROGRESS)],
          total: 1,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetch500);

    render(
      <AuthProvider>
        <DriverPaymentsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/تعذر تحميل كشف الركاب من الخادم/);
    });
    expect(screen.queryByText('لا توجد حجوزات نقدية في هذا التصنيف')).not.toBeInTheDocument();
  });

  it('refreshes cash bookings on /driver/payments when Socket.IO booking.updated arrives for a new CASH booking', async () => {
    mockPathname = '/driver/payments';
    setAccessToken('driver-token');

    let hasNewCashBooking = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes(`/driver/trips/${TRIP_ACTIVE_UUID}/bookings`)) {
        return jsonResponse({
          tripId: TRIP_ACTIVE_UUID,
          items: hasNewCashBooking
            ? [
                {
                  ...SAMPLE_MANIFEST_ITEMS[0],
                  bookingId: 'bk-new-cash',
                  bookingCode: 'SF-CASH-NEW',
                },
              ]
            : [],
          total: hasNewCashBooking ? 1 : 0,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({
          items: [makeTrip(TripStatus.IN_PROGRESS)],
          total: 1,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <DriverPaymentsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('لا توجد حجوزات نقدية في هذا التصنيف')).toBeInTheDocument();
    });

    hasNewCashBooking = true;
    const socket = mockSocketRegistry[mockSocketRegistry.length - 1];
    act(() => {
      socket?.__trigger('booking.updated', {
        bookingId: 'bk-new-cash',
        bookingCode: 'SF-CASH-NEW',
        customerId: 'cust-1',
        tripId: TRIP_ACTIVE_UUID,
        status: BookingStatus.CONFIRMED,
        paymentStatus: PaymentStatus.UNPAID,
      });
    });

    await waitFor(() => {
      expect(screen.getByText('SF-CASH-NEW')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'تحصيل نقدي مؤكد' })).toBeInTheDocument();
    });
  });

  it('handles 200 accept success and structured TRIP_REQUEST_EXPIRED errorCode without Arabic string matching on /driver/requests', async () => {
    mockPathname = '/driver/requests';
    setAccessToken('driver-token');

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({
          eligible: true,
          ineligibilityReason: null,
          items: SAMPLE_OPEN_REQUESTS,
          total: SAMPLE_OPEN_REQUESTS.length,
          page: 1,
          limit: 50,
          totalPages: 1,
        });
      }
      if (url.endsWith(`/driver/trip-requests/${REQUEST_1_UUID}/accept`) && method === 'POST') {
        return jsonResponse({
          tripRequest: { ...SAMPLE_OPEN_REQUESTS[0], status: TripRequestStatus.ACCEPTED },
          trip: makeTrip(TripStatus.DRIVER_ASSIGNED, { tripKind: TripKind.FLEXIBLE_TRIP }),
          booking: { id: 'bk-flex', bookingCode: 'SF-FLX-1', status: BookingStatus.CONFIRMED },
        });
      }
      if (url.endsWith(`/driver/trip-requests/${REQUEST_2_UUID}/accept`) && method === 'POST') {
        return jsonResponse(
          {
            statusCode: 409,
            errorCode: 'TRIP_REQUEST_EXPIRED',
            message: 'Request expired',
          },
          409,
        );
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <DriverRequestsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('شارع 9 المعادي')).toBeInTheDocument();
      expect(screen.getByText('الزمالك شارع 26 يوليو')).toBeInTheDocument();
    });

    // Accept request 1 -> 200 success banner + link to /driver
    const acceptButtons = screen.getAllByRole('button', { name: 'قبول الطلب' });
    fireEvent.click(acceptButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText('تم قبول الطلب وتعيين الرحلة لك بنجاح')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'عرض الرحلة الحالية' })).toHaveAttribute('href', '/driver');
      expect(screen.queryByText('شارع 9 المعادي')).not.toBeInTheDocument();
    });

    // Accept request 2 -> 409 TRIP_REQUEST_EXPIRED handled via errorCode (warning status, not danger alert)
    fireEvent.click(screen.getByRole('button', { name: 'قبول الطلب' }));

    await waitFor(() => {
      const expiredBanner = screen
        .getByText('انتهت صلاحية طلب الرحلة ولم يعد متاحاً')
        .closest('[role="status"]');
      expect(expiredBanner).not.toBeNull();
      expect(screen.queryByText('الزمالك شارع 26 يوليو')).not.toBeInTheDocument();
    });
  });

  it('deduplicates repeated notification.created events in DriverShell and DriverProfileClient and surfaces trips/notifications errors', async () => {
    mockPathname = '/driver/profile';
    setAccessToken('driver-token');

    const fetchDedup = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.endsWith('/driver/me')) return jsonResponse(SAMPLE_DRIVER_PROFILE);
      if (url.endsWith('/driver/me/vehicle')) return jsonResponse(SAMPLE_DRIVER_SELF_VEHICLE);
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 100, totalPages: 1 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 50, totalPages: 1 });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchDedup);

    const { unmount } = render(
      <AuthProvider>
        <DriverProfilePage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'كريم عبد الرحمن' })).toBeInTheDocument();
    });

    const socket = mockSocketRegistry[mockSocketRegistry.length - 1];
    act(() => {
      const duplicateEvent = {
        notificationId: 'notif-dup-1',
        userId: DRIVER_USER_UUID,
        type: NotificationType.TRIP_RESCHEDULED,
        titleAr: 'إشعار مكرر',
        bodyAr: 'تم إرسال هذا التنبيه مرتين',
        createdAt: '2026-12-10T10:05:00.000Z',
      };
      socket?.__trigger('notification.created', duplicateEvent);
      socket?.__trigger('notification.created', duplicateEvent);
    });

    await waitFor(() => {
      expect(screen.getAllByText('إشعار مكرر')).toHaveLength(1);
      expect(screen.getByText('الإشعارات (1 غير مقروءة)')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'الإشعارات (1 غير مقروءة)' })).toBeInTheDocument();
    });
    unmount();

    // Verify listDriverTrips and listMyNotifications 500 errors surface visible ErrorState on /driver/profile
    const fetchErrors = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.endsWith('/driver/me')) return jsonResponse(SAMPLE_DRIVER_PROFILE);
      if (url.endsWith('/driver/me/vehicle')) return jsonResponse(SAMPLE_DRIVER_SELF_VEHICLE);
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse(
          { statusCode: 500, errorCode: 'INTERNAL_SERVER_ERROR', message: 'تعذر تحميل سجل الرحلات' },
          500,
        );
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse(
          { statusCode: 500, errorCode: 'INTERNAL_SERVER_ERROR', message: 'تعذر تحميل الإشعارات' },
          500,
        );
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchErrors);

    render(
      <AuthProvider>
        <DriverProfilePage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/تعذر تحميل/);
    });
  });

  it('surfaces 403 DRIVER_ACCOUNT_NOT_ACTIVE from onBookingUpdated refresh on /driver and aborts in-flight refresh on unmount', async () => {
    mockPathname = '/driver';
    setAccessToken('driver-token');

    let bookingFetchCount = 0;
    const signals: AbortSignal[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.endsWith('/driver/me/vehicle')) return jsonResponse(SAMPLE_DRIVER_SELF_VEHICLE);
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes(`/driver/trips/${TRIP_ACTIVE_UUID}/bookings`)) {
        bookingFetchCount += 1;
        if (init?.signal) signals.push(init.signal);
        if (bookingFetchCount === 1) {
          return jsonResponse({
            tripId: TRIP_ACTIVE_UUID,
            items: SAMPLE_MANIFEST_ITEMS,
            total: 2,
            page: 1,
            limit: 100,
            totalPages: 1,
          });
        }
        return jsonResponse(
          {
            statusCode: 403,
            errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
            message: 'حساب السائق موقوف ولا يمكنه تحديث الكشف',
          },
          403,
        );
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({
          items: [makeTrip(TripStatus.IN_PROGRESS)],
          total: 1,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      if (url.endsWith(`/routes/${ROUTE_UUID}`)) return jsonResponse(SAMPLE_ROUTE);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(
      <AuthProvider>
        <DriverHomePage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('أحمد حسن')).toBeInTheDocument();
    });

    const socket = mockSocketRegistry[mockSocketRegistry.length - 1];
    act(() => {
      socket?.__trigger('booking.updated', {
        bookingId: BOOKING_CASH_UUID,
        bookingCode: 'SF-CASH-101',
        customerId: 'cust-1',
        tripId: TRIP_ACTIVE_UUID,
        status: BookingStatus.CONFIRMED,
        paymentStatus: PaymentStatus.PAID,
      });
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/موقوف/);
    });
    // Ensure AbortSignal was passed to the realtime refresh call
    expect(signals.length).toBeGreaterThanOrEqual(2);
    const refreshSignal = signals[signals.length - 1]!;
    expect(refreshSignal.aborted).toBe(false);
    unmount();
    expect(refreshSignal.aborted).toBe(true);
  });

  it('breaks early out of manifest chunk loop on /driver/payments once suspended triggers so subsequent chunks do not fire', async () => {
    mockPathname = '/driver/payments';
    setAccessToken('driver-token');

    const manyTrips = Array.from({ length: 15 }, (_, idx) =>
      makeTrip(TripStatus.IN_PROGRESS, {
        id: `50505050-5050-4050-8050-5050505050${String(idx + 10).padStart(2, '0')}`,
      }),
    );

    let manifestRequests = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/driver/trips/') && url.includes('/bookings')) {
        manifestRequests += 1;
        return jsonResponse(
          {
            statusCode: 403,
            errorCode: 'DRIVER_ACCOUNT_NOT_ACTIVE',
            message: 'حساب السائق موقوف ولا يمكنه الاطلاع على التحصيل النقدي',
          },
          403,
        );
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({
          items: manyTrips,
          total: manyTrips.length,
          page: 1,
          limit: 100,
          totalPages: 1,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <DriverPaymentsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/موقوف/);
    });

    // Chunk 0 has size 10; once suspended triggers on chunk 0, chunk 1 (trips 11..15) must never fire
    expect(manifestRequests).toBe(10);
  });

  it('renders Driver 1-Tap Check-In panel (تحديث موقعي الحالي) calling PATCH /driver/me/vehicle/location for Cairo Hub presets and opt-in device GPS', async () => {
    mockPathname = '/driver';
    setAccessToken('driver-token');
    document.cookie = 'sf_csrf_token=csrf-driver-checkin; path=/';

    const getCurrentPositionMock = vi.fn((success: PositionCallback) => {
      success({
        coords: {
          latitude: 30.0626,
          longitude: 31.2467,
          accuracy: 15,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: Date.now(),
        toJSON: () => ({}),
      });
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: getCurrentPositionMock },
    });

    const checkInCalls: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.endsWith('/driver/me/vehicle')) {
        return jsonResponse({
          ...SAMPLE_DRIVER_SELF_VEHICLE,
          vehicle: {
            ...SAMPLE_VEHICLE,
            lastLatitude: null,
            lastLongitude: null,
            locationFreshness: LocationFreshness.UNKNOWN,
            positionSource: null,
            manualZoneNameAr: null,
            telemetryMode: TelemetryMode.UNPINNED,
          },
        });
      }
      if (url.endsWith('/driver/me/vehicle/location') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          hubCode?: string;
          useDeviceGps?: boolean;
          latitude?: number;
          longitude?: number;
        };
        checkInCalls.push(body);
        return jsonResponse({
          ...SAMPLE_VEHICLE,
          lastLatitude: body.hubCode === 'MAADI' ? 29.9602 : (body.latitude ?? 30.0626),
          lastLongitude: body.hubCode === 'MAADI' ? 31.2569 : (body.longitude ?? 31.2467),
          locationFreshness: LocationFreshness.LIVE,
          positionSource: GpsSource.MANUAL_DRIVER,
          manualZoneNameAr: body.hubCode === 'MAADI' ? 'المعادي' : 'موقع GPS الحالي',
          telemetryMode: TelemetryMode.MANUAL,
          lastGpsRecordedAt: new Date().toISOString(),
        });
      }
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 100, totalPages: 1 });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <DriverHomePage />
      </AuthProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'تحديث موقعي الحالي' })).toBeInTheDocument();
    // Crucial privacy guard: geolocation never called automatically on mount
    expect(getCurrentPositionMock).not.toHaveBeenCalled();

    const maadiBtn = screen.getByRole('button', { name: 'المعادي' });
    expect(maadiBtn.className).toContain('min-h-[44px]');
    fireEvent.click(maadiBtn);

    await waitFor(() => {
      expect(checkInCalls).toEqual([{ hubCode: 'MAADI' }]);
      expect(screen.getAllByText('تحديث يدوي - السائق').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('المعادي').length).toBeGreaterThanOrEqual(1);
    });

    const gpsBtn = screen.getByRole('button', { name: /إرسال موقعي عبر GPS الجهاز/ });
    expect(gpsBtn.className).toContain('min-h-[48px]');
    fireEvent.click(gpsBtn);

    await waitFor(() => {
      expect(getCurrentPositionMock).toHaveBeenCalledTimes(1);
      expect(checkInCalls[1]).toEqual({
        useDeviceGps: true,
        latitude: 30.0626,
        longitude: 31.2467,
        accuracyMeters: 15,
      });
    });
  });

  it('derives GPS/MANUAL telemetryMode from Socket.IO gps.position.updated on an UNPINNED vehicle and resets UNPINNED on gps.freshness.changed UNKNOWN', async () => {
    mockPathname = '/driver';
    setAccessToken('driver-token');

    const unpinnedVehicle = {
      ...SAMPLE_VEHICLE,
      lastLatitude: null,
      lastLongitude: null,
      lastSpeedKmh: null,
      lastHeadingDeg: null,
      lastGpsRecordedAt: null,
      lastGpsReceivedAt: null,
      locationFreshness: LocationFreshness.UNKNOWN,
      positionSource: null,
      manualZoneNameAr: null,
      telemetryMode: TelemetryMode.UNPINNED,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.endsWith('/driver/me/vehicle')) {
        return jsonResponse({
          ...SAMPLE_DRIVER_SELF_VEHICLE,
          vehicle: unpinnedVehicle,
        });
      }
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 100, totalPages: 1 });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <DriverHomePage />
      </AuthProvider>,
    );

    expect(await screen.findByText('غير محدد الموقع')).toBeInTheDocument();
    expect(container.querySelector('[data-telemetry-mode="UNPINNED"]')).not.toBeNull();

    const socket = mockSocketRegistry.at(-1)!;
    expect(socket).toBeDefined();

    // Socket.IO emits coordinates + LIVE without telemetryMode -> must transition UNPINNED -> GPS
    act(() => {
      socket.__trigger('gps.position.updated', {
        type: 'gps.position.updated',
        vehicleId: VEHICLE_UUID,
        latitude: 30.0626,
        longitude: 31.2467,
        speedKmh: 45,
        headingDeg: 90,
        locationFreshness: LocationFreshness.LIVE,
        recordedAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
      });
    });

    await waitFor(() => {
      expect(screen.queryByText('غير محدد الموقع')).toBeNull();
      expect(screen.getByText('تتبع GPS مباشر')).toBeInTheDocument();
      expect(container.querySelector('[data-telemetry-mode="GPS"]')).not.toBeNull();
    });

    // Socket.IO emits MANUAL_ADMIN pin without telemetryMode -> transitions to MANUAL
    act(() => {
      socket.__trigger('gps.position.updated', {
        type: 'gps.position.updated',
        vehicleId: VEHICLE_UUID,
        latitude: 29.9602,
        longitude: 31.2569,
        speedKmh: null,
        headingDeg: null,
        locationFreshness: LocationFreshness.LIVE,
        source: GpsSource.MANUAL_ADMIN,
        manualZoneNameAr: 'المعادي',
        recordedAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
      });
    });

    await waitFor(() => {
      expect(screen.getByText('تحديث يدوي - الإدارة')).toBeInTheDocument();
      expect(container.querySelector('[data-telemetry-mode="MANUAL"]')).not.toBeNull();
    });

    // Socket.IO emits gps.freshness.changed UNKNOWN -> resets back to UNPINNED & clears coordinates/source/zone
    act(() => {
      socket.__trigger('gps.freshness.changed', {
        type: 'gps.freshness.changed',
        vehicleId: VEHICLE_UUID,
        previousFreshness: LocationFreshness.LIVE,
        nextFreshness: LocationFreshness.UNKNOWN,
        lastGpsRecordedAt: null,
        evaluatedAt: new Date().toISOString(),
      });
    });

    await waitFor(() => {
      expect(screen.getByText('غير محدد الموقع')).toBeInTheDocument();
      expect(container.querySelector('[data-telemetry-mode="UNPINNED"]')).not.toBeNull();
      expect(screen.queryByText('تحديث يدوي - الإدارة')).toBeNull();
    });
  });

  it('derives telemetryMode on DriverProfileClient when Socket.IO emits gps.position.updated and resets UNPINNED on gps.freshness.changed UNKNOWN', async () => {
    mockPathname = '/driver/profile';
    setAccessToken('driver-token');

    const unpinnedVehicle = {
      ...SAMPLE_VEHICLE,
      lastLatitude: null,
      lastLongitude: null,
      lastSpeedKmh: null,
      lastHeadingDeg: null,
      lastGpsRecordedAt: null,
      lastGpsReceivedAt: null,
      locationFreshness: LocationFreshness.UNKNOWN,
      positionSource: null,
      manualZoneNameAr: null,
      telemetryMode: TelemetryMode.UNPINNED,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_DRIVER_USER });
      if (url.endsWith('/driver/me/profile')) {
        return jsonResponse({
          ...SAMPLE_DRIVER_PROFILE,
          currentAssignment: {
            ...SAMPLE_DRIVER_PROFILE.currentAssignment,
            vehicle: unpinnedVehicle,
          },
        });
      }
      if (url.endsWith('/driver/me/vehicle')) {
        return jsonResponse({
          ...SAMPLE_DRIVER_SELF_VEHICLE,
          vehicle: unpinnedVehicle,
        });
      }
      if (url.includes('/driver/trip-requests/open')) {
        return jsonResponse({ eligible: true, ineligibilityReason: null, items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      }
      if (url.includes('/notifications/me')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/driver/trips')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 100, totalPages: 1 });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <DriverProfilePage />
      </AuthProvider>,
    );

    expect(await screen.findByText('غير محدد الموقع')).toBeInTheDocument();
    const socket = mockSocketRegistry.at(-1)!;

    act(() => {
      socket.__trigger('gps.position.updated', {
        type: 'gps.position.updated',
        vehicleId: VEHICLE_UUID,
        latitude: 30.0626,
        longitude: 31.2467,
        speedKmh: 40,
        headingDeg: 90,
        locationFreshness: LocationFreshness.LIVE,
        source: GpsSource.MANUAL_DRIVER,
        manualZoneNameAr: 'محطة رمسيس',
        recordedAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
      });
    });

    await waitFor(() => {
      expect(screen.getByText('تحديث يدوي - السائق')).toBeInTheDocument();
      expect(container.querySelector('[data-telemetry-mode="MANUAL"]')).not.toBeNull();
    });

    act(() => {
      socket.__trigger('gps.freshness.changed', {
        type: 'gps.freshness.changed',
        vehicleId: VEHICLE_UUID,
        previousFreshness: LocationFreshness.LIVE,
        nextFreshness: LocationFreshness.UNKNOWN,
        lastGpsRecordedAt: null,
        evaluatedAt: new Date().toISOString(),
      });
    });

    await waitFor(() => {
      expect(screen.getByText('غير محدد الموقع')).toBeInTheDocument();
      expect(container.querySelector('[data-telemetry-mode="UNPINNED"]')).not.toBeNull();
    });
  });
});
