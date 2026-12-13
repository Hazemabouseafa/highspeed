import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  BOOKING_STATUS_META,
  BookingStatus,
  BookingType,
  CAIRO_HUB_PRESETS,
  GpsSource,
  LocationFreshness,
  PAYMENT_STATUS_META,
  PaymentMethod,
  PaymentStatus,
  TelemetryMode,
  TRIP_REQUEST_STATUS_META,
  TRIP_STATUS_META,
  TripKind,
  TripRequestStatus,
  TripStatus,
  UserRole,
} from '@smart-fleet/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomePage from '../src/app/page';
import BookPage from '../src/app/book/page';
import TripsPage from '../src/app/trips/page';
import BookingsPage from '../src/app/bookings/page';
import BookingDetailPage from '../src/app/bookings/[id]/page';
import PaymentReturnPage from '../src/app/bookings/[id]/payment-return/page';
import { TripResultsList } from '../src/components/customer/TripResultsList';
import { FreshnessBadge } from '../src/components/primitives/FreshnessBadge';
import { clearAccessToken, setAccessToken } from '../src/lib/api-client';
import { AuthProvider } from '../src/lib/auth-context';
import {
  isBookableMatchingCandidate,
  type CustomerBookingDetailDto,
  type MatchingPublicCandidateDto,
} from '../src/lib/customer-api';

const pushMock = vi.fn();
const replaceMock = vi.fn();
let mockPathname = '/';
let mockSearchParamsString = '';
let mockRouteParams: Record<string, string> = {};

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
    prefetch: vi.fn(),
  }),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(mockSearchParamsString),
  useParams: () => mockRouteParams,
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

const ROUTE_UUID = '11111111-1111-4111-8111-111111111111';
const TRIP_OPEN_UUID = '22222222-2222-4222-8222-222222222222';
const TRIP_FULL_UUID = '33333333-3333-4333-8333-333333333333';
const STOP_1_UUID = '44444444-4444-4444-8444-444444444441';
const STOP_2_UUID = '44444444-4444-4444-8444-444444444442';
const BOOKING_UUID = '55555555-5555-4555-8555-555555555555';
const REQUEST_UUID = '66666666-6666-4666-8666-666666666666';
const PAYMENT_UUID = '77777777-7777-4777-8777-777777777777';
const VEHICLE_LIVE_UUID = '88888888-8888-4888-8888-888888888881';
const VEHICLE_OFFLINE_UUID = '88888888-8888-4888-8888-888888888882';

const SAMPLE_CUSTOMER = {
  id: 'cust-101',
  email: 'sara@example.com',
  phone: '+201012345678',
  fullName: 'سارة محمود',
  primaryRole: UserRole.CUSTOMER,
  status: 'ACTIVE' as const,
  preferredLocale: 'ar',
  driverId: null,
  permissions: [
    'profile:read',
    'bookings:create',
    'bookings:read_own',
    'trip_requests:create',
    'trip_requests:read_own',
    'payments:initiate',
    'payments:read_own',
  ],
};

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

const SAMPLE_ROUTES = [
  {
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
        id: STOP_1_UUID,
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
        id: STOP_2_UUID,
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
  },
];

const SAMPLE_TRIPS = [
  {
    id: TRIP_OPEN_UUID,
    tripKind: TripKind.FIXED_ROUTE,
    status: TripStatus.SCHEDULED,
    routeId: ROUTE_UUID,
    originNameAr: 'المعادي',
    originLat: 29.9602,
    originLng: 31.2569,
    destinationNameAr: 'التجمع الخامس',
    destinationLat: 30.0074,
    destinationLng: 31.4913,
    scheduledDepartureAt: '2026-12-10T08:00:00.000Z',
    scheduledArrivalAt: '2026-12-10T08:35:00.000Z',
    totalSeatCapacity: 14,
    availableSeats: 14,
    seatPrice: '85.00',
    fullVehiclePrice: '720.00',
    allowSeatBooking: true,
    allowFullVehicleBooking: true,
    route: {
      id: ROUTE_UUID,
      code: 'CAIRO-MAADI-NC5',
      nameAr: 'المعادي — التجمع الخامس',
      nameEn: 'Maadi - 5th Settlement',
      estimatedDurationMinutes: 35,
    },
  },
  {
    id: TRIP_FULL_UUID,
    tripKind: TripKind.FIXED_ROUTE,
    status: TripStatus.SCHEDULED,
    routeId: ROUTE_UUID,
    originNameAr: 'المعادي (مكتملة)',
    originLat: 29.9602,
    originLng: 31.2569,
    destinationNameAr: 'التجمع الخامس (مكتملة)',
    destinationLat: 30.0074,
    destinationLng: 31.4913,
    scheduledDepartureAt: '2026-12-10T10:00:00.000Z',
    scheduledArrivalAt: '2026-12-10T10:35:00.000Z',
    totalSeatCapacity: 14,
    availableSeats: 0,
    seatPrice: '85.00',
    fullVehiclePrice: '720.00',
    allowSeatBooking: true,
    allowFullVehicleBooking: true,
    route: {
      id: ROUTE_UUID,
      code: 'CAIRO-MAADI-NC5',
      nameAr: 'المعادي — التجمع الخامس',
      nameEn: 'Maadi - 5th Settlement',
      estimatedDurationMinutes: 35,
    },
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

describe('Task 5.2 — Public Landing & Customer Mobile-First Portal', () => {
  beforeEach(() => {
    clearAccessToken();
    document.cookie = 'sf_csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    localStorage.clear();
    sessionStorage.clear();
    pushMock.mockReset();
    replaceMock.mockReset();
    mockPathname = '/';
    mockSearchParamsString = '';
    mockRouteParams = {};
    mockSocketRegistry.length = 0;
    setupNativeDialogPolyfill();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearAccessToken();
  });

  it('renders / landing with hydrated branding, live routes and trips, interactive Cairo corridor & fleet tiers, and discreet footer staff links without slop', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse(SAMPLE_BRANDING);
      }
      if (url.includes('/routes')) {
        return jsonResponse({ items: SAMPLE_ROUTES, total: 1, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/trips')) {
        return jsonResponse({ items: SAMPLE_TRIPS, total: 2, page: 1, limit: 20, totalPages: 1 });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <HomePage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('شركة دلتا للنقل الذكي').length).toBeGreaterThanOrEqual(1);
    });

    // Hydrates live trips in the dark timetable runway with direct book link for open trip and full status for 0-seat trip
    await waitFor(() => {
      const runway = container.querySelector('#fixed-routes-runway');
      expect(runway).not.toBeNull();
      expect(
        within(runway as HTMLElement).getAllByText('المعادي — التجمع الخامس').length,
      ).toBeGreaterThanOrEqual(1);
      const bookLinks = within(runway as HTMLElement).getAllByRole('link', { name: /احجز/ });
      expect(bookLinks).toHaveLength(1);
      expect(bookLinks[0]).toHaveAttribute(
        'href',
        expect.stringContaining('/book?mode=FIXED_ROUTE'),
      );
      expect(within(runway as HTMLElement).getByText('مكتملة المقاعد')).toBeInTheDocument();
    });

    // Header has clean customer links & login without direct /admin or /driver competing in hero/header
    const header = container.querySelector('header') as HTMLElement;
    expect(header).not.toBeNull();
    const headerHrefs = Array.from(header.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(headerHrefs).toEqual(expect.arrayContaining(['/trips', '/book', '/bookings', '/login']));
    expect(headerHrefs).not.toContain('/admin');
    expect(headerHrefs).not.toContain('/driver');

    // Discreet staff portal links in footer
    const footer = container.querySelector('footer') as HTMLElement;
    expect(footer).not.toBeNull();
    const footerHrefs = Array.from(footer.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(footerHrefs).toEqual(
      expect.arrayContaining(['/driver', '/login?redirect=%2Fadmin']),
    );
    expect(footer.textContent).toContain('care@deltafleet.eg');

    // Zero exclamation marks, hype words, emojis, or AI purple slop; uses High Speed logo palette
    expect(container.textContent).not.toContain('!');
    expect(container.textContent).not.toMatch(/ثوري|سحري|بلا حدود|بضغطة زر/);
    expect(container.innerHTML).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    expect(container.innerHTML).not.toMatch(/purple|animate-pulse/i);
    expect(container.innerHTML).toMatch(/#060E1B|#071426|#0B1F3A/i);
    expect(container.innerHTML).toMatch(/#1653A8|#38BDF8|#EA580C/i);

    // Selecting Cairo hub presets updates interactive corridor preview readout
    const ramsesCode = CAIRO_HUB_PRESETS[0]!.code.toLowerCase().replace(/_/g, '-');
    const sheikhZayedCode = CAIRO_HUB_PRESETS[4]!.code.toLowerCase().replace(/_/g, '-');
    fireEvent.change(screen.getByLabelText(/منطقة الانطلاق/), { target: { value: ramsesCode } });
    fireEvent.change(screen.getByLabelText(/منطقة الوصول/), { target: { value: sheikhZayedCode } });
    expect(container.querySelector('[data-corridor-pickup]')?.getAttribute('data-corridor-pickup')).toBe(
      ramsesCode,
    );
    expect(
      container.querySelector('[data-corridor-destination]')?.getAttribute('data-corridor-destination'),
    ).toBe(sheikhZayedCode);

    // Interactive vehicle tier tabs switch seating & payment specs
    const microbusTab = screen.getByRole('tab', { name: 'ميكروباص 14 راكب' });
    const minibusTab = screen.getByRole('tab', { name: 'ميني باص 28 راكب' });
    fireEvent.click(minibusTab);
    expect(minibusTab).toHaveAttribute('aria-selected', 'true');
    expect(microbusTab).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tabpanel')).toHaveTextContent(/28/);
    expect(screen.getByRole('tabpanel')).toHaveTextContent(/نقدي/);

    // Instant quick-search submits to /book with query params
    const searchRegion = container.querySelector('search');
    expect(searchRegion).not.toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: /حجز المركبة بالكامل/ }));
    const seatInput = screen.getByLabelText(/عدد المقاعد/);
    expect(seatInput).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /ابحث عن رحلة/ }));
    expect(pushMock).toHaveBeenCalledWith(expect.stringMatching(/^\/book\?/));
    expect(pushMock.mock.calls[0]?.[0]).toContain('bookingType=FULL_VEHICLE');
  });

  it('renders honest empty fixed-route timetable state on / when 0 scheduled trips exist and never fabricates placeholder departures', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse(SAMPLE_BRANDING);
      }
      if (url.includes('/routes')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/trips')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <HomePage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/تتم جدولة مواعيد الخطوط حاليًا من لوحة التشغيل/),
      ).toBeInTheDocument();
    });

    const runway = container.querySelector('#fixed-routes-runway') as HTMLElement;
    expect(runway).not.toBeNull();
    expect(runway.textContent).not.toContain('08:30');
    expect(runway.textContent).not.toContain('09:00');
    expect(
      within(runway).getByRole('link', { name: /طلب رحلة مرنة/ }),
    ).toHaveAttribute('href', '/book?mode=FLEXIBLE_TRIP');
  });

  it('supports Mainframe-inspired hero interactions on /: mouse-scrub canvas, typewriter line, 400ms pill reveal, copy contact pill, and mobile menu overlay', async () => {
    vi.useFakeTimers();
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse(SAMPLE_BRANDING);
      }
      return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <HomePage />
      </AuthProvider>,
    );

    // 1. Mouse-scrubbed background canvas present + responds to horizontal mouse movement & pause toggle
    const scrubCanvas = container.querySelector('[data-testid="hero-scrub-canvas"]') as HTMLElement;
    expect(scrubCanvas).not.toBeNull();
    const initialTime = Number(scrubCanvas.getAttribute('data-scrub-time') ?? '0');
    fireEvent.mouseMove(window, { clientX: 100 });
    fireEvent.mouseMove(window, { clientX: 420 });
    expect(Number(scrubCanvas.getAttribute('data-scrub-time'))).not.toBe(initialTime);

    const motionToggleBtn = screen.getByRole('button', { name: /إيقاف حركة الخلفية|تشغيل حركة الخلفية/ });
    expect(scrubCanvas.getAttribute('data-scrub-paused')).toBe('false');
    fireEvent.click(motionToggleBtn);
    expect(scrubCanvas.getAttribute('data-scrub-paused')).toBe('true');

    // 2. Action pill container reveals independently after 400ms before typewriter finishes
    const pillsGroup = container.querySelector('[data-testid="hero-action-pills"]') as HTMLElement;
    expect(pillsGroup).not.toBeNull();
    expect(pillsGroup.getAttribute('data-revealed')).toBe('false');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(pillsGroup.getAttribute('data-revealed')).toBe('true');

    // 3. Typewriter hook streams characters with blinking caret and clears caret upon completion
    const typewriterEl = container.querySelector('[data-testid="hero-typewriter-text"]') as HTMLElement;
    expect(typewriterEl).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(container.querySelector('[data-testid="hero-typewriter-cursor"]')).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(container.querySelector('[data-testid="hero-typewriter-cursor"]')).toBeNull();
    expect(typewriterEl.textContent?.length).toBeGreaterThan(25);

    // 4. Copyable contact pill writes branding contactEmail cleanly and announces copy state
    const copyPill = screen.getByRole('button', { name: /care@deltafleet\.eg/ });
    await act(async () => {
      fireEvent.click(copyPill);
      await Promise.resolve();
    });
    expect(writeTextMock).toHaveBeenCalledWith('care@deltafleet.eg');
    expect(screen.getByText(/تم النسخ/)).toBeInTheDocument();

    // 5. Mobile hamburger toggles overlay and closes on Escape
    const hamburgerBtn = screen.getByRole('button', { name: /فتح القائمة/ });
    expect(hamburgerBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(hamburgerBtn);
    expect(hamburgerBtn).toHaveAttribute('aria-expanded', 'true');
    const overlay = container.querySelector('#landing-mobile-overlay') as HTMLElement;
    expect(overlay).not.toBeNull();
    expect(overlay.getAttribute('data-open')).toBe('true');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(overlay.getAttribute('data-open')).toBe('false');
    expect(hamburgerBtn).toHaveAttribute('aria-expanded', 'false');

    vi.useRealTimers();
  });

  it('evaluates isBookableMatchingCandidate accurately for manual pins, unpinned manual dispatch, unassigned fixed trips, and CAPACITY_FULL guards', () => {
    const baseCandidate: MatchingPublicCandidateDto = {
      vehicleId: VEHICLE_LIVE_UUID,
      tripId: null,
      tripKind: TripKind.FLEXIBLE_TRIP,
      tripStatus: null,
      scheduledDepartureAt: null,
      route: null,
      vehicle: { make: 'Toyota', model: 'HiAce', vehicleType: 'MICROBUS', seatCapacity: 14 },
      eligible: true,
      exclusionReasons: [],
      score: 0.88,
      pickupDistanceMeters: 500,
      detourMeters: 0,
      etaMinutes: 10,
      etaSource: 'ESTIMATED_FALLBACK',
      corridorAlignmentScore: 0.9,
      availableSeats: 14,
      quotedPriceEgp: '150.00',
      locationFreshness: LocationFreshness.LIVE,
      lastGpsRecordedAt: new Date().toISOString(),
    };

    // 1. MANUAL_ADMIN / MANUAL_DRIVER pinned candidates are bookable
    expect(
      isBookableMatchingCandidate({
        ...baseCandidate,
        positionSource: GpsSource.MANUAL_ADMIN,
        telemetryMode: TelemetryMode.MANUAL,
        bookingPolicy: { canBook: true },
      }),
    ).toBe(true);
    expect(
      isBookableMatchingCandidate({
        ...baseCandidate,
        positionSource: GpsSource.MANUAL_DRIVER,
        telemetryMode: TelemetryMode.MANUAL,
        bookingPolicy: { canBook: true },
      }),
    ).toBe(true);

    // 2. City-wide unpinned manual dispatch candidate (UNKNOWN freshness, ESTIMATED_FALLBACK, null ETA) is NOT blocked client-side
    expect(
      isBookableMatchingCandidate({
        ...baseCandidate,
        locationFreshness: LocationFreshness.UNKNOWN,
        positionSource: null,
        telemetryMode: TelemetryMode.UNPINNED,
        pickupDistanceMeters: null,
        etaMinutes: null,
        etaSource: 'ESTIMATED_FALLBACK',
        lastGpsRecordedAt: null,
        bookingPolicy: { canBook: true },
      }),
    ).toBe(true);
    expect(
      isBookableMatchingCandidate({
        ...baseCandidate,
        locationFreshness: LocationFreshness.UNKNOWN,
        positionSource: null,
        telemetryMode: TelemetryMode.MANUAL,
        pickupDistanceMeters: null,
        etaMinutes: null,
        etaSource: 'ESTIMATED_FALLBACK',
        lastGpsRecordedAt: null,
        bookingPolicy: { canBook: true },
      }),
    ).toBe(true);

    // 3. Unassigned SCHEDULED fixed-route trip (vehicleId = null, UNKNOWN freshness) is bookable
    expect(
      isBookableMatchingCandidate({
        ...baseCandidate,
        vehicleId: null,
        tripId: TRIP_OPEN_UUID,
        tripKind: TripKind.FIXED_ROUTE,
        tripStatus: TripStatus.SCHEDULED,
        vehicle: null,
        locationFreshness: LocationFreshness.UNKNOWN,
        telemetryMode: TelemetryMode.UNPINNED,
        etaMinutes: null,
        availableSeats: 14,
        bookingPolicy: { canBook: true },
      }),
    ).toBe(true);

    // 4. Blocks CAPACITY_FULL, eligible: false, and bookingPolicy.canBook: false
    expect(
      isBookableMatchingCandidate({
        ...baseCandidate,
        eligible: false,
        exclusionReasons: ['CAPACITY_FULL'],
        availableSeats: 0,
      }),
    ).toBe(false);
    expect(
      isBookableMatchingCandidate({
        ...baseCandidate,
        eligible: true,
        exclusionReasons: ['CAPACITY_FULL'],
      }),
    ).toBe(false);
    expect(
      isBookableMatchingCandidate({
        ...baseCandidate,
        eligible: true,
        bookingPolicy: { canBook: false },
      }),
    ).toBe(false);
  });

  it('renders honest manual dispatch labels in TripResultsList and prioritizes UNKNOWN/UNPINNED in FreshnessBadge', () => {
    const manualPinnedCandidate: MatchingPublicCandidateDto = {
      vehicleId: VEHICLE_LIVE_UUID,
      tripId: null,
      tripKind: TripKind.FLEXIBLE_TRIP,
      tripStatus: null,
      scheduledDepartureAt: null,
      route: null,
      vehicle: { make: 'Toyota', model: 'HiAce', vehicleType: 'MICROBUS', seatCapacity: 14 },
      eligible: true,
      exclusionReasons: [],
      score: 0.9,
      pickupDistanceMeters: 800,
      detourMeters: 0,
      etaMinutes: 12,
      etaSource: 'ESTIMATED_FALLBACK',
      corridorAlignmentScore: 0.92,
      availableSeats: 14,
      quotedPriceEgp: '180.00',
      locationFreshness: LocationFreshness.LIVE,
      positionSource: GpsSource.MANUAL_DRIVER,
      manualZoneNameAr: 'محطة رمسيس',
      telemetryMode: TelemetryMode.MANUAL,
      lastGpsRecordedAt: new Date(Date.now() - 60_000).toISOString(),
    };

    const unpinnedManualCandidate: MatchingPublicCandidateDto = {
      ...manualPinnedCandidate,
      vehicleId: VEHICLE_OFFLINE_UUID,
      vehicle: { make: 'Nissan', model: 'Urvan', vehicleType: 'MICROBUS', seatCapacity: 14 },
      locationFreshness: LocationFreshness.UNKNOWN,
      positionSource: null,
      manualZoneNameAr: null,
      telemetryMode: TelemetryMode.UNPINNED,
      pickupDistanceMeters: null,
      etaMinutes: null,
      etaSource: 'ESTIMATED_FALLBACK',
      lastGpsRecordedAt: null,
    };

    render(
      <div>
        <TripResultsList
          tripKind={TripKind.FLEXIBLE_TRIP}
          bookingType={BookingType.SEAT}
          seatCount={1}
          loading={false}
          error={null}
          trips={[]}
          matchingCandidates={[manualPinnedCandidate, unpinnedManualCandidate]}
          selectedTripId={null}
          onSelectTrip={vi.fn()}
          onRetry={vi.fn()}
          onSwitchToFlexible={vi.fn()}
        />
        <div data-testid="cleared-pin-badge">
          <FreshnessBadge
            freshness={LocationFreshness.UNKNOWN}
            positionSource={GpsSource.MANUAL_ADMIN}
            telemetryMode={TelemetryMode.UNPINNED}
            recordedAt={null}
          />
        </div>
      </div>,
    );

    expect(screen.getAllByText(/جاهز للإسناد اليدوي/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('تحديث يدوي - السائق')).toBeInTheDocument();
    expect(screen.getByText('محطة رمسيس')).toBeInTheDocument();
    expect(screen.getByText(/يحدد وقت الوصول بعد تأكيد السائق/)).toBeInTheDocument();
    expect(screen.queryByText(/تتبع GPS مباشر/)).not.toBeInTheDocument();

    // Unpinned cleared state NEVER renders stale MANUAL_ADMIN label
    const clearedBadge = screen.getByTestId('cleared-pin-badge');
    expect(within(clearedBadge).getByText('غير محدد الموقع')).toBeInTheDocument();
    expect(within(clearedBadge).queryByText(/تحديث يدوي/)).not.toBeInTheDocument();
  });

  it('renders /book and /trips with manual & opt-in geolocation, disables seatCount on FULL_VEHICLE, and excludes unavailable/offline options', async () => {
    const getCurrentPositionMock = vi.fn((success: PositionCallback) => {
      success({
        coords: {
          latitude: 30.0444,
          longitude: 31.2357,
          accuracy: 10,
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

    const recentGpsIso = new Date(Date.now() - 25_000).toISOString();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse(SAMPLE_BRANDING);
      }
      if (url.includes('/routes')) {
        return jsonResponse({ items: SAMPLE_ROUTES, total: 1, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/trips')) {
        return jsonResponse({ items: SAMPLE_TRIPS, total: 2, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.endsWith('/matching/search')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        expect(body.includeExcluded).toBe(false);
        return jsonResponse({
          etaSource: 'ESTIMATED_FALLBACK',
          degradedMode: true,
          degradedReason: 'MAPS_KEY_MISSING',
          generatedAtUtc: new Date().toISOString(),
          totalCandidates: 2,
          eligibleCount: 1,
          excludedCount: 1,
          results: [
            {
              vehicleId: VEHICLE_LIVE_UUID,
              tripId: TRIP_OPEN_UUID,
              tripKind: TripKind.FIXED_ROUTE,
              tripStatus: TripStatus.SCHEDULED,
              scheduledDepartureAt: '2026-12-10T08:00:00.000Z',
              route: SAMPLE_ROUTES[0],
              vehicle: { make: 'Toyota', model: 'HiAce', vehicleType: 'MICROBUS', seatCapacity: 14 },
              eligible: true,
              exclusionReasons: [],
              score: 0.91,
              pickupDistanceMeters: 400,
              detourMeters: 200,
              etaMinutes: 11,
              etaSource: 'ESTIMATED_FALLBACK',
              corridorAlignmentScore: 0.95,
              availableSeats: 14,
              quotedPriceEgp: '85.00',
              locationFreshness: LocationFreshness.LIVE,
              lastGpsRecordedAt: recentGpsIso,
            },
            {
              vehicleId: VEHICLE_OFFLINE_UUID,
              tripId: null,
              tripKind: TripKind.FLEXIBLE_TRIP,
              tripStatus: null,
              scheduledDepartureAt: null,
              route: null,
              vehicle: { make: 'KingLong', model: 'Van', vehicleType: 'VAN', seatCapacity: 10 },
              eligible: false,
              exclusionReasons: ['GPS_OFFLINE'],
              score: 0.2,
              pickupDistanceMeters: 900,
              detourMeters: 150,
              etaMinutes: 14,
              etaSource: 'ESTIMATED_FALLBACK',
              corridorAlignmentScore: 0.88,
              availableSeats: 10,
              quotedPriceEgp: '190.00',
              locationFreshness: LocationFreshness.OFFLINE,
              lastGpsRecordedAt: null,
            },
          ],
        });
      }
      if (url.endsWith('/bookings/quote')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({
          pricingSource: 'FIXED_TRIP',
          pricingRuleId: null,
          tripId: body.tripId ?? null,
          tripKind: TripKind.FIXED_ROUTE,
          bookingType: body.bookingType,
          seatCount: body.bookingType === 'FULL_VEHICLE' ? 14 : (body.seatCount ?? 1),
          unitPrice: body.bookingType === 'FULL_VEHICLE' ? '720.00' : '85.00',
          totalAmount: body.bookingType === 'FULL_VEHICLE' ? '720.00' : '85.00',
          currency: 'EGP',
          availableSeats: 14,
          distanceKm: null,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    mockPathname = '/book';
    render(
      <AuthProvider>
        <BookPage />
      </AuthProvider>,
    );

    // Crucial privacy guard: geolocation MUST NOT be prompted on mount
    await waitFor(() => {
      const resultsList = screen.getByRole('list', { name: /الرحلات الثابتة المتاحة/ });
      expect(within(resultsList).getByText('المعادي — التجمع الخامس')).toBeInTheDocument();
    });
    expect(getCurrentPositionMock).not.toHaveBeenCalled();

    // Unavailable/full trip (availableSeats = 0) and offline candidate MUST NOT be rendered as bookable
    expect(screen.queryByText(/المعادي \(مكتملة\)/)).not.toBeInTheDocument();
    expect(screen.queryByText(/KingLong/)).not.toBeInTheDocument();

    // Freshness badge + fallback ETA indicator are rendered for eligible candidate
    expect(screen.getByText('مباشر')).toBeInTheDocument();
    expect(screen.getByText(/تقديري/)).toBeInTheDocument();

    // Explicit geolocation button triggers navigator.geolocation ONLY on user click
    const geoButton = screen.getByRole('button', { name: /استخدام موقعي الحالي/ });
    expect(geoButton.className).toContain('min-h-[44px]');
    fireEvent.click(geoButton);
    expect(getCurrentPositionMock).toHaveBeenCalledTimes(1);

    // BottomSheet + Map/List toggle exist
    expect(screen.getByTestId('bottom-sheet')).toBeInTheDocument();
    const listToggleBtn = screen.getByRole('button', { name: /عرض القائمة|القائمة/ });
    fireEvent.click(listToggleBtn);

    // Toggling SEAT -> FULL_VEHICLE disables seatCount stepper/input
    const fullVehicleRadio = screen.getByRole('radio', { name: /حجز المركبة بالكامل/ });
    fireEvent.click(fullVehicleRadio);
    expect(screen.getByTestId('seat-count-input')).toBeDisabled();
    expect(screen.getByRole('button', { name: /زيادة عدد المقاعد/ })).toBeDisabled();

    // Unauthenticated submit preserves draft in sessionStorage and redirects to /login
    fireEvent.click(screen.getByRole('button', { name: /متابعة وتسجيل الدخول للحجز/ }));
    expect(pushMock).toHaveBeenCalledWith('/login?redirect=%2Fbook');
    expect(sessionStorage.getItem('sf_draft:customer-booking')).toContain('FULL_VEHICLE');

    // /trips route also renders cleanly
    mockPathname = '/trips';
    const { unmount } = render(
      <AuthProvider>
        <TripsPage />
      </AuthProvider>,
    );
    await waitFor(() => {
      expect(screen.getAllByTestId('fleet-map-canvas').length).toBeGreaterThanOrEqual(1);
    });
    unmount();
  });

  it('submits fixed CASH (auto-confirm) vs ONLINE (PENDING hold) bookings with Idempotency-Key and omits client price/status', async () => {
    setAccessToken('customer_jwt_token');

    const bookingPayloads: Array<{ headers: Headers; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse(SAMPLE_BRANDING);
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ user: SAMPLE_CUSTOMER });
      }
      if (url.includes('/routes')) {
        return jsonResponse({ items: SAMPLE_ROUTES, total: 1, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/trips')) {
        return jsonResponse({ items: SAMPLE_TRIPS, total: 2, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.endsWith('/matching/search')) {
        return jsonResponse({
          etaSource: 'GOOGLE_ROUTES',
          degradedMode: false,
          degradedReason: null,
          generatedAtUtc: new Date().toISOString(),
          totalCandidates: 0,
          eligibleCount: 0,
          excludedCount: 0,
          results: [],
        });
      }
      if (url.endsWith('/bookings/quote')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({
          pricingSource: 'FIXED_TRIP',
          pricingRuleId: null,
          tripId: body.tripId,
          tripKind: TripKind.FIXED_ROUTE,
          bookingType: body.bookingType,
          seatCount: body.seatCount ?? 14,
          unitPrice: '85.00',
          totalAmount: body.seatCount === 2 ? '170.00' : '85.00',
          currency: 'EGP',
          availableSeats: 14,
          distanceKm: null,
        });
      }
      if (url.endsWith('/bookings') && init?.method === 'POST') {
        const headers = new Headers(init.headers);
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        bookingPayloads.push({ headers, body });

        const isCash = body.paymentMethod === 'CASH';
        return jsonResponse(
          {
            id: BOOKING_UUID,
            bookingCode: 'SF-AA11BB22CC',
            customerId: SAMPLE_CUSTOMER.id,
            tripId: TRIP_OPEN_UUID,
            tripRequestId: null,
            bookingType: body.bookingType,
            status: isCash ? BookingStatus.CONFIRMED : BookingStatus.PENDING,
            paymentMethod: body.paymentMethod,
            paymentStatus: PaymentStatus.UNPAID,
            seatCount: body.seatCount ?? 14,
            unitPrice: '85.00',
            totalAmount: '170.00',
            currency: 'EGP',
            pickupStopId: body.pickupStopId ?? null,
            dropoffStopId: body.dropoffStopId ?? null,
            pickupAddress: 'محطة المعادي',
            dropoffAddress: 'محطة التسعين التجمع الخامس',
            notes: null,
            holdExpiresAt: isCash ? null : new Date(Date.now() + 600_000).toISOString(),
            confirmedAt: isCash ? new Date().toISOString() : null,
            cancelledAt: null,
            cancellationReason: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            seatNumbers: [1, 2],
            trip: null,
            pickupStop: null,
            dropoffStop: null,
            vehicleAllocation: null,
            statusHistory: [],
            cancellationQuote: null,
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    mockPathname = '/book';
    render(
      <AuthProvider>
        <BookPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      const resultsList = screen.getByRole('list', { name: /الرحلات الثابتة المتاحة/ });
      expect(within(resultsList).getByText('المعادي — التجمع الخامس')).toBeInTheDocument();
    });

    // Increase seats to 2
    fireEvent.click(screen.getByRole('button', { name: /زيادة عدد المقاعد/ }));

    // Select CASH and submit -> auto-confirmed CONFIRMED booking
    fireEvent.click(screen.getByRole('radio', { name: /نقداً عند الصعود/ }));
    fireEvent.click(screen.getByRole('button', { name: /تأكيد الحجز/ }));

    await waitFor(() => {
      expect(bookingPayloads).toHaveLength(1);
    });
    expect(bookingPayloads[0]!.headers.get('Idempotency-Key')).toMatch(/^[a-z0-9-]{8,}$/i);
    expect(bookingPayloads[0]!.body).toMatchObject({
      tripId: TRIP_OPEN_UUID,
      bookingType: BookingType.SEAT,
      seatCount: 2,
      paymentMethod: PaymentMethod.CASH,
    });
    expect(bookingPayloads[0]!.body).not.toHaveProperty('totalAmount');
    expect(bookingPayloads[0]!.body).not.toHaveProperty('status');
    expect(pushMock).toHaveBeenCalledWith(`/bookings/${BOOKING_UUID}`);

    // Switch to ONLINE + FULL_VEHICLE and submit -> PENDING hold routing to payment tab, omitting seatCount
    pushMock.mockReset();
    fireEvent.click(screen.getByRole('radio', { name: /حجز المركبة بالكامل/ }));
    fireEvent.click(screen.getByRole('radio', { name: /الدفع الإلكتروني/ }));
    fireEvent.click(screen.getByRole('button', { name: /تأكيد الحجز/ }));

    await waitFor(() => {
      expect(bookingPayloads).toHaveLength(2);
    });
    expect(bookingPayloads[1]!.headers.get('Idempotency-Key')).not.toBe(
      bookingPayloads[0]!.headers.get('Idempotency-Key'),
    );
    expect(bookingPayloads[1]!.body.paymentMethod).toBe(PaymentMethod.ONLINE);
    expect(bookingPayloads[1]!.body.bookingType).toBe(BookingType.FULL_VEHICLE);
    expect(bookingPayloads[1]!.body).not.toHaveProperty('seatCount');
    expect(pushMock).toHaveBeenCalledWith(`/bookings/${BOOKING_UUID}?pay=1`);
  });

  it('creates flexible TripRequest omitting acceptedByDriverId and renders driver-redacted pending state', async () => {
    setAccessToken('customer_jwt_token');
    let capturedTripRequestBody: Record<string, unknown> | null = null;
    const matchingSearchBodies: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse(SAMPLE_BRANDING);
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ user: SAMPLE_CUSTOMER });
      }
      if (url.includes('/routes')) {
        return jsonResponse({ items: SAMPLE_ROUTES, total: 1, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/trips')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.endsWith('/matching/search')) {
        matchingSearchBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({
          etaSource: 'GOOGLE_ROUTES',
          degradedMode: false,
          degradedReason: null,
          generatedAtUtc: new Date().toISOString(),
          totalCandidates: 1,
          eligibleCount: 1,
          excludedCount: 0,
          results: [
            {
              vehicleId: VEHICLE_LIVE_UUID,
              tripId: null,
              tripKind: TripKind.FLEXIBLE_TRIP,
              tripStatus: null,
              scheduledDepartureAt: null,
              route: null,
              vehicle: { make: 'Hyundai', model: 'H1', vehicleType: 'VAN', seatCapacity: 8 },
              eligible: true,
              exclusionReasons: [],
              score: 0.94,
              pickupDistanceMeters: 550,
              detourMeters: 100,
              etaMinutes: 7,
              etaSource: 'GOOGLE_ROUTES',
              corridorAlignmentScore: 0.96,
              availableSeats: 8,
              quotedPriceEgp: '180.00',
              locationFreshness: LocationFreshness.LIVE,
              lastGpsRecordedAt: new Date(Date.now() - 12_000).toISOString(),
            },
          ],
        });
      }
      if (url.endsWith('/bookings/quote')) {
        return jsonResponse({
          pricingSource: 'PRICING_RULE',
          pricingRuleId: 'rule-1',
          tripId: null,
          tripKind: TripKind.FLEXIBLE_TRIP,
          bookingType: BookingType.FULL_VEHICLE,
          seatCount: 1,
          unitPrice: '180.00',
          totalAmount: '180.00',
          currency: 'EGP',
          availableSeats: null,
          distanceKm: '18.50',
        });
      }
      if (url.endsWith('/trip-requests') && init?.method === 'POST') {
        capturedTripRequestBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse(
          {
            id: REQUEST_UUID,
            customerId: SAMPLE_CUSTOMER.id,
            bookingType: BookingType.FULL_VEHICLE,
            seatCount: 1,
            status: TripRequestStatus.OPEN,
            pickupAddress: String(capturedTripRequestBody.pickupAddress),
            pickupLat: 30.0444,
            pickupLng: 31.2357,
            destinationAddress: String(capturedTripRequestBody.destinationAddress),
            destinationLat: 30.0074,
            destinationLng: 31.4913,
            requestedPickupAt: new Date().toISOString(),
            preferredPaymentMethod: PaymentMethod.CASH,
            quotedPrice: '180.00',
            currency: 'EGP',
            notes: null,
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
            driverAssigned: false,
            acceptedAt: null,
            rejectionReason: null,
            tripId: null,
            booking: null,
            version: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            routeEstimate: {
              distanceMeters: 18500,
              distanceKm: '18.50',
              etaMinutes: 25,
              etaSource: 'GOOGLE_ROUTES',
              pricingSource: 'PRICING_RULE',
              pricingRuleId: 'rule-1',
            },
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    mockPathname = '/book';
    render(
      <AuthProvider>
        <BookPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /الرحلات المرنة/ })).toBeInTheDocument();
    });

    // Set fixed route filter first, then switch to FLEXIBLE_TRIP -> matching/search MUST omit routeId
    fireEvent.change(screen.getByLabelText(/تصفية حسب الخط/), { target: { value: ROUTE_UUID } });
    fireEvent.click(screen.getByRole('tab', { name: /الرحلات المرنة/ }));
    fireEvent.click(screen.getByRole('radio', { name: /حجز المركبة بالكامل/ }));

    await waitFor(() => {
      expect(screen.getByText(/Hyundai/)).toBeInTheDocument();
    });
    const flexibleSearchCall = matchingSearchBodies.find(
      (b) => b.tripKind === TripKind.FLEXIBLE_TRIP,
    );
    expect(flexibleSearchCall).toBeDefined();
    expect(flexibleSearchCall).not.toHaveProperty('routeId');
    expect(flexibleSearchCall).not.toHaveProperty('departureDate');

    fireEvent.change(screen.getByLabelText(/عنوان نقطة الانطلاق/), {
      target: { value: 'ميدان التحرير، وسط البلد' },
    });
    fireEvent.change(screen.getByLabelText(/عنوان الوجهة/), {
      target: { value: 'التجمع الخامس، شارع التسعين' },
    });

    fireEvent.click(screen.getByRole('button', { name: /إرسال طلب الرحلة المرنة/ }));

    await waitFor(() => {
      expect(capturedTripRequestBody).not.toBeNull();
    });

    expect(capturedTripRequestBody).not.toHaveProperty('acceptedByDriverId');
    expect(capturedTripRequestBody).not.toHaveProperty('driverId');
    expect(capturedTripRequestBody).not.toHaveProperty('quotedPrice');
    expect(capturedTripRequestBody).not.toHaveProperty('status');
    expect(capturedTripRequestBody).toMatchObject({
      bookingType: BookingType.FULL_VEHICLE,
      pickupAddress: 'ميدان التحرير، وسط البلد',
      destinationAddress: 'التجمع الخامس، شارع التسعين',
    });

    await waitFor(() => {
      expect(screen.getByText(TRIP_REQUEST_STATUS_META.OPEN.labelAr)).toBeInTheDocument();
    });
  });

  it('renders /bookings with visually distinct BookingStatus, PaymentStatus, and TripStatus badges', async () => {
    setAccessToken('customer_jwt_token');

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse(SAMPLE_BRANDING);
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ user: SAMPLE_CUSTOMER });
      }
      if (url.includes('/bookings/me')) {
        return jsonResponse({
          items: [
            {
              id: BOOKING_UUID,
              bookingCode: 'SF-9012ABCD',
              customerId: SAMPLE_CUSTOMER.id,
              tripId: TRIP_OPEN_UUID,
              tripRequestId: null,
              bookingType: BookingType.SEAT,
              status: BookingStatus.CONFIRMED,
              paymentMethod: PaymentMethod.CASH,
              paymentStatus: PaymentStatus.UNPAID,
              seatCount: 2,
              unitPrice: '85.00',
              totalAmount: '170.00',
              currency: 'EGP',
              pickupStopId: STOP_1_UUID,
              dropoffStopId: STOP_2_UUID,
              pickupAddress: 'محطة المعادي',
              dropoffAddress: 'محطة التسعين التجمع الخامس',
              notes: null,
              holdExpiresAt: null,
              confirmedAt: new Date().toISOString(),
              cancelledAt: null,
              cancellationReason: null,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              seatNumbers: [1, 2],
              trip: {
                id: TRIP_OPEN_UUID,
                tripKind: TripKind.FIXED_ROUTE,
                status: TripStatus.READY,
                routeId: ROUTE_UUID,
                originNameAr: 'المعادي',
                originLat: 29.9602,
                originLng: 31.2569,
                destinationNameAr: 'التجمع الخامس',
                destinationLat: 30.0074,
                destinationLng: 31.4913,
                scheduledDepartureAt: '2026-12-10T08:00:00.000Z',
                scheduledArrivalAt: '2026-12-10T08:35:00.000Z',
                totalSeatCapacity: 14,
                bookedSeatsCount: 2,
                availableSeats: 12,
                route: SAMPLE_ROUTES[0],
              },
            },
          ],
          total: 1,
          page: 1,
          limit: 20,
          totalPages: 1,
        });
      }
      if (url.includes('/trip-requests/me')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    mockPathname = '/bookings';
    const { container } = render(
      <AuthProvider>
        <BookingsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('SF-9012ABCD')).toBeInTheDocument();
    });

    const bookingPill = container.querySelector('[data-status-domain="booking"]');
    const paymentPill = container.querySelector('[data-status-domain="payment"]');
    const tripPill = container.querySelector('[data-status-domain="trip"]');

    expect(bookingPill).toHaveTextContent(BOOKING_STATUS_META.CONFIRMED.labelAr);
    expect(paymentPill).toHaveTextContent(PAYMENT_STATUS_META.UNPAID.labelAr);
    expect(tripPill).toHaveTextContent(TRIP_STATUS_META.READY.labelAr);
  });

  it('enforces tracking privacy on /bookings/[id] until active trip status, handles 503 payment fallback + wallet confirm, and executes Cancel ConfirmDialog', async () => {
    setAccessToken('customer_jwt_token');
    mockPathname = `/bookings/${BOOKING_UUID}`;
    mockRouteParams = { id: BOOKING_UUID };

    let currentBooking: CustomerBookingDetailDto = {
      id: BOOKING_UUID,
      bookingCode: 'SF-LIVE1234',
      customerId: SAMPLE_CUSTOMER.id,
      tripId: TRIP_OPEN_UUID,
      tripRequestId: null,
      bookingType: BookingType.SEAT,
      status: BookingStatus.PENDING,
      paymentMethod: PaymentMethod.ONLINE,
      paymentStatus: PaymentStatus.UNPAID,
      seatCount: 1,
      unitPrice: '85.00',
      totalAmount: '85.00',
      currency: 'EGP',
      pickupStopId: STOP_1_UUID,
      dropoffStopId: STOP_2_UUID,
      pickupAddress: 'محطة المعادي',
      dropoffAddress: 'محطة التسعين التجمع الخامس',
      notes: null,
      holdExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      confirmedAt: null,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      seatNumbers: [3],
      trip: {
        id: TRIP_OPEN_UUID,
        tripKind: TripKind.FIXED_ROUTE,
        status: TripStatus.SCHEDULED,
        routeId: ROUTE_UUID,
        originNameAr: 'المعادي',
        originLat: 29.9602,
        originLng: 31.2569,
        destinationNameAr: 'التجمع الخامس',
        destinationLat: 30.0074,
        destinationLng: 31.4913,
        scheduledDepartureAt: '2026-12-10T08:00:00.000Z',
        scheduledArrivalAt: '2026-12-10T08:35:00.000Z',
        totalSeatCapacity: 14,
        bookedSeatsCount: 3,
        availableSeats: 11,
        route: SAMPLE_ROUTES[0]!,
      },
      pickupStop: SAMPLE_ROUTES[0]!.stops[0]!,
      dropoffStop: SAMPLE_ROUTES[0]!.stops[1]!,
      vehicleAllocation: null,
      statusHistory: [
        {
          id: 'hist-1',
          fromStatus: null,
          toStatus: BookingStatus.PENDING,
          actorRole: UserRole.CUSTOMER,
          reason: 'حجز مؤقت بانتظار إتمام الدفع الإلكتروني',
          createdAt: new Date().toISOString(),
        },
      ],
      cancellationQuote: {
        penaltyPercent: 0,
        penaltyEgp: '0.00',
        refundEligibleEgp: '85.00',
        policyHoursBeforeDeparture: 24,
      },
    };

    let paymentInitCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse(SAMPLE_BRANDING);
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ user: SAMPLE_CUSTOMER });
      }
      if (url.endsWith(`/bookings/${BOOKING_UUID}`) && (!init?.method || init.method === 'GET')) {
        return jsonResponse(currentBooking);
      }
      if (url.includes(`/bookings/${BOOKING_UUID}/payment-status`)) {
        return jsonResponse({
          bookingId: BOOKING_UUID,
          bookingCode: currentBooking.bookingCode,
          bookingStatus: currentBooking.status,
          paymentMethod: currentBooking.paymentMethod,
          paymentStatus: currentBooking.paymentStatus,
          totalAmount: '85.00',
          currency: 'EGP',
          holdExpiresAt: currentBooking.holdExpiresAt,
          confirmedAt: currentBooking.confirmedAt,
          latestPayment: null,
          payments: [],
        });
      }
      if (url.endsWith(`/bookings/${BOOKING_UUID}/payments`) && init?.method === 'POST') {
        paymentInitCalls += 1;
        if (paymentInitCalls === 1) {
          return jsonResponse(
            {
              statusCode: 503,
              errorCode: 'PAYMENT_PROVIDER_UNCONFIGURED',
              message: 'الدفع الإلكتروني غير مفعّل حالياً؛ يمكنك اختيار الدفع نقداً أو المحاولة لاحقاً',
            },
            503,
          );
        }
        return jsonResponse(
          {
            paymentId: PAYMENT_UUID,
            bookingId: BOOKING_UUID,
            merchantOrderId: 'SFP-SF-LIVE1234-1',
            providerKey: 'paymob_wallet',
            providerReference: 'REF-WALLET-77',
            amount: '85.00',
            currency: 'EGP',
            status: 'PENDING',
            nextAction: {
              type: 'DIRECT_WALLET_CONFIRM',
              providerReference: 'REF-WALLET-77',
              walletMsisdnMasked: '010****5678',
              walletNetwork: 'VODAFONE_CASH',
              requiresExplicitConfirm: true,
              confirmMethod: 'SERVER_CONFIRM_CALL',
              instructionsAr: 'يرجى تأكيد طلب المحفظة من تطبيق فودافون كاش ثم الضغط على تأكيد',
              instructionsEn: 'Confirm on wallet app',
              ttlSeconds: 300,
              expiresAtUtc: new Date(Date.now() + 300_000).toISOString(),
            },
          },
          201,
        );
      }
      if (url.endsWith(`/payments/${PAYMENT_UUID}/confirm`) && init?.method === 'POST') {
        currentBooking = {
          ...currentBooking,
          status: BookingStatus.CONFIRMED,
          paymentStatus: PaymentStatus.PAID,
          confirmedAt: new Date().toISOString(),
          holdExpiresAt: null,
        };
        return jsonResponse({
          payment: {
            id: PAYMENT_UUID,
            bookingId: BOOKING_UUID,
            merchantOrderId: 'SFP-SF-LIVE1234-1',
            method: PaymentMethod.ONLINE,
            providerKey: 'paymob_wallet',
            providerReference: 'REF-WALLET-77',
            status: PaymentStatus.PAID,
            amount: '85.00',
            refundedAmount: '0.00',
            currency: 'EGP',
            collectedByUserId: null,
            collectedAt: null,
            receiptReference: null,
            expiresAt: null,
            paidAt: new Date().toISOString(),
            metadata: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          bookingStatus: BookingStatus.CONFIRMED,
          bookingPaymentStatus: PaymentStatus.PAID,
        });
      }
      if (url.endsWith(`/bookings/${BOOKING_UUID}/cancel`) && init?.method === 'POST') {
        currentBooking = {
          ...currentBooking,
          status: BookingStatus.CANCELLED,
          cancelledAt: new Date().toISOString(),
          cancellationReason: 'تغيير الموعد',
        };
        return jsonResponse({
          booking: currentBooking,
          cancellation: currentBooking.cancellationQuote,
        });
      }
      if (url.endsWith('/realtime/snapshot')) {
        const isActiveBooking =
          currentBooking.status === BookingStatus.PENDING ||
          currentBooking.status === BookingStatus.CONFIRMED;
        return jsonResponse({
          role: UserRole.CUSTOMER,
          generatedAtUtc: new Date().toISOString(),
          bookings: isActiveBooking
            ? [
                {
                  bookingId: BOOKING_UUID,
                  bookingCode: currentBooking.bookingCode,
                  tripId: TRIP_OPEN_UUID,
                  bookingType: BookingType.SEAT,
                  status: currentBooking.status,
                  paymentMethod: currentBooking.paymentMethod,
                  paymentStatus: currentBooking.paymentStatus,
                  seatCount: currentBooking.seatCount,
                  totalAmount: currentBooking.totalAmount,
                  currency: currentBooking.currency,
                  holdExpiresAt: currentBooking.holdExpiresAt,
                  confirmedAt: currentBooking.confirmedAt,
                  createdAt: currentBooking.createdAt,
                },
              ]
            : [],
          trackedTrips: [],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <BookingDetailPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('SF-LIVE1234')).toBeInTheDocument();
    });

    // Separate status badges rendered
    expect(container.querySelector('[data-status-domain="booking"]')).toHaveTextContent(
      BOOKING_STATUS_META.PENDING.labelAr,
    );
    expect(container.querySelector('[data-status-domain="payment"]')).toHaveTextContent(
      PAYMENT_STATUS_META.UNPAID.labelAr,
    );
    expect(container.querySelector('[data-status-domain="trip"]')).toHaveTextContent(
      TRIP_STATUS_META.SCHEDULED.labelAr,
    );

    // Privacy invariant: NEVER show live GPS marker while trip is SCHEDULED or ACCEPTING_REQUESTS
    const socket = mockSocketRegistry.at(-1)!;
    act(() => {
      socket.__trigger('connect');
      socket.__trigger('gps.position.updated', {
        type: 'gps.position.updated',
        tripId: TRIP_OPEN_UUID,
        latitude: 30.01,
        longitude: 31.32,
        speedKmh: 45,
        headingDeg: 90,
        locationFreshness: LocationFreshness.LIVE,
        recordedAt: new Date().toISOString(),
      });
    });
    expect(container.querySelector('[data-freshness="LIVE"]')).toBeNull();

    act(() => {
      socket.__trigger('trip.status.updated', {
        tripId: TRIP_OPEN_UUID,
        status: TripStatus.ACCEPTING_REQUESTS,
        updatedAt: new Date().toISOString(),
      });
    });
    expect(container.querySelector('[data-freshness="LIVE"]')).toBeNull();

    // Once trip transitions to DRIVER_ASSIGNED / READY / IN_PROGRESS, GPS marker becomes visible
    act(() => {
      socket.__trigger('trip.status.updated', {
        tripId: TRIP_OPEN_UUID,
        status: TripStatus.IN_PROGRESS,
        updatedAt: new Date().toISOString(),
      });
    });

    await waitFor(() => {
      expect(container.querySelector('[data-freshness="LIVE"]')).not.toBeNull();
    });

    // Once trip transitions to COMPLETED or CANCELLED, marker MUST hide again
    act(() => {
      socket.__trigger('trip.status.updated', {
        tripId: TRIP_OPEN_UUID,
        status: TripStatus.COMPLETED,
        updatedAt: new Date().toISOString(),
      });
    });
    expect(container.querySelector('[data-freshness="LIVE"]')).toBeNull();

    act(() => {
      socket.__trigger('trip.status.updated', {
        tripId: TRIP_OPEN_UUID,
        status: TripStatus.IN_PROGRESS,
        updatedAt: new Date().toISOString(),
      });
    });
    await waitFor(() => {
      expect(container.querySelector('[data-freshness="LIVE"]')).not.toBeNull();
    });

    // 503 PAYMENT_PROVIDER_UNCONFIGURED fallback + retry to DIRECT_WALLET_CONFIRM
    fireEvent.click(screen.getByRole('button', { name: /بدء الدفع الإلكتروني/ }));

    await waitFor(() => {
      expect(screen.getByText(/التحويل إلى الدفع نقداً/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /إعادة المحاولة/ }));
    await waitFor(() => {
      expect(screen.getByText(/010\*\*\*\*5678/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /تأكيد الدفع عبر المحفظة/ }));
    await waitFor(() => {
      expect(container.querySelector('[data-status-domain="payment"]')).toHaveTextContent(
        PAYMENT_STATUS_META.PAID.labelAr,
      );
      expect(container.querySelector('[data-status-domain="booking"]')).toHaveTextContent(
        BOOKING_STATUS_META.CONFIRMED.labelAr,
      );
    });

    // Cancellation preview + native ConfirmDialog
    fireEvent.click(screen.getByRole('button', { name: /إلغاء الحجز/ }));
    const dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(dialog).not.toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/سبب الإلغاء/), {
      target: { value: 'تغيير الموعد' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /تأكيد الإلغاء/ }));

    await waitFor(() => {
      expect(container.querySelector('[data-status-domain="booking"]')).toHaveTextContent(
        BOOKING_STATUS_META.CANCELLED.labelAr,
      );
    });
    // Cancelled booking MUST NOT expose live vehicle GPS marker even if trip was IN_PROGRESS,
    // and MUST unsubscribe from trip telemetry room cleanly
    expect(container.querySelector('[data-freshness="LIVE"]')).toBeNull();
    await waitFor(() => {
      expect(socket.emit).toHaveBeenCalledWith(
        'unsubscribe:trip',
        { tripId: TRIP_OPEN_UUID },
        expect.any(Function),
      );
    });
  });

  it('renders HOSTED_LINK, REDIRECT, and CASH_COLLECTION_PENDING PaymentNextAction states accurately', async () => {
    setAccessToken('customer_jwt_token');
    mockPathname = `/bookings/${BOOKING_UUID}`;
    mockRouteParams = { id: BOOKING_UUID };

    const pendingBooking: CustomerBookingDetailDto = {
      id: BOOKING_UUID,
      bookingCode: 'SF-PAYACT1',
      customerId: SAMPLE_CUSTOMER.id,
      tripId: TRIP_OPEN_UUID,
      tripRequestId: null,
      bookingType: BookingType.SEAT,
      status: BookingStatus.PENDING,
      paymentMethod: PaymentMethod.ONLINE,
      paymentStatus: PaymentStatus.UNPAID,
      seatCount: 1,
      unitPrice: '85.00',
      totalAmount: '85.00',
      currency: 'EGP',
      pickupStopId: STOP_1_UUID,
      dropoffStopId: STOP_2_UUID,
      pickupAddress: 'محطة المعادي',
      dropoffAddress: 'محطة التسعين التجمع الخامس',
      notes: null,
      holdExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      confirmedAt: null,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      seatNumbers: [4],
      trip: {
        id: TRIP_OPEN_UUID,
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
        totalSeatCapacity: 14,
        bookedSeatsCount: 4,
        availableSeats: 10,
        route: SAMPLE_ROUTES[0]!,
      },
      pickupStop: SAMPLE_ROUTES[0]!.stops[0]!,
      dropoffStop: SAMPLE_ROUTES[0]!.stops[1]!,
      vehicleAllocation: null,
      statusHistory: [],
      cancellationQuote: null,
    };

    let attempt = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_CUSTOMER });
      if (url.endsWith(`/bookings/${BOOKING_UUID}`)) return jsonResponse(pendingBooking);
      if (url.includes(`/bookings/${BOOKING_UUID}/payment-status`)) {
        return jsonResponse({
          bookingId: BOOKING_UUID,
          bookingCode: pendingBooking.bookingCode,
          bookingStatus: pendingBooking.status,
          paymentMethod: pendingBooking.paymentMethod,
          paymentStatus: pendingBooking.paymentStatus,
          totalAmount: '85.00',
          currency: 'EGP',
          holdExpiresAt: pendingBooking.holdExpiresAt,
          confirmedAt: null,
          latestPayment: null,
          payments: [],
        });
      }
      if (url.endsWith(`/bookings/${BOOKING_UUID}/payments`) && init?.method === 'POST') {
        attempt += 1;
        if (attempt === 1) {
          return jsonResponse(
            {
              paymentId: PAYMENT_UUID,
              bookingId: BOOKING_UUID,
              merchantOrderId: 'SFP-HOSTED-1',
              providerKey: 'paymob_iframe',
              amount: '85.00',
              currency: 'EGP',
              status: 'PENDING',
              nextAction: {
                type: 'HOSTED_LINK',
                paymentUrl: 'https://payments.example.eg/checkout/123',
                providerToken: 'tok_123',
                expiresAtUtc: new Date(Date.now() + 300_000).toISOString(),
                allowedMethods: ['CARD'],
                supportsCancel: true,
              },
            },
            201,
          );
        }
        if (attempt === 2) {
          return jsonResponse(
            {
              paymentId: PAYMENT_UUID,
              bookingId: BOOKING_UUID,
              merchantOrderId: 'SFP-REDIR-2',
              providerKey: 'fawry_redirect',
              amount: '85.00',
              currency: 'EGP',
              status: 'PENDING',
              nextAction: {
                type: 'REDIRECT',
                redirectUrl: 'https://gateway.example.eg/redirect',
                httpMethod: 'POST',
                formFields: { orderRef: 'ORD-99' },
                expiresAtUtc: new Date(Date.now() + 300_000).toISOString(),
              },
            },
            201,
          );
        }
        return jsonResponse(
          {
            paymentId: PAYMENT_UUID,
            bookingId: BOOKING_UUID,
            merchantOrderId: 'SFP-CASH-3',
            providerKey: 'cash',
            amount: '85.00',
            currency: 'EGP',
            status: 'PENDING',
            nextAction: {
              type: 'CASH_COLLECTION_PENDING',
              expectedAmount: '85.00',
              currency: 'EGP',
              collectorRoles: ['DRIVER', 'ADMIN'],
            },
          },
          201,
        );
      }
      if (url.endsWith('/realtime/snapshot')) {
        return jsonResponse({
          role: UserRole.CUSTOMER,
          generatedAtUtc: new Date().toISOString(),
          bookings: [
            {
              bookingId: BOOKING_UUID,
              bookingCode: pendingBooking.bookingCode,
              tripId: TRIP_OPEN_UUID,
              bookingType: BookingType.SEAT,
              status: pendingBooking.status,
              paymentMethod: pendingBooking.paymentMethod,
              paymentStatus: pendingBooking.paymentStatus,
              seatCount: pendingBooking.seatCount,
              totalAmount: pendingBooking.totalAmount,
              currency: pendingBooking.currency,
              holdExpiresAt: pendingBooking.holdExpiresAt,
              confirmedAt: pendingBooking.confirmedAt,
              createdAt: pendingBooking.createdAt,
            },
          ],
          trackedTrips: [],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <BookingDetailPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('SF-PAYACT1')).toBeInTheDocument();
    });

    // 1. HOSTED_LINK
    fireEvent.click(screen.getByRole('button', { name: /بدء الدفع الإلكتروني/ }));
    await waitFor(() => {
      const link = screen.getByRole('link', { name: /فتح رابط الدفع الإلكتروني/ });
      expect(link).toHaveAttribute('href', 'https://payments.example.eg/checkout/123');
    });

    // 2. REDIRECT (POST form)
    fireEvent.click(screen.getByRole('button', { name: /بدء الدفع الإلكتروني/ }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /المتابعة إلى بوابة الدفع/ })).toBeInTheDocument();
    });

    // 3. CASH_COLLECTION_PENDING
    fireEvent.click(screen.getByRole('radio', { name: /الدفع نقداً للسائق/ }));
    fireEvent.click(screen.getByRole('button', { name: /تأكيد الدفع نقداً/ }));
    await waitFor(() => {
      expect(screen.getByText(/تم تسجيل طلب التحصيل النقدي/)).toBeInTheDocument();
    });
  });

  it('ignores browser ?status=paid query parameter on /bookings/[id]/payment-return and relies solely on GET /payment-status?refresh=true', async () => {
    setAccessToken('customer_jwt_token');
    mockPathname = `/bookings/${BOOKING_UUID}/payment-return`;
    mockRouteParams = { id: BOOKING_UUID };
    mockSearchParamsString = 'status=paid&success=true&amount=1.00';

    let serverStatus: PaymentStatus = PaymentStatus.PENDING;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) {
        return jsonResponse(SAMPLE_BRANDING);
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ user: SAMPLE_CUSTOMER });
      }
      if (url.includes(`/bookings/${BOOKING_UUID}/payment-status`)) {
        expect(url).toContain('refresh=true');
        return jsonResponse({
          bookingId: BOOKING_UUID,
          bookingCode: 'SF-RETURN01',
          bookingStatus:
            serverStatus === PaymentStatus.PAID ? BookingStatus.CONFIRMED : BookingStatus.PENDING,
          paymentMethod: PaymentMethod.ONLINE,
          paymentStatus: serverStatus,
          totalAmount: '85.00',
          currency: 'EGP',
          holdExpiresAt: new Date(Date.now() + 300_000).toISOString(),
          confirmedAt: serverStatus === PaymentStatus.PAID ? new Date().toISOString() : null,
          latestPayment: null,
          payments: [],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <PaymentReturnPage />
      </AuthProvider>,
    );

    // Must NOT trust ?status=paid while server reports PENDING
    await waitFor(() => {
      expect(screen.getByText(PAYMENT_STATUS_META.PENDING.labelAr)).toBeInTheDocument();
    });
    expect(screen.queryByText(/تم تأكيد الدفع بنجاح/)).not.toBeInTheDocument();

    // Once server confirms PAID on refresh, renders verified success
    serverStatus = PaymentStatus.PAID;
    fireEvent.click(screen.getByRole('button', { name: /تحديث حالة الدفع/ }));

    await waitFor(() => {
      expect(screen.getByText(/تم تأكيد الدفع بنجاح/)).toBeInTheDocument();
    });
  });

  it('never falls back to routes[0] stops when trip routeId is absent from routes, when unselected, or when switching routes', async () => {
    setAccessToken('customer_jwt_token');
    mockPathname = '/book';

    const ROUTE_B_UUID = '11111111-1111-4111-8111-111111111112';
    const STOP_1B_UUID = '44444444-4444-4444-8444-444444444449';
    const STOP_B1_UUID = '44444444-4444-4444-8444-444444444443';
    const STOP_B2_UUID = '44444444-4444-4444-8444-444444444444';
    const TRIP_B_UUID = '22222222-2222-4222-8222-222222222223';
    const TRIP_ORPHAN_ROUTE_UUID = '22222222-2222-4222-8222-222222222224';
    const ABSENT_ROUTE_UUID = '99999999-9999-4999-8999-999999999999';

    const routesList = [
      {
        ...SAMPLE_ROUTES[0]!,
        stops: [
          SAMPLE_ROUTES[0]!.stops[0]!,
          {
            id: STOP_1B_UUID,
            routeId: ROUTE_UUID,
            stopOrder: 2,
            nameAr: 'محطة زهراء المعادي',
            nameEn: 'Zahraa Maadi',
            latitude: 29.97,
            longitude: 31.29,
            estimatedOffsetMinutes: 10,
            pickupAllowed: true,
            dropoffAllowed: false,
          },
          {
            ...SAMPLE_ROUTES[0]!.stops[1]!,
            stopOrder: 3,
          },
        ],
      },
      {
        ...SAMPLE_ROUTES[0]!,
        id: ROUTE_B_UUID,
        code: 'CAIRO-NASR-OCT',
        nameAr: 'مدينة نصر — 6 أكتوبر',
        nameEn: 'Nasr City - 6th October',
        originNameAr: 'مدينة نصر',
        destinationNameAr: '6 أكتوبر',
        stops: [
          {
            id: STOP_B1_UUID,
            routeId: ROUTE_B_UUID,
            stopOrder: 1,
            nameAr: 'محطة رابعة',
            nameEn: 'Rabaa Station',
            latitude: 30.066,
            longitude: 31.325,
            estimatedOffsetMinutes: 0,
            pickupAllowed: true,
            dropoffAllowed: false,
          },
          {
            id: STOP_B2_UUID,
            routeId: ROUTE_B_UUID,
            stopOrder: 2,
            nameAr: 'محطة الحصري',
            nameEn: 'Hosary Station',
            latitude: 29.972,
            longitude: 30.943,
            estimatedOffsetMinutes: 50,
            pickupAllowed: false,
            dropoffAllowed: true,
          },
        ],
      },
    ];

    let returnTrips = false;
    const quotePayloads: Array<Record<string, unknown>> = [];
    const bookingPayloads: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_CUSTOMER });
      if (url.includes('/routes')) {
        return jsonResponse({ items: routesList, total: 2, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/trips')) {
        const items = returnTrips
          ? [
              SAMPLE_TRIPS[0]!,
              {
                ...SAMPLE_TRIPS[0]!,
                id: TRIP_B_UUID,
                routeId: ROUTE_B_UUID,
                originNameAr: 'مدينة نصر',
                destinationNameAr: '6 أكتوبر',
                route: {
                  id: ROUTE_B_UUID,
                  code: 'CAIRO-NASR-OCT',
                  nameAr: 'مدينة نصر — 6 أكتوبر',
                  nameEn: 'Nasr City - 6th October',
                  estimatedDurationMinutes: 50,
                },
              },
              {
                ...SAMPLE_TRIPS[0]!,
                id: TRIP_ORPHAN_ROUTE_UUID,
                routeId: ABSENT_ROUTE_UUID,
                originNameAr: 'شبرا',
                destinationNameAr: 'العاصمة الإدارية',
                route: {
                  id: ABSENT_ROUTE_UUID,
                  code: 'CAIRO-SHUBRA-NAC',
                  nameAr: 'شبرا — العاصمة الإدارية',
                  nameEn: 'Shubra - NAC',
                  estimatedDurationMinutes: 60,
                },
              },
            ]
          : [];
        return jsonResponse({ items, total: items.length, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.endsWith('/matching/search')) {
        return jsonResponse({
          etaSource: 'GOOGLE_ROUTES',
          degradedMode: false,
          degradedReason: null,
          generatedAtUtc: new Date().toISOString(),
          totalCandidates: 0,
          eligibleCount: 0,
          excludedCount: 0,
          results: [],
        });
      }
      if (url.endsWith('/bookings/quote')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        quotePayloads.push(body);
        return jsonResponse({
          pricingSource: 'FIXED_TRIP',
          pricingRuleId: null,
          tripId: body.tripId,
          tripKind: TripKind.FIXED_ROUTE,
          bookingType: body.bookingType,
          seatCount: body.seatCount ?? 1,
          unitPrice: '85.00',
          totalAmount: '85.00',
          currency: 'EGP',
          availableSeats: 14,
          distanceKm: null,
        });
      }
      if (url.endsWith('/bookings') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        bookingPayloads.push(body);
        return jsonResponse(
          {
            id: BOOKING_UUID,
            bookingCode: 'SF-NOSTOP1',
            customerId: SAMPLE_CUSTOMER.id,
            tripId: String(body.tripId),
            tripRequestId: null,
            bookingType: body.bookingType,
            status: BookingStatus.CONFIRMED,
            paymentMethod: body.paymentMethod,
            paymentStatus: PaymentStatus.UNPAID,
            seatCount: 1,
            unitPrice: '85.00',
            totalAmount: '85.00',
            currency: 'EGP',
            pickupStopId: body.pickupStopId ?? null,
            dropoffStopId: body.dropoffStopId ?? null,
            pickupAddress: 'شبرا',
            dropoffAddress: 'العاصمة الإدارية',
            notes: null,
            holdExpiresAt: null,
            confirmedAt: new Date().toISOString(),
            cancelledAt: null,
            cancellationReason: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            seatNumbers: [1],
            trip: null,
            pickupStop: null,
            dropoffStop: null,
            vehicleAllocation: null,
            statusHistory: [],
            cancellationQuote: null,
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <BookPage />
      </AuthProvider>,
    );

    // 1. Unselected FIXED_ROUTE mode (0 trips, no route filter): must NOT show routes[0] stops on map or selectors
    await waitFor(() => {
      expect(screen.getByText(/لا توجد رحلات ثابتة متاحة بهذه المعايير/)).toBeInTheDocument();
    });
    expect(container.querySelectorAll('[data-stop-order]').length).toBe(0);
    expect(screen.queryByLabelText(/محطة الركوب/)).not.toBeInTheDocument();
    expect(quotePayloads).toHaveLength(0);

    // 2. Load trips including ROUTE_A, ROUTE_B, and TRIP_ORPHAN_ROUTE_UUID (whose routeId is absent from routes)
    returnTrips = true;
    fireEvent.change(screen.getByLabelText(/تاريخ الرحلة/), { target: { value: '2026-12-20' } });

    await waitFor(() => {
      expect(screen.getByLabelText(/محطة الركوب/)).toBeInTheDocument();
    });

    // Pick non-default stop STOP_1B_UUID on ROUTE_A
    fireEvent.change(screen.getByLabelText(/محطة الركوب/), { target: { value: STOP_1B_UUID } });
    await waitFor(() => {
      expect(quotePayloads.some((q) => q.tripId === TRIP_OPEN_UUID && q.pickupStopId === STOP_1B_UUID)).toBe(true);
    });

    // Switch to TRIP_B (ROUTE_B) -> must NOT leak STOP_1B_UUID or ROUTE_A stops
    const selectButtons = screen.getAllByRole('button', { name: /اختيار هذه الرحلة|الرحلة محددة للحجز/ });
    fireEvent.click(selectButtons[1]!);
    await waitFor(() => {
      const tripBQuote = [...quotePayloads].reverse().find((q) => q.tripId === TRIP_B_UUID);
      expect(tripBQuote).toBeDefined();
      expect(tripBQuote?.pickupStopId).toBe(STOP_B1_UUID);
      expect(tripBQuote?.dropoffStopId).toBe(STOP_B2_UUID);
    });

    // Switch to TRIP_ORPHAN_ROUTE_UUID (routeId absent from routes) -> must NOT fall back to routes[0] stops
    const orphanSelectButtons = screen.getAllByRole('button', {
      name: /اختيار هذه الرحلة|الرحلة محددة للحجز/,
    });
    fireEvent.click(orphanSelectButtons[2]!);

    await waitFor(() => {
      const orphanQuote = [...quotePayloads]
        .reverse()
        .find((q) => q.tripId === TRIP_ORPHAN_ROUTE_UUID);
      expect(orphanQuote).toBeDefined();
      expect(orphanQuote).not.toHaveProperty('pickupStopId');
      expect(orphanQuote).not.toHaveProperty('dropoffStopId');
    });
    expect(screen.queryByLabelText(/محطة الركوب/)).not.toBeInTheDocument();
    expect(container.querySelectorAll('[data-stop-order]').length).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: /تأكيد الحجز/ }));
    await waitFor(() => {
      expect(bookingPayloads).toHaveLength(1);
    });
    expect(bookingPayloads[0]!.tripId).toBe(TRIP_ORPHAN_ROUTE_UUID);
    expect(bookingPayloads[0]).not.toHaveProperty('pickupStopId');
    expect(bookingPayloads[0]).not.toHaveProperty('dropoffStopId');
  });

  it('clears stale quoteLoading ("جارٍ تسعير الطلب") and stale quote when returning to FIXED_ROUTE without an available trip', async () => {
    mockPathname = '/book';

    let resolveFlexibleQuote: ((res: Response) => void) | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.includes('/routes')) {
        return jsonResponse({ items: SAMPLE_ROUTES, total: 1, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/trips')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.endsWith('/matching/search')) {
        return jsonResponse({
          etaSource: 'ESTIMATED_FALLBACK',
          degradedMode: true,
          degradedReason: 'MAPS_KEY_MISSING',
          generatedAtUtc: new Date().toISOString(),
          totalCandidates: 0,
          eligibleCount: 0,
          excludedCount: 0,
          results: [],
        });
      }
      if (url.endsWith('/bookings/quote')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        if (body.tripKind === TripKind.FLEXIBLE_TRIP) {
          return new Promise<Response>((resolve) => {
            resolveFlexibleQuote = resolve;
          });
        }
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <BookPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /الرحلات المرنة/ })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /الرحلات المرنة/ }));
    await waitFor(() => {
      expect(screen.getByText('جارٍ تسعير الطلب')).toBeInTheDocument();
    });

    // Switch back to FIXED_ROUTE while flexible quote is still in flight and selectedTrip is null
    fireEvent.click(screen.getByRole('tab', { name: /الخطوط الثابتة/ }));

    expect(screen.queryByText('جارٍ تسعير الطلب')).not.toBeInTheDocument();

    // Even if the stale promise later resolves, stale quote banner must remain cleared
    if (resolveFlexibleQuote) {
      await act(async () => {
        resolveFlexibleQuote!(
          jsonResponse({
            pricingSource: 'PRICING_RULE',
            pricingRuleId: null,
            tripId: null,
            tripKind: TripKind.FLEXIBLE_TRIP,
            bookingType: BookingType.SEAT,
            seatCount: 1,
            unitPrice: '150.00',
            totalAmount: '150.00',
            currency: 'EGP',
            availableSeats: null,
            distanceKm: '12.00',
          }),
        );
      });
    }
    expect(screen.queryByText('جارٍ تسعير الطلب')).not.toBeInTheDocument();
    expect(screen.queryByText(/التسعير التقديري للرحلة المرنة/)).not.toBeInTheDocument();
  });

  it('refreshes booking detail when customer realtime snapshot omits an active PENDING or CONFIRMED booking', async () => {
    setAccessToken('customer_jwt_token');
    mockPathname = `/bookings/${BOOKING_UUID}`;
    mockRouteParams = { id: BOOKING_UUID };

    let currentBooking: CustomerBookingDetailDto = {
      id: BOOKING_UUID,
      bookingCode: 'SF-SNAP01',
      customerId: SAMPLE_CUSTOMER.id,
      tripId: TRIP_OPEN_UUID,
      tripRequestId: null,
      bookingType: BookingType.SEAT,
      status: BookingStatus.CONFIRMED,
      paymentMethod: PaymentMethod.ONLINE,
      paymentStatus: PaymentStatus.PAID,
      seatCount: 1,
      unitPrice: '85.00',
      totalAmount: '85.00',
      currency: 'EGP',
      pickupStopId: STOP_1_UUID,
      dropoffStopId: STOP_2_UUID,
      pickupAddress: 'محطة المعادي',
      dropoffAddress: 'محطة التسعين التجمع الخامس',
      notes: null,
      holdExpiresAt: null,
      confirmedAt: new Date().toISOString(),
      cancelledAt: null,
      cancellationReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      seatNumbers: [1],
      trip: {
        id: TRIP_OPEN_UUID,
        tripKind: TripKind.FIXED_ROUTE,
        status: TripStatus.READY,
        routeId: ROUTE_UUID,
        originNameAr: 'المعادي',
        originLat: 29.9602,
        originLng: 31.2569,
        destinationNameAr: 'التجمع الخامس',
        destinationLat: 30.0074,
        destinationLng: 31.4913,
        scheduledDepartureAt: '2026-12-10T08:00:00.000Z',
        scheduledArrivalAt: '2026-12-10T08:35:00.000Z',
        totalSeatCapacity: 14,
        bookedSeatsCount: 1,
        availableSeats: 13,
        route: SAMPLE_ROUTES[0]!,
      },
      pickupStop: SAMPLE_ROUTES[0]!.stops[0]!,
      dropoffStop: SAMPLE_ROUTES[0]!.stops[1]!,
      vehicleAllocation: null,
      statusHistory: [],
      cancellationQuote: null,
    };

    let includeInSnapshot = true;
    let detailFetchCount = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_CUSTOMER });
      if (url.endsWith(`/bookings/${BOOKING_UUID}`)) {
        detailFetchCount += 1;
        return jsonResponse(currentBooking);
      }
      if (url.includes(`/bookings/${BOOKING_UUID}/payment-status`)) {
        return jsonResponse({
          bookingId: BOOKING_UUID,
          bookingCode: currentBooking.bookingCode,
          bookingStatus: currentBooking.status,
          paymentMethod: currentBooking.paymentMethod,
          paymentStatus: currentBooking.paymentStatus,
          totalAmount: '85.00',
          currency: 'EGP',
          holdExpiresAt: null,
          confirmedAt: currentBooking.confirmedAt,
          latestPayment: null,
          payments: [],
        });
      }
      if (url.endsWith('/realtime/snapshot')) {
        return jsonResponse({
          role: UserRole.CUSTOMER,
          generatedAtUtc: new Date().toISOString(),
          bookings: includeInSnapshot
            ? [
                {
                  bookingId: BOOKING_UUID,
                  bookingCode: currentBooking.bookingCode,
                  tripId: TRIP_OPEN_UUID,
                  bookingType: BookingType.SEAT,
                  status: currentBooking.status,
                  paymentMethod: currentBooking.paymentMethod,
                  paymentStatus: currentBooking.paymentStatus,
                  seatCount: 1,
                  totalAmount: '85.00',
                  currency: 'EGP',
                  holdExpiresAt: null,
                  confirmedAt: currentBooking.confirmedAt,
                  createdAt: currentBooking.createdAt,
                },
              ]
            : [],
          trackedTrips: [],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <BookingDetailPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('SF-SNAP01')).toBeInTheDocument();
    });
    expect(detailFetchCount).toBe(1);

    // Booking expires/cancels offline, and reconnect snapshot no longer includes it in active bookings
    currentBooking = {
      ...currentBooking,
      status: BookingStatus.CANCELLED,
      cancelledAt: new Date().toISOString(),
    };
    includeInSnapshot = false;

    const socket = mockSocketRegistry.at(-1)!;
    act(() => {
      socket.__trigger('realtime:snapshot', {
        role: UserRole.CUSTOMER,
        generatedAtUtc: new Date().toISOString(),
        bookings: [],
        trackedTrips: [],
      });
    });

    await waitFor(() => {
      expect(detailFetchCount).toBe(2);
      expect(container.querySelector('[data-status-domain="booking"]')).toHaveTextContent(
        BOOKING_STATUS_META.CANCELLED.labelAr,
      );
    });
  });

  it('blocks unsafe javascript: and /\\ payment URLs in HOSTED_LINK and REDIRECT and shows an Arabic error alert', async () => {
    setAccessToken('customer_jwt_token');
    mockPathname = `/bookings/${BOOKING_UUID}`;
    mockRouteParams = { id: BOOKING_UUID };

    const pendingBooking: CustomerBookingDetailDto = {
      id: BOOKING_UUID,
      bookingCode: 'SF-UNSAFEURL',
      customerId: SAMPLE_CUSTOMER.id,
      tripId: TRIP_OPEN_UUID,
      tripRequestId: null,
      bookingType: BookingType.SEAT,
      status: BookingStatus.PENDING,
      paymentMethod: PaymentMethod.ONLINE,
      paymentStatus: PaymentStatus.UNPAID,
      seatCount: 1,
      unitPrice: '85.00',
      totalAmount: '85.00',
      currency: 'EGP',
      pickupStopId: STOP_1_UUID,
      dropoffStopId: STOP_2_UUID,
      pickupAddress: 'محطة المعادي',
      dropoffAddress: 'محطة التسعين التجمع الخامس',
      notes: null,
      holdExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      confirmedAt: null,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      seatNumbers: [5],
      trip: null,
      pickupStop: null,
      dropoffStop: null,
      vehicleAllocation: null,
      statusHistory: [],
      cancellationQuote: null,
    };

    let attempt = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_CUSTOMER });
      if (url.endsWith(`/bookings/${BOOKING_UUID}`)) return jsonResponse(pendingBooking);
      if (url.includes(`/bookings/${BOOKING_UUID}/payment-status`)) {
        return jsonResponse({
          bookingId: BOOKING_UUID,
          bookingCode: pendingBooking.bookingCode,
          bookingStatus: pendingBooking.status,
          paymentMethod: pendingBooking.paymentMethod,
          paymentStatus: pendingBooking.paymentStatus,
          totalAmount: '85.00',
          currency: 'EGP',
          holdExpiresAt: pendingBooking.holdExpiresAt,
          confirmedAt: null,
          latestPayment: null,
          payments: [],
        });
      }
      if (url.endsWith(`/bookings/${BOOKING_UUID}/payments`) && init?.method === 'POST') {
        attempt += 1;
        if (attempt === 1) {
          return jsonResponse(
            {
              paymentId: PAYMENT_UUID,
              bookingId: BOOKING_UUID,
              merchantOrderId: 'SFP-XSS-1',
              providerKey: 'paymob_iframe',
              amount: '85.00',
              currency: 'EGP',
              status: 'PENDING',
              nextAction: {
                type: 'HOSTED_LINK',
                paymentUrl: 'javascript:alert(1)',
                providerToken: 'tok_bad',
                expiresAtUtc: new Date(Date.now() + 300_000).toISOString(),
                allowedMethods: ['CARD'],
                supportsCancel: true,
              },
            },
            201,
          );
        }
        if (attempt === 2) {
          return jsonResponse(
            {
              paymentId: PAYMENT_UUID,
              bookingId: BOOKING_UUID,
              merchantOrderId: 'SFP-REDIR-BAD',
              providerKey: 'fawry_redirect',
              amount: '85.00',
              currency: 'EGP',
              status: 'PENDING',
              nextAction: {
                type: 'REDIRECT',
                redirectUrl: '/\\evil.example.com/phish',
                httpMethod: 'GET',
                expiresAtUtc: new Date(Date.now() + 300_000).toISOString(),
              },
            },
            201,
          );
        }
        return jsonResponse(
          {
            paymentId: PAYMENT_UUID,
            bookingId: BOOKING_UUID,
            merchantOrderId: 'SFP-HOSTED-SLASH',
            providerKey: 'paymob_iframe',
            amount: '85.00',
            currency: 'EGP',
            status: 'PENDING',
            nextAction: {
              type: 'HOSTED_LINK',
              paymentUrl: '/\\evil.example.com/hosted',
              providerToken: 'tok_bad2',
              expiresAtUtc: new Date(Date.now() + 300_000).toISOString(),
              allowedMethods: ['CARD'],
              supportsCancel: true,
            },
          },
          201,
        );
      }
      if (url.endsWith('/realtime/snapshot')) {
        return jsonResponse({
          role: UserRole.CUSTOMER,
          generatedAtUtc: new Date().toISOString(),
          bookings: [
            {
              bookingId: BOOKING_UUID,
              bookingCode: pendingBooking.bookingCode,
              tripId: TRIP_OPEN_UUID,
              bookingType: BookingType.SEAT,
              status: pendingBooking.status,
              paymentMethod: pendingBooking.paymentMethod,
              paymentStatus: pendingBooking.paymentStatus,
              seatCount: 1,
              totalAmount: '85.00',
              currency: 'EGP',
              holdExpiresAt: pendingBooking.holdExpiresAt,
              confirmedAt: null,
              createdAt: pendingBooking.createdAt,
            },
          ],
          trackedTrips: [],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AuthProvider>
        <BookingDetailPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('SF-UNSAFEURL')).toBeInTheDocument();
    });

    // 1. javascript: in HOSTED_LINK
    fireEvent.click(screen.getByRole('button', { name: /بدء الدفع الإلكتروني/ }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/غير صالح|غير آمن/);
    });
    expect(screen.queryByRole('link', { name: /فتح رابط الدفع الإلكتروني/ })).not.toBeInTheDocument();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();

    // 2. /\evil.example.com in REDIRECT
    fireEvent.click(screen.getByRole('button', { name: /بدء الدفع الإلكتروني/ }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/غير صالح|غير آمن/);
    });
    expect(screen.queryByRole('link', { name: /المتابعة إلى بوابة الدفع/ })).not.toBeInTheDocument();
    expect(container.querySelector('a[href^="/\\\\"]')).toBeNull();

    // 3. /\evil.example.com in HOSTED_LINK
    fireEvent.click(screen.getByRole('button', { name: /بدء الدفع الإلكتروني/ }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/غير صالح|غير آمن/);
    });
    expect(screen.queryByRole('link', { name: /فتح رابط الدفع الإلكتروني/ })).not.toBeInTheDocument();
  });

  it('filters /bookings across tabs and cancels an OPEN flexible TripRequest via ConfirmDialog', async () => {
    setAccessToken('customer_jwt_token');
    mockPathname = '/bookings';

    const baseBooking = {
      customerId: SAMPLE_CUSTOMER.id,
      tripId: TRIP_OPEN_UUID,
      tripRequestId: null,
      bookingType: BookingType.SEAT,
      paymentMethod: PaymentMethod.CASH,
      paymentStatus: PaymentStatus.UNPAID,
      seatCount: 1,
      unitPrice: '85.00',
      totalAmount: '85.00',
      currency: 'EGP',
      pickupStopId: STOP_1_UUID,
      dropoffStopId: STOP_2_UUID,
      pickupAddress: 'محطة المعادي',
      dropoffAddress: 'محطة التسعين التجمع الخامس',
      notes: null,
      holdExpiresAt: null,
      confirmedAt: new Date().toISOString(),
      cancelledAt: null,
      cancellationReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      seatNumbers: [1],
      trip: null,
    };

    const bookingsItems = [
      { ...baseBooking, id: 'b-upcoming', bookingCode: 'SF-UP01', status: BookingStatus.CONFIRMED },
      { ...baseBooking, id: 'b-past', bookingCode: 'SF-PAST02', status: BookingStatus.COMPLETED },
      { ...baseBooking, id: 'b-cancel', bookingCode: 'SF-CANC03', status: BookingStatus.CANCELLED },
    ];

    const openRequest = {
      id: REQUEST_UUID,
      customerId: SAMPLE_CUSTOMER.id,
      bookingType: BookingType.FULL_VEHICLE,
      seatCount: 1,
      status: TripRequestStatus.OPEN,
      pickupAddress: 'الزمالك',
      pickupLat: 30.06,
      pickupLng: 31.22,
      destinationAddress: 'مطار القاهرة',
      destinationLat: 30.12,
      destinationLng: 31.4,
      requestedPickupAt: new Date().toISOString(),
      preferredPaymentMethod: PaymentMethod.CASH,
      quotedPrice: '420.00',
      currency: 'EGP',
      notes: null,
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
      driverAssigned: false,
      acceptedAt: null,
      rejectionReason: null,
      tripId: null,
      booking: null,
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    let cancelledCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_CUSTOMER });
      if (url.includes('/bookings/me')) {
        return jsonResponse({ items: bookingsItems, total: 3, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/trip-requests/me')) {
        return jsonResponse({ items: [openRequest], total: 1, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.endsWith(`/trip-requests/${REQUEST_UUID}/cancel`) && init?.method === 'POST') {
        cancelledCalls += 1;
        return jsonResponse({
          ...openRequest,
          status: TripRequestStatus.CANCELLED,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <BookingsPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('SF-UP01')).toBeInTheDocument();
      expect(screen.getByText('SF-PAST02')).toBeInTheDocument();
      expect(screen.getByText('SF-CANC03')).toBeInTheDocument();
      expect(screen.getByText('الزمالك')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'القادمة' }));
    expect(screen.getByText('SF-UP01')).toBeInTheDocument();
    expect(screen.queryByText('SF-PAST02')).not.toBeInTheDocument();
    expect(screen.queryByText('SF-CANC03')).not.toBeInTheDocument();
    expect(screen.queryByText('الزمالك')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'السابقة' }));
    expect(screen.getByText('SF-PAST02')).toBeInTheDocument();
    expect(screen.queryByText('SF-UP01')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'الملغاة' }));
    expect(screen.getByText('SF-CANC03')).toBeInTheDocument();
    expect(screen.queryByText('SF-PAST02')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'الطلبات المرنة' }));
    expect(screen.queryByText('SF-CANC03')).not.toBeInTheDocument();
    expect(screen.getByText('الزمالك')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /إلغاء الطلب/ }));
    const dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(dialog).not.toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: /تأكيد الإلغاء/ }));

    await waitFor(() => {
      expect(cancelledCalls).toBe(1);
      expect(screen.getByText(TRIP_REQUEST_STATUS_META.CANCELLED.labelAr)).toBeInTheDocument();
    });
  });

  it('automatically polls GET /payment-status?refresh=true every 4s in PaymentReturnClient while PENDING and stops once PAID', async () => {
    vi.useFakeTimers();
    setAccessToken('customer_jwt_token');
    mockPathname = `/bookings/${BOOKING_UUID}/payment-return`;
    mockRouteParams = { id: BOOKING_UUID };
    mockSearchParamsString = 'status=paid';

    let serverStatus: PaymentStatus = PaymentStatus.PENDING;
    let statusCalls = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_CUSTOMER });
      if (url.includes(`/bookings/${BOOKING_UUID}/payment-status`)) {
        statusCalls += 1;
        return jsonResponse({
          bookingId: BOOKING_UUID,
          bookingCode: 'SF-POLL01',
          bookingStatus:
            serverStatus === PaymentStatus.PAID ? BookingStatus.CONFIRMED : BookingStatus.PENDING,
          paymentMethod: PaymentMethod.ONLINE,
          paymentStatus: serverStatus,
          totalAmount: '85.00',
          currency: 'EGP',
          holdExpiresAt: new Date(Date.now() + 300_000).toISOString(),
          confirmedAt: serverStatus === PaymentStatus.PAID ? new Date().toISOString() : null,
          latestPayment: null,
          payments: [],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <PaymentReturnPage />
      </AuthProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(statusCalls).toBe(1);
    expect(screen.getByText(PAYMENT_STATUS_META.PENDING.labelAr)).toBeInTheDocument();

    serverStatus = PaymentStatus.PAID;

    // Before 4s elapsed, no automatic poll should have fired yet
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3900);
    });
    expect(statusCalls).toBe(1);

    // At 4000ms, automatic poll fires and renders PAID state without manual button click
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(statusCalls).toBe(2);
    expect(screen.getByText(/تم تأكيد الدفع بنجاح/)).toBeInTheDocument();

    // Once PAID, automatic polling stops cleanly
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(statusCalls).toBe(2);
  });

  it('disables BookingStickyCta immediately when !selectedTripAvailable while a catalog reload is still in flight', async () => {
    setAccessToken('customer_jwt_token');
    mockPathname = '/book';
    let tripsCallCount = 0;
    let resolveSecondTrips: ((res: Response) => void) | null = null;

    const limitedTrip = {
      ...SAMPLE_TRIPS[0],
      availableSeats: 2,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/settings/public')) return jsonResponse(SAMPLE_BRANDING);
      if (url.endsWith('/auth/me')) return jsonResponse({ user: SAMPLE_CUSTOMER });
      if (url.includes('/routes')) {
        return jsonResponse({ items: SAMPLE_ROUTES, total: 1, page: 1, limit: 20, totalPages: 1 });
      }
      if (url.includes('/trips')) {
        tripsCallCount += 1;
        if (tripsCallCount === 1) {
          return jsonResponse({ items: [limitedTrip], total: 1, page: 1, limit: 20, totalPages: 1 });
        }
        return new Promise<Response>((resolve) => {
          resolveSecondTrips = resolve;
        });
      }
      if (url.endsWith('/matching/search')) {
        return jsonResponse({
          etaSource: 'ESTIMATED_FALLBACK',
          degradedMode: true,
          degradedReason: 'MAPS_KEY_MISSING',
          generatedAtUtc: new Date().toISOString(),
          totalCandidates: 0,
          eligibleCount: 0,
          excludedCount: 0,
          results: [],
        });
      }
      if (url.endsWith('/bookings/quote')) {
        return jsonResponse({
          pricingSource: 'FIXED_TRIP',
          pricingRuleId: null,
          tripId: TRIP_OPEN_UUID,
          tripKind: TripKind.FIXED_ROUTE,
          bookingType: BookingType.SEAT,
          seatCount: 1,
          unitPrice: '85.00',
          totalAmount: '85.00',
          currency: 'EGP',
          availableSeats: 2,
          distanceKm: null,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <BookPage />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'تأكيد الحجز' })).toBeEnabled();
    });

    // Increase seats from 1 -> 2 (still available) -> 3 (exceeds availableSeats: 2 while reload is in flight)
    const plusBtn = screen.getByRole('button', { name: 'زيادة عدد المقاعد' });
    fireEvent.click(plusBtn);
    fireEvent.click(plusBtn);

    expect(screen.getByRole('button', { name: 'تأكيد الحجز' })).toBeDisabled();

    // Cleanly settle in-flight promise
    if (resolveSecondTrips) {
      await act(async () => {
        resolveSecondTrips!(jsonResponse({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }));
      });
    }
  });

  it('renders High Speed Transportation default brand mark, corridor telemetry, and safe reduced-motion scroll choreography on /', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ errorCode: 'OFFLINE' }, 503));
    vi.stubGlobal('fetch', fetchMock);

    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query.includes('prefers-reduced-motion: reduce'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    try {
      const { container, unmount } = render(
        <AuthProvider>
          <HomePage />
        </AuthProvider>,
      );

      await waitFor(() => {
        expect(screen.getAllByText('هاي سبيد للنقل').length).toBeGreaterThanOrEqual(1);
      });

      const brandMark = container.querySelector('img[data-brand-mark="high-speed"]');
      expect(brandMark).not.toBeNull();
      expect(brandMark?.getAttribute('src')).toContain('high-speed-logo');
      expect(screen.getAllByText(/خط الجامعات/).length).toBeGreaterThanOrEqual(1);
      expect(container.querySelector('[data-motion-progress="high-speed-route"]')).not.toBeNull();

      // Strictly clean unslop rules: zero exclamation marks, hype words, or emojis
      expect(container.textContent).not.toContain('!');
      expect(container.textContent).not.toMatch(/ثوري|سحري|بلا حدود|بضغطة زر/);
      expect(container.innerHTML).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);

      unmount();
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it('initializes and cleans up GSAP + Lenis scroll choreography on / when motion is permitted', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ errorCode: 'OFFLINE' }, 503));
    vi.stubGlobal('fetch', fetchMock);

    const originalMatchMedia = window.matchMedia;
    const originalIo = window.IntersectionObserver;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query.includes('no-preference'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    Object.defineProperty(window, 'IntersectionObserver', {
      configurable: true,
      value: class MockIo {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    });

    try {
      const { container, unmount } = render(
        <AuthProvider>
          <HomePage />
        </AuthProvider>,
      );

      await waitFor(() => {
        expect(screen.getAllByText('هاي سبيد للنقل').length).toBeGreaterThanOrEqual(1);
      });

      expect(container.querySelector('[data-motion-progress="high-speed-route"]')).not.toBeNull();
      unmount();
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: originalMatchMedia,
      });
      Object.defineProperty(window, 'IntersectionObserver', {
        configurable: true,
        value: originalIo,
      });
    }
  });
});
