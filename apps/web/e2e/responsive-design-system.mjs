import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { chromium } from 'playwright-core';

const e2eDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(e2eDir, '..');

const PORTRAIT_VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 360, height: 780 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 414, height: 896 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
];

const LANDSCAPE_VIEWPORT = { width: 844, height: 390 };

const VIEWPORTS = [...PORTRAIT_VIEWPORTS, LANDSCAPE_VIEWPORT];

const ROUTES = ['/', '/design-system', '/book', '/trips', '/bookings', '/login', '/register'];

const DRIVER_ROUTES = ['/driver', '/driver/requests', '/driver/payments', '/driver/profile'];
const DRIVER_VIEWPORTS = VIEWPORTS;

const ADMIN_CORE_ROUTES = [
  '/admin',
  '/admin/map',
  '/admin/vehicles',
  '/admin/bookings',
  '/admin/payments',
  '/admin/settings',
];

const ADMIN_SECONDARY_ROUTES = [
  '/admin/trips',
  '/admin/route-stops',
  '/admin/pricing',
  '/admin/roles',
  '/admin/trip-requests',
  '/admin/drivers',
  '/admin/routes',
  '/admin/customers',
  '/admin/reports',
  '/admin/notifications',
  '/admin/gps-integration',
  '/admin/payment-settings',
  '/admin/audit-logs',
];

const ADMIN_VIEWPORTS = VIEWPORTS;
const ADMIN_SECONDARY_VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
];

const ADMIN_TABLE_ROUTES = new Set([
  '/admin',
  '/admin/map',
  '/admin/trips',
  '/admin/bookings',
  '/admin/trip-requests',
  '/admin/vehicles',
  '/admin/drivers',
  '/admin/routes',
  '/admin/customers',
  '/admin/payments',
  '/admin/pricing',
  '/admin/notifications',
  '/admin/gps-integration',
  '/admin/audit-logs',
]);

const MOCK_ADMIN_USER = {
  id: '01950000-0000-7000-8000-000000000001',
  email: 'ops@smartfleet.eg',
  phone: '+201000000001',
  fullName: 'طارق المنصوري',
  primaryRole: 'ADMIN',
  status: 'ACTIVE',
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

const MOCK_ADMIN_VEHICLE = {
  id: '01950000-0000-7000-8000-000000000201',
  plateNumber: 'س م أ 4821',
  fleetCode: 'BUS-CAIRO-07',
  make: 'Toyota',
  model: 'HiAce',
  modelYear: 2024,
  color: 'أبيض',
  vehicleType: 'MICROBUS',
  seatCapacity: 14,
  status: 'ACTIVE',
  lastLatitude: 29.972,
  lastLongitude: 31.281,
  lastSpeedKmh: 48,
  lastHeadingDeg: 90,
  lastGpsRecordedAt: new Date(Date.now() - 15_000).toISOString(),
  lastGpsReceivedAt: new Date(Date.now() - 12_000).toISOString(),
  locationFreshness: 'LIVE',
  positionSource: 'MANUAL_ADMIN',
  manualZoneNameAr: 'المعادي',
  isManualDispatchEnabled: true,
  telemetryMode: 'MANUAL',
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-09T09:00:00.000Z',
  currentDriver: {
    id: '01950000-0000-7000-8000-000000000301',
    userId: '01950000-0000-7000-8000-000000000002',
    licenseNumber: 'DL-EG-998811',
    status: 'ACTIVE',
    user: {
      id: '01950000-0000-7000-8000-000000000002',
      fullName: 'كريم عبد الرحمن',
      phone: '+201022334455',
    },
  },
};

const MOCK_ADMIN_DRIVER = {
  id: '01950000-0000-7000-8000-000000000301',
  userId: '01950000-0000-7000-8000-000000000002',
  licenseNumber: 'DL-EG-998811',
  licenseExpiryAt: '2028-06-30T00:00:00.000Z',
  nationalIdLast4: '4321',
  status: 'ACTIVE',
  isAvailableForFlexible: true,
  notes: 'سائق خطوط القاهرة',
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-09T08:00:00.000Z',
  user: {
    id: '01950000-0000-7000-8000-000000000002',
    fullName: 'كريم عبد الرحمن',
    phone: '+201022334455',
    email: 'karim@smartfleet.eg',
    primaryRole: 'DRIVER',
    status: 'ACTIVE',
    preferredLocale: 'ar',
    archivedAt: null,
  },
  currentAssignment: {
    id: 'assign-e2e-1',
    vehicleId: MOCK_ADMIN_VEHICLE.id,
    assignedAt: '2026-12-05T08:00:00.000Z',
    isCurrent: true,
    notes: 'تعيين صباحي',
    vehicle: MOCK_ADMIN_VEHICLE,
  },
};

const MOCK_ADMIN_ROUTE = {
  id: '01950000-0000-7000-8000-000000000401',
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
  defaultVehicleId: MOCK_ADMIN_VEHICLE.id,
  defaultDriverId: MOCK_ADMIN_DRIVER.id,
  isActive: true,
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-09T08:00:00.000Z',
  stops: [
    {
      id: 'stop-e2e-1',
      routeId: '01950000-0000-7000-8000-000000000401',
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
      id: 'stop-e2e-2',
      routeId: '01950000-0000-7000-8000-000000000401',
      stopOrder: 2,
      nameAr: 'كايرو فيستيفال سيتي',
      nameEn: 'CFC Mall',
      latitude: 30.0294,
      longitude: 31.4071,
      estimatedOffsetMinutes: 35,
      pickupAllowed: false,
      dropoffAllowed: true,
    },
  ],
};

const MOCK_ADMIN_TRIP = {
  id: '01950000-0000-7000-8000-000000000501',
  tripKind: 'FIXED_ROUTE',
  status: 'SCHEDULED',
  routeId: MOCK_ADMIN_ROUTE.id,
  vehicleId: MOCK_ADMIN_VEHICLE.id,
  driverId: MOCK_ADMIN_DRIVER.id,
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
    id: MOCK_ADMIN_ROUTE.id,
    code: MOCK_ADMIN_ROUTE.code,
    nameAr: MOCK_ADMIN_ROUTE.nameAr,
    nameEn: MOCK_ADMIN_ROUTE.nameEn,
    estimatedDurationMinutes: 35,
  },
  vehicle: MOCK_ADMIN_VEHICLE,
  driver: {
    id: MOCK_ADMIN_DRIVER.id,
    userId: MOCK_ADMIN_DRIVER.userId,
    licenseNumber: MOCK_ADMIN_DRIVER.licenseNumber,
    status: MOCK_ADMIN_DRIVER.status,
    user: {
      id: MOCK_ADMIN_DRIVER.user.id,
      fullName: MOCK_ADMIN_DRIVER.user.fullName,
      phone: MOCK_ADMIN_DRIVER.user.phone,
    },
  },
};

const MOCK_ADMIN_BOOKING = {
  id: '01950000-0000-7000-8000-000000000601',
  bookingCode: 'SF-ADM-E2E-1',
  customerId: '01950000-0000-7000-8000-000000000003',
  tripId: MOCK_ADMIN_TRIP.id,
  tripRequestId: null,
  bookingType: 'SEAT',
  status: 'CONFIRMED',
  paymentMethod: 'ONLINE',
  paymentStatus: 'PAID',
  seatCount: 2,
  unitPrice: '85.00',
  totalAmount: '170.00',
  currency: 'EGP',
  pickupStopId: null,
  dropoffStopId: null,
  pickupAddress: 'محطة المعادي',
  dropoffAddress: 'كايرو فيستيفال سيتي',
  notes: null,
  holdExpiresAt: null,
  confirmedAt: '2026-12-09T09:00:00.000Z',
  cancelledAt: null,
  cancelledByUserId: null,
  cancellationReason: null,
  createdAt: '2026-12-09T09:00:00.000Z',
  updatedAt: '2026-12-09T09:00:00.000Z',
  seatNumbers: [1, 2],
  customer: {
    id: '01950000-0000-7000-8000-000000000003',
    fullName: 'سارة محمود',
    phone: '+201012345678',
    email: 'sara@example.com',
  },
  trip: {
    id: MOCK_ADMIN_TRIP.id,
    tripKind: 'FIXED_ROUTE',
    status: 'SCHEDULED',
    routeId: MOCK_ADMIN_ROUTE.id,
    driverId: MOCK_ADMIN_DRIVER.id,
    vehicleId: MOCK_ADMIN_VEHICLE.id,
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
    route: {
      id: MOCK_ADMIN_ROUTE.id,
      code: MOCK_ADMIN_ROUTE.code,
      nameAr: MOCK_ADMIN_ROUTE.nameAr,
      nameEn: MOCK_ADMIN_ROUTE.nameEn,
      estimatedDurationMinutes: 35,
    },
  },
  pickupStop: null,
  dropoffStop: null,
  vehicleAllocation: null,
  statusHistory: [],
  cancellationQuote: null,
};

const MOCK_ADMIN_PAYMENT = {
  id: '01950000-0000-7000-8000-000000000801',
  bookingId: MOCK_ADMIN_BOOKING.id,
  merchantOrderId: 'ORD-E2E-1',
  method: 'ONLINE',
  providerKey: 'MOCK_GATEWAY',
  providerReference: 'TXN-E2E-1',
  status: 'PAID',
  amount: '170.00',
  refundedAmount: '0.00',
  currency: 'EGP',
  collectedByUserId: null,
  collectedAt: null,
  receiptReference: null,
  expiresAt: null,
  paidAt: '2026-12-09T09:02:00.000Z',
  metadata: null,
  createdAt: '2026-12-09T09:00:00.000Z',
  updatedAt: '2026-12-09T09:02:00.000Z',
  booking: {
    id: MOCK_ADMIN_BOOKING.id,
    bookingCode: MOCK_ADMIN_BOOKING.bookingCode,
    customerId: MOCK_ADMIN_BOOKING.customerId,
    tripId: MOCK_ADMIN_TRIP.id,
    status: MOCK_ADMIN_BOOKING.status,
    paymentStatus: 'PAID',
    totalAmount: '170.00',
    currency: 'EGP',
    customer: MOCK_ADMIN_BOOKING.customer,
  },
  collectedByUser: null,
  transactions: [],
  refunds: [],
};

const MOCK_LIVE_POSITION = {
  vehicleId: MOCK_ADMIN_VEHICLE.id,
  plateNumber: MOCK_ADMIN_VEHICLE.plateNumber,
  fleetCode: MOCK_ADMIN_VEHICLE.fleetCode,
  make: MOCK_ADMIN_VEHICLE.make,
  model: MOCK_ADMIN_VEHICLE.model,
  vehicleType: MOCK_ADMIN_VEHICLE.vehicleType,
  seatCapacity: MOCK_ADMIN_VEHICLE.seatCapacity,
  status: MOCK_ADMIN_VEHICLE.status,
  latitude: MOCK_ADMIN_VEHICLE.lastLatitude,
  longitude: MOCK_ADMIN_VEHICLE.lastLongitude,
  speedKmh: MOCK_ADMIN_VEHICLE.lastSpeedKmh,
  headingDeg: MOCK_ADMIN_VEHICLE.lastHeadingDeg,
  locationFreshness: 'LIVE',
  positionSource: 'MANUAL_ADMIN',
  manualZoneNameAr: 'المعادي',
  isManualDispatchEnabled: true,
  telemetryMode: 'MANUAL',
  lastGpsRecordedAt: MOCK_ADMIN_VEHICLE.lastGpsRecordedAt,
  lastGpsReceivedAt: MOCK_ADMIN_VEHICLE.lastGpsReceivedAt,
  ageSeconds: 12,
  device: null,
  currentDriver: {
    driverId: MOCK_ADMIN_DRIVER.id,
    fullName: MOCK_ADMIN_DRIVER.user.fullName,
    phone: MOCK_ADMIN_DRIVER.user.phone,
  },
};

async function installAdminApiMocks(context, baseUrl) {
  await context.addCookies([
    {
      name: 'sf_csrf_token',
      value: 'e2e-admin-csrf',
      url: baseUrl,
    },
  ]);

  await context.route('**/api/v1/**', async (route) => {
    const url = route.request().url();
    const pathname = new URL(url).pathname.replace(/^\/api\/v1/, '');
    const method = route.request().method().toUpperCase();
    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
    const pageOf = (items) => ({
      items,
      total: items.length,
      page: 1,
      limit: 20,
      totalPages: 1,
    });

    if (pathname === '/settings/public' || pathname === '/admin/settings') {
      await json(MOCK_PUBLIC_BRANDING);
      return;
    }
    if (pathname === '/auth/me') {
      await json({ user: MOCK_ADMIN_USER });
      return;
    }
    if (pathname === '/realtime/snapshot') {
      await json({
        role: 'ADMIN',
        generatedAtUtc: new Date().toISOString(),
        fleet: {
          items: [MOCK_LIVE_POSITION],
          total: 1,
          summary: { LIVE: 1, STALE: 0, OFFLINE: 0, UNKNOWN: 0 },
        },
        openOutages: [],
      });
      return;
    }
    if (pathname === '/admin/gps/positions/live') {
      await json({
        items: [MOCK_LIVE_POSITION],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
        summary: { LIVE: 1, STALE: 0, OFFLINE: 0, UNKNOWN: 0 },
        generatedAtUtc: new Date().toISOString(),
      });
      return;
    }
    if (/^\/admin\/gps\/vehicles\/[^/]+\/history$/.test(pathname)) {
      await json({
        vehicleId: MOCK_ADMIN_VEHICLE.id,
        items: [],
        total: 0,
        page: 1,
        limit: 50,
        totalPages: 1,
      });
      return;
    }
    if (pathname === '/admin/vehicles') {
      await json(pageOf([MOCK_ADMIN_VEHICLE]));
      return;
    }
    if (/^\/admin\/vehicles\/[^/]+\/assignments$/.test(pathname)) {
      await json([]);
      return;
    }
    if (pathname === '/admin/drivers') {
      await json(pageOf([MOCK_ADMIN_DRIVER]));
      return;
    }
    if (pathname === '/admin/routes') {
      await json(pageOf([MOCK_ADMIN_ROUTE]));
      return;
    }
    if (/^\/admin\/routes\/[^/]+\/stops$/.test(pathname)) {
      await json(MOCK_ADMIN_ROUTE.stops);
      return;
    }
    if (pathname === '/admin/trips') {
      await json(pageOf([MOCK_ADMIN_TRIP]));
      return;
    }
    if (pathname === '/admin/bookings') {
      await json(pageOf([MOCK_ADMIN_BOOKING]));
      return;
    }
    if (/^\/admin\/bookings\/[^/]+\/cancel$/.test(pathname) && method === 'POST') {
      await json({
        booking: { ...MOCK_ADMIN_BOOKING, status: 'CANCELLED', cancellationReason: 'إلغاء تشغيلي' },
        cancellation: {
          penaltyPercent: 0,
          penaltyEgp: '0.00',
          refundEligibleEgp: '170.00',
          policyHoursBeforeDeparture: 24,
        },
      });
      return;
    }
    if (/^\/admin\/vehicles\/[^/]+\/assign-driver$/.test(pathname) && method === 'POST') {
      await json({
        id: 'assign-e2e-2',
        vehicleId: MOCK_ADMIN_VEHICLE.id,
        driverId: MOCK_ADMIN_DRIVER.id,
        assignedAt: new Date().toISOString(),
        unassignedAt: null,
        isCurrent: true,
        notes: 'تعيين E2E',
        createdAt: new Date().toISOString(),
      });
      return;
    }
    if (/^\/admin\/vehicles\/[^/]+\/manual-location$/.test(pathname) && method === 'PATCH') {
      const body = route.request().postDataJSON() ?? {};
      const cleared = body?.clearLocation === true;
      await json({
        ...MOCK_ADMIN_VEHICLE,
        lastLatitude: cleared ? null : (body?.latitude ?? MOCK_ADMIN_VEHICLE.lastLatitude),
        lastLongitude: cleared ? null : (body?.longitude ?? MOCK_ADMIN_VEHICLE.lastLongitude),
        locationFreshness: cleared ? 'UNKNOWN' : 'LIVE',
        positionSource: cleared ? null : 'MANUAL_ADMIN',
        manualZoneNameAr: cleared ? null : (body?.zoneNameAr ?? 'رمسيس'),
        isManualDispatchEnabled:
          typeof body?.isManualDispatchEnabled === 'boolean'
            ? body.isManualDispatchEnabled
            : MOCK_ADMIN_VEHICLE.isManualDispatchEnabled,
        telemetryMode: cleared ? 'UNPINNED' : 'MANUAL',
      });
      return;
    }
    if (pathname === '/admin/trip-requests') {
      await json(
        pageOf([
          {
            id: '01950000-0000-7000-8000-000000000701',
            customerId: MOCK_ADMIN_BOOKING.customerId,
            bookingType: 'FULL_VEHICLE',
            seatCount: 6,
            status: 'OPEN',
            pickupAddress: 'مدينة نصر',
            pickupLat: 30.0561,
            pickupLng: 31.3301,
            destinationAddress: 'مطار القاهرة',
            destinationLat: 30.1219,
            destinationLng: 31.4056,
            requestedPickupAt: '2026-12-10T12:00:00.000Z',
            preferredPaymentMethod: 'ONLINE',
            quotedPrice: '480.00',
            currency: 'EGP',
            notes: null,
            expiresAt: '2026-12-10T11:30:00.000Z',
            acceptedByDriverId: null,
            reviewedByUserId: null,
            acceptedAt: null,
            rejectionReason: null,
            tripId: null,
            version: 1,
            createdAt: '2026-12-09T09:00:00.000Z',
            updatedAt: '2026-12-09T09:00:00.000Z',
            customer: MOCK_ADMIN_BOOKING.customer,
            acceptedByDriver: null,
            reviewedByUser: null,
            trip: null,
            booking: null,
          },
        ]),
      );
      return;
    }
    if (pathname === '/admin/users') {
      await json(
        pageOf([
          { ...MOCK_ADMIN_USER, archivedAt: null, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z' },
          { ...MOCK_ADMIN_DRIVER.user, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z' },
          {
            ...MOCK_ADMIN_BOOKING.customer,
            primaryRole: 'CUSTOMER',
            status: 'ACTIVE',
            preferredLocale: 'ar',
            archivedAt: null,
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-09T09:00:00.000Z',
          },
        ]),
      );
      return;
    }
    if (pathname === '/admin/payments') {
      await json(pageOf([MOCK_ADMIN_PAYMENT]));
      return;
    }
    if (pathname.startsWith('/admin/payments/')) {
      await json(MOCK_ADMIN_PAYMENT);
      return;
    }
    if (pathname === '/admin/pricing-rules') {
      await json(
        pageOf([
          {
            id: '01950000-0000-7000-8000-000000000901',
            nameAr: 'تعريفة المطار المرنة',
            nameEn: 'Airport Flexible Tariff',
            tripKind: 'FLEXIBLE_TRIP',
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
          },
        ]),
      );
      return;
    }
    if (pathname === '/admin/matching/weights') {
      await json({
        etaWeight: 0.35,
        detourWeight: 0.25,
        corridorAlignmentWeight: 0.2,
        freshnessWeight: 0.1,
        capacityFitWeight: 0.1,
        stalePenalty: 0.4,
        allowStaleVehicles: false,
        maxDetourMeters: 5000,
        maxPickupDistanceMeters: 15000,
      });
      return;
    }
    if (pathname === '/admin/notifications') {
      await json(
        pageOf([
          {
            id: '01950000-0000-7000-8000-000000001001',
            userId: MOCK_ADMIN_BOOKING.customerId,
            type: 'BOOKING_CONFIRMED',
            channel: 'WHATSAPP',
            deliveryStatus: 'SENT',
            titleAr: 'تأكيد الحجز',
            bodyAr: 'تم تأكيد الحجز بنجاح',
            entityType: 'Booking',
            entityId: MOCK_ADMIN_BOOKING.id,
            payload: null,
            readAt: null,
            sentAt: '2026-12-09T09:01:00.000Z',
            failureReason: null,
            retryCount: 0,
            createdAt: '2026-12-09T09:00:00.000Z',
            updatedAt: '2026-12-09T09:01:00.000Z',
            user: {
              id: MOCK_ADMIN_BOOKING.customerId,
              fullName: 'سارة محمود',
              phone: '+201012345678',
              primaryRole: 'CUSTOMER',
            },
          },
        ]),
      );
      return;
    }
    if (pathname === '/admin/gps/health') {
      await json({
        provider: 'manual',
        configured: true,
        healthy: true,
        circuitState: 'CLOSED',
        lastSuccessfulSyncAt: null,
        consecutiveFailures: 0,
        lastErrorAt: null,
        reasonCode: 'MANUAL_OPERATIONS_MODE',
        capabilities: {
          supportsWebhooks: false,
          supportsBulkPositions: false,
          supportsHistory: false,
          recommendedPollIntervalSeconds: 60,
          maxRequestsPerMinute: 60,
        },
        activeOutage: null,
        recentOutages: [],
        devicesSummary: {
          totalDevices: 0,
          activeDevices: 0,
          linkedDevices: 0,
          countsByFreshness: {
            LIVE: 1,
            STALE: 0,
            OFFLINE: 0,
            UNKNOWN: 0,
          },
        },
      });
      return;
    }
    if (pathname === '/admin/gps/devices') {
      await json(
        pageOf([
          {
            id: '01950000-0000-7000-8000-000000001101',
            providerKey: 'ITRACK',
            externalDeviceId: 'ITRACK-011',
            imei: '356789012345678',
            label: 'جهاز الحافلة 07',
            vehicleId: MOCK_ADMIN_VEHICLE.id,
            isActive: true,
            lastSeenAt: new Date().toISOString(),
            lastFreshness: 'LIVE',
            metadata: null,
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-09T09:00:00.000Z',
            vehicle: MOCK_ADMIN_VEHICLE,
          },
        ]),
      );
      return;
    }
    if (pathname === '/admin/gps/outages') {
      await json(pageOf([]));
      return;
    }
    if (pathname === '/admin/roles') {
      await json([
        {
          id: 'role-admin-1',
          key: 'ADMIN',
          baseRole: 'ADMIN',
          nameAr: 'مدير النظام',
          nameEn: 'Administrator',
          description: 'صلاحيات إدارة المنصة الكاملة',
          isSystem: true,
          permissions: ['roles:manage', 'settings:manage', 'vehicles:read', 'vehicles:manage'],
        },
      ]);
      return;
    }
    if (pathname === '/admin/permissions') {
      await json([
        { code: 'roles:manage', resource: 'roles', action: 'manage', description: 'إدارة الأدوار والصلاحيات' },
        { code: 'settings:manage', resource: 'settings', action: 'manage', description: 'تعديل الإعدادات' },
        { code: 'vehicles:read', resource: 'vehicles', action: 'read', description: 'عرض المركبات' },
        { code: 'vehicles:manage', resource: 'vehicles', action: 'manage', description: 'إدارة المركبات' },
      ]);
      return;
    }
    if (pathname === '/admin/audit-logs') {
      await json(
        pageOf([
          {
            id: '01950000-0000-7000-8000-000000001201',
            actorUserId: MOCK_ADMIN_USER.id,
            actorRole: 'ADMIN',
            action: 'VEHICLE_DRIVER_ASSIGNED',
            entityType: 'Vehicle',
            entityId: MOCK_ADMIN_VEHICLE.id,
            beforeState: null,
            afterState: { driverId: MOCK_ADMIN_DRIVER.id },
            ipAddress: '127.0.0.1',
            userAgent: 'Playwright',
            traceId: 'trace-e2e-1',
            createdAt: '2026-12-09T09:30:00.000Z',
          },
        ]),
      );
      return;
    }

    if (method !== 'GET') {
      await json({ ok: true });
      return;
    }
    await json({});
  });
}

const MOCK_PUBLIC_BRANDING = {
  companyName: 'هاي سبيد للنقل',
  logoUrl: null,
  contactPhone: '+201099887766',
  contactEmail: 'care@smartfleet.eg',
  supportWhatsapp: '+201099887766',
  currency: 'EGP',
  timezone: 'Africa/Cairo',
  defaultLocale: 'ar',
  holdTtlSeconds: 600,
  cancellationCutoffMinutes: 60,
};

const MOCK_PUBLIC_ROUTE = {
  id: '11111111-1111-4111-8111-111111111111',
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
      id: '44444444-4444-4444-8444-444444444441',
      routeId: '11111111-1111-4111-8111-111111111111',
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
      id: '44444444-4444-4444-8444-444444444442',
      routeId: '11111111-1111-4111-8111-111111111111',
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

const MOCK_PUBLIC_TRIP = {
  id: '22222222-2222-4222-8222-222222222222',
  tripKind: 'FIXED_ROUTE',
  status: 'SCHEDULED',
  routeId: MOCK_PUBLIC_ROUTE.id,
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
    id: MOCK_PUBLIC_ROUTE.id,
    code: MOCK_PUBLIC_ROUTE.code,
    nameAr: MOCK_PUBLIC_ROUTE.nameAr,
    nameEn: MOCK_PUBLIC_ROUTE.nameEn,
    estimatedDurationMinutes: 35,
  },
};

async function installPublicApiMocks(context) {
  await context.route('**/api/v1/**', async (route) => {
    const url = route.request().url();
    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    if (url.endsWith('/settings/public')) {
      await json(MOCK_PUBLIC_BRANDING);
      return;
    }
    if (url.includes('/routes')) {
      await json({ items: [MOCK_PUBLIC_ROUTE], total: 1, page: 1, limit: 50, totalPages: 1 });
      return;
    }
    if (url.includes('/trips')) {
      await json({ items: [MOCK_PUBLIC_TRIP], total: 1, page: 1, limit: 50, totalPages: 1 });
      return;
    }
    if (url.endsWith('/matching/search')) {
      await json({
        etaSource: 'ESTIMATED_FALLBACK',
        degradedMode: true,
        degradedReason: 'MAPS_KEY_MISSING',
        generatedAtUtc: new Date().toISOString(),
        totalCandidates: 1,
        eligibleCount: 1,
        excludedCount: 0,
        results: [
          {
            vehicleId: '88888888-8888-4888-8888-888888888881',
            tripId: MOCK_PUBLIC_TRIP.id,
            tripKind: 'FIXED_ROUTE',
            tripStatus: 'SCHEDULED',
            scheduledDepartureAt: MOCK_PUBLIC_TRIP.scheduledDepartureAt,
            route: MOCK_PUBLIC_ROUTE,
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
            locationFreshness: 'LIVE',
            lastGpsRecordedAt: new Date(Date.now() - 25_000).toISOString(),
          },
        ],
      });
      return;
    }
    if (url.endsWith('/bookings/quote')) {
      await json({
        pricingSource: 'FIXED_TRIP',
        pricingRuleId: null,
        tripId: MOCK_PUBLIC_TRIP.id,
        tripKind: 'FIXED_ROUTE',
        bookingType: 'SEAT',
        seatCount: 1,
        unitPrice: '85.00',
        totalAmount: '85.00',
        currency: 'EGP',
        availableSeats: 14,
        distanceKm: null,
      });
      return;
    }
    await json({}, 200);
  });
}

const MOCK_DRIVER_USER = {
  id: '10101010-1010-4010-8010-101010101010',
  email: 'karim.driver@smartfleet.eg',
  phone: '+201022334455',
  fullName: 'كريم عبد الرحمن',
  primaryRole: 'DRIVER',
  status: 'ACTIVE',
  preferredLocale: 'ar',
  driverId: '20202020-2020-4020-8020-202020202020',
  permissions: [
    'profile:read',
    'driver:self:read',
    'driver:self:vehicle:read',
    'driver:self:vehicle:update',
    'trips:read',
    'trips:execute',
    'bookings:read_assigned',
    'trip_requests:read_open',
    'trip_requests:accept',
    'payments:collect_cash',
    'notifications:read_own',
  ],
};

const MOCK_DRIVER_VEHICLE = {
  id: '30303030-3030-4030-8030-303030303030',
  plateNumber: 'س م أ 4821',
  fleetCode: 'BUS-CAIRO-07',
  make: 'Toyota',
  model: 'HiAce',
  modelYear: 2024,
  color: 'أبيض',
  vehicleType: 'MICROBUS',
  seatCapacity: 14,
  status: 'ACTIVE',
  lastLatitude: 29.972,
  lastLongitude: 31.281,
  lastSpeedKmh: 45,
  lastHeadingDeg: 90,
  lastGpsRecordedAt: new Date(Date.now() - 20_000).toISOString(),
  lastGpsReceivedAt: new Date(Date.now() - 18_000).toISOString(),
  locationFreshness: 'LIVE',
  positionSource: 'MANUAL_ADMIN',
  manualZoneNameAr: 'المعادي',
  isManualDispatchEnabled: true,
  telemetryMode: 'MANUAL',
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
};

const MOCK_DRIVER_TRIP = {
  id: '50505050-5050-4050-8050-505050505051',
  tripKind: 'FIXED_ROUTE',
  status: 'READY',
  routeId: MOCK_PUBLIC_ROUTE.id,
  vehicleId: MOCK_DRIVER_VEHICLE.id,
  driverId: MOCK_DRIVER_USER.driverId,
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
  bookedSeatsCount: 2,
  availableSeats: 12,
  seatPrice: '85.00',
  fullVehiclePrice: '720.00',
  allowSeatBooking: true,
  allowFullVehicleBooking: true,
  cancellationReason: null,
  route: MOCK_PUBLIC_TRIP.route,
  vehicle: MOCK_DRIVER_VEHICLE,
};

const MOCK_DRIVER_MANIFEST_BOOKING = {
  bookingId: '60606060-6060-4060-8060-606060606061',
  bookingCode: 'SF-CASH-101',
  bookingType: 'SEAT',
  status: 'CONFIRMED',
  paymentMethod: 'CASH',
  paymentStatus: 'UNPAID',
  seatCount: 2,
  seatNumbers: [1, 2],
  totalAmount: '170.00',
  currency: 'EGP',
  notes: null,
  pickupAddress: 'محطة المعادي',
  dropoffAddress: 'محطة التسعين التجمع الخامس',
  pickupStop: MOCK_PUBLIC_ROUTE.stops[0],
  dropoffStop: MOCK_PUBLIC_ROUTE.stops[1],
  confirmedAt: '2026-12-09T09:00:00.000Z',
  createdAt: '2026-12-09T09:00:00.000Z',
  passenger: {
    fullName: 'أحمد حسن',
    phone: '+201055544433',
  },
};

async function installDriverApiMocks(context, baseUrl) {
  await context.addCookies([
    {
      name: 'sf_csrf_token',
      value: 'e2e-driver-csrf',
      url: baseUrl,
    },
  ]);

  await context.route('**/api/v1/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method().toUpperCase();
    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    if (url.endsWith('/settings/public')) {
      await json(MOCK_PUBLIC_BRANDING);
      return;
    }
    if (url.endsWith('/auth/me')) {
      await json({ user: MOCK_DRIVER_USER });
      return;
    }
    if (url.endsWith('/driver/me')) {
      await json({
        id: MOCK_DRIVER_USER.driverId,
        userId: MOCK_DRIVER_USER.id,
        licenseNumber: 'DL-EG-998811',
        licenseExpiryAt: '2028-06-30T00:00:00.000Z',
        nationalIdLast4: '4321',
        status: 'ACTIVE',
        isAvailableForFlexible: true,
        notes: null,
        archivedAt: null,
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-08T10:00:00.000Z',
        user: {
          id: MOCK_DRIVER_USER.id,
          fullName: MOCK_DRIVER_USER.fullName,
          phone: MOCK_DRIVER_USER.phone,
          email: MOCK_DRIVER_USER.email,
          primaryRole: 'DRIVER',
          status: 'ACTIVE',
          preferredLocale: 'ar',
          archivedAt: null,
        },
        currentAssignment: {
          id: 'assign-1',
          vehicleId: MOCK_DRIVER_VEHICLE.id,
          assignedAt: '2026-12-05T08:00:00.000Z',
          isCurrent: true,
          notes: null,
          vehicle: MOCK_DRIVER_VEHICLE,
        },
      });
      return;
    }
    if (url.endsWith('/driver/me/vehicle/location') && method === 'PATCH') {
      const body = route.request().postDataJSON() ?? {};
      await json({
        ...MOCK_DRIVER_VEHICLE,
        lastLatitude: body?.latitude ?? 30.0626,
        lastLongitude: body?.longitude ?? 31.2497,
        lastGpsRecordedAt: new Date().toISOString(),
        lastGpsReceivedAt: new Date().toISOString(),
        locationFreshness: 'LIVE',
        positionSource: 'MANUAL_DRIVER',
        manualZoneNameAr: body?.hubCode ? 'رمسيس' : 'تحديث موقع السائق',
        telemetryMode: 'MANUAL',
      });
      return;
    }
    if (url.endsWith('/driver/me/vehicle')) {
      await json({
        driverId: MOCK_DRIVER_USER.driverId,
        assigned: true,
        assignment: {
          id: 'assign-1',
          vehicleId: MOCK_DRIVER_VEHICLE.id,
          assignedAt: '2026-12-05T08:00:00.000Z',
          isCurrent: true,
          notes: null,
        },
        vehicle: MOCK_DRIVER_VEHICLE,
      });
      return;
    }
    if (url.includes('/driver/trip-requests/open')) {
      await json({
        eligible: true,
        ineligibilityReason: null,
        items: [
          {
            id: '70707070-7070-4070-8070-707070707071',
            bookingType: 'SEAT',
            seatCount: 2,
            status: 'OPEN',
            pickupAddress: 'شارع 9 المعادي',
            pickupLat: 29.9602,
            pickupLng: 31.2569,
            destinationAddress: 'مطار القاهرة صالة 3',
            destinationLat: 30.1219,
            destinationLng: 31.4056,
            requestedPickupAt: '2026-12-10T11:30:00.000Z',
            preferredPaymentMethod: 'CASH',
            quotedPrice: '240.00',
            currency: 'EGP',
            notes: 'حقيبتا سفر',
            expiresAt: new Date(Date.now() + 8 * 60_000).toISOString(),
            version: 1,
            createdAt: '2026-12-10T11:00:00.000Z',
            customerName: 'طارق فؤاد',
            distanceToPickupKm: '1.80',
          },
        ],
        total: 1,
        page: 1,
        limit: 50,
        totalPages: 1,
      });
      return;
    }
    if (url.includes('/driver/trips/') && url.includes('/bookings')) {
      const isPrimaryTrip = url.includes(MOCK_DRIVER_TRIP.id);
      await json({
        tripId: isPrimaryTrip
          ? MOCK_DRIVER_TRIP.id
          : '50505050-5050-4050-8050-505050505052',
        items: isPrimaryTrip ? [MOCK_DRIVER_MANIFEST_BOOKING] : [],
        total: isPrimaryTrip ? 1 : 0,
        page: 1,
        limit: 100,
        totalPages: 1,
      });
      return;
    }
    if (url.includes('/driver/trips/') && url.endsWith('/status') && method === 'POST') {
      await json({ ...MOCK_DRIVER_TRIP, status: 'IN_PROGRESS' });
      return;
    }
    if (url.includes('/driver/trips')) {
      await json({
        items: [
          MOCK_DRIVER_TRIP,
          {
            ...MOCK_DRIVER_TRIP,
            id: '50505050-5050-4050-8050-505050505052',
            status: 'COMPLETED',
          },
        ],
        total: 2,
        page: 1,
        limit: 50,
        totalPages: 1,
      });
      return;
    }
    if (url.includes('/driver/payments/') && url.endsWith('/collect-cash') && method === 'POST') {
      await json({
        payment: {
          id: 'pay-cash-1',
          bookingId: MOCK_DRIVER_MANIFEST_BOOKING.bookingId,
          merchantOrderId: 'ORD-1',
          method: 'CASH',
          providerKey: 'cash',
          providerReference: null,
          status: 'PAID',
          amount: '170.00',
          refundedAmount: '0.00',
          currency: 'EGP',
          collectedByUserId: MOCK_DRIVER_USER.id,
          collectedAt: new Date().toISOString(),
          receiptReference: 'REC-E2E-1',
          expiresAt: null,
          paidAt: new Date().toISOString(),
          metadata: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        bookingId: MOCK_DRIVER_MANIFEST_BOOKING.bookingId,
        bookingCode: MOCK_DRIVER_MANIFEST_BOOKING.bookingCode,
        bookingStatus: 'CONFIRMED',
        bookingPaymentStatus: 'PAID',
      });
      return;
    }
    if (url.includes('/notifications/me')) {
      await json({
        items: [
          {
            id: '80808080-8080-4080-8080-808080808081',
            userId: MOCK_DRIVER_USER.id,
            type: 'DRIVER_ACCEPTED',
            channel: 'IN_APP',
            deliveryStatus: 'SENT',
            titleAr: 'تم تعيين رحلة جديدة لك',
            bodyAr: 'رحلة المعادي — التجمع الخامس مجدولة للانطلاق',
            entityType: 'Trip',
            entityId: MOCK_DRIVER_TRIP.id,
            payload: null,
            readAt: null,
            sentAt: '2026-12-09T08:00:00.000Z',
            failureReason: null,
            retryCount: 0,
            createdAt: '2026-12-09T08:00:00.000Z',
            updatedAt: '2026-12-09T08:00:00.000Z',
          },
        ],
        total: 1,
        unreadCount: 1,
        page: 1,
        limit: 50,
        totalPages: 1,
      });
      return;
    }
    if (url.includes('/routes/')) {
      await json(MOCK_PUBLIC_ROUTE);
      return;
    }
    await json({}, 200);
  });
}

const MOCK_CUSTOMER_USER = {
  id: '01950000-0000-7000-8000-000000000003',
  email: 'sara@example.com',
  phone: '+201012345678',
  fullName: 'سارة محمود',
  primaryRole: 'CUSTOMER',
  status: 'ACTIVE',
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
    'notifications:read_own',
  ],
};

const MOCK_CUSTOMER_BOOKING_DETAIL = {
  ...MOCK_ADMIN_BOOKING,
  id: '99999999-9999-4999-8999-999999999901',
  bookingCode: 'SF-CUST-E2E-1',
  paymentMethod: 'CASH',
  paymentStatus: 'UNPAID',
  seatCount: 1,
  totalAmount: '85.00',
  seatNumbers: [1],
  trip: {
    ...MOCK_PUBLIC_TRIP,
    bookedSeatsCount: 1,
    availableSeats: 13,
  },
  pickupStop: MOCK_PUBLIC_ROUTE.stops[0],
  dropoffStop: MOCK_PUBLIC_ROUTE.stops[1],
  statusHistory: [
    {
      id: 'hist-1',
      fromStatus: null,
      toStatus: 'CONFIRMED',
      reason: 'تم تأكيد الحجز النقدي',
      createdAt: new Date().toISOString(),
    },
  ],
  cancellationQuote: {
    penaltyPercent: 0,
    penaltyEgp: '0.00',
    refundEligibleEgp: '0.00',
    policyHoursBeforeDeparture: 24,
  },
};

async function installCustomerApiMocks(context, baseUrl) {
  await context.addCookies([
    {
      name: 'sf_csrf_token',
      value: 'e2e-cust-csrf',
      url: baseUrl,
    },
  ]);

  await context.route('**/api/v1/**', async (route) => {
    const url = route.request().url();
    const pathname = new URL(url).pathname.replace(/^\/api\/v1/, '');
    const method = route.request().method().toUpperCase();
    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    if (pathname === '/settings/public') {
      await json(MOCK_PUBLIC_BRANDING);
      return;
    }
    if (pathname === '/auth/me') {
      await json({ user: MOCK_CUSTOMER_USER });
      return;
    }
    if (pathname === '/realtime/snapshot') {
      await json({
        role: 'CUSTOMER',
        generatedAtUtc: new Date().toISOString(),
        activeBookings: [MOCK_CUSTOMER_BOOKING_DETAIL],
      });
      return;
    }
    if (pathname === '/routes') {
      await json({ items: [MOCK_PUBLIC_ROUTE], total: 1, page: 1, limit: 50, totalPages: 1 });
      return;
    }
    if (pathname === '/trips') {
      await json({ items: [MOCK_PUBLIC_TRIP], total: 1, page: 1, limit: 50, totalPages: 1 });
      return;
    }
    if (pathname === '/matching/search') {
      await json({
        etaSource: 'ESTIMATED_FALLBACK',
        degradedMode: true,
        degradedReason: 'MAPS_KEY_MISSING',
        generatedAtUtc: new Date().toISOString(),
        totalCandidates: 1,
        eligibleCount: 1,
        excludedCount: 0,
        results: [
          {
            vehicleId: '88888888-8888-4888-8888-888888888881',
            tripId: MOCK_PUBLIC_TRIP.id,
            tripKind: 'FIXED_ROUTE',
            tripStatus: 'SCHEDULED',
            scheduledDepartureAt: MOCK_PUBLIC_TRIP.scheduledDepartureAt,
            route: MOCK_PUBLIC_ROUTE,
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
            locationFreshness: 'LIVE',
            lastGpsRecordedAt: new Date(Date.now() - 25_000).toISOString(),
          },
        ],
      });
      return;
    }
    if (pathname === '/bookings/quote') {
      await json({
        pricingSource: 'FIXED_TRIP',
        pricingRuleId: null,
        tripId: MOCK_PUBLIC_TRIP.id,
        tripKind: 'FIXED_ROUTE',
        bookingType: 'SEAT',
        seatCount: 1,
        unitPrice: '85.00',
        totalAmount: '85.00',
        currency: 'EGP',
        availableSeats: 14,
        distanceKm: null,
      });
      return;
    }
    if (pathname === '/bookings' && method === 'POST') {
      const idemp = route.request().headers()['idempotency-key'];
      if (!idemp) {
        await json({ statusCode: 400, message: 'Idempotency-Key header required' }, 400);
        return;
      }
      await json(MOCK_CUSTOMER_BOOKING_DETAIL, 201);
      return;
    }
    if (pathname === '/bookings/me') {
      await json({
        items: [MOCK_CUSTOMER_BOOKING_DETAIL],
        total: 1,
        page: 1,
        limit: 50,
        totalPages: 1,
      });
      return;
    }
    if (pathname === `/bookings/${MOCK_CUSTOMER_BOOKING_DETAIL.id}`) {
      await json(MOCK_CUSTOMER_BOOKING_DETAIL);
      return;
    }
    if (pathname === `/bookings/${MOCK_CUSTOMER_BOOKING_DETAIL.id}/payment-status`) {
      await json({
        bookingId: MOCK_CUSTOMER_BOOKING_DETAIL.id,
        bookingCode: MOCK_CUSTOMER_BOOKING_DETAIL.bookingCode,
        bookingStatus: 'CONFIRMED',
        paymentMethod: 'CASH',
        paymentStatus: 'UNPAID',
        totalAmount: '85.00',
        currency: 'EGP',
        holdExpiresAt: null,
        confirmedAt: MOCK_CUSTOMER_BOOKING_DETAIL.confirmedAt,
        latestPayment: null,
        payments: [],
      });
      return;
    }
    if (pathname === '/trip-requests/me') {
      await json({ items: [], total: 0, page: 1, limit: 50, totalPages: 1 });
      return;
    }
    if (pathname === '/notifications/me') {
      await json({ items: [], total: 0, unreadCount: 0, page: 1, limit: 20, totalPages: 1 });
      return;
    }
    await json({}, 200);
  });
}

function resolveChromiumPath() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    'C:/Users/w.i/AppData/Local/ms-playwright/chromium-1254/chrome-win64/chrome.exe',
    'C:/Users/w.i/AppData/Local/ms-playwright/chromium-1217/chrome-win64/chrome.exe',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  try {
    const fallbackPath = chromium.executablePath();
    if (fallbackPath && fs.existsSync(fallbackPath)) {
      return fallbackPath;
    }
  } catch {
    // Ignore when Playwright-managed browser binary is absent
  }

  throw new Error(`No cached Chromium binary found. Checked: ${candidates.join(', ')}`);
}

function getAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind ephemeral port'));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function waitForServer(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Next.js server at ${url}`);
}

async function run() {
  const nextBin = path.join(webRoot, 'node_modules', 'next', 'dist', 'bin', 'next');
  if (!fs.existsSync(path.join(webRoot, '.next'))) {
    throw new Error('apps/web/.next build not found. Run `pnpm.cmd --filter @smart-fleet/web build` first.');
  }

  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const serverProc = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: webRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverLogs = '';
  serverProc.stdout.on('data', (chunk) => {
    serverLogs += chunk.toString();
  });
  serverProc.stderr.on('data', (chunk) => {
    serverLogs += chunk.toString();
  });

  let browser;
  try {
    await waitForServer(`${baseUrl}/`);
    const executablePath = resolveChromiumPath();
    browser = await chromium.launch({
      executablePath,
      headless: true,
    });

    const results = [];

    for (const route of ROUTES) {
      for (const viewport of VIEWPORTS) {
        const context = await browser.newContext({
          viewport,
          locale: 'ar-EG',
        });
        await installPublicApiMocks(context);
        const page = await context.newPage();
        const consoleErrors = [];
        const pageErrors = [];

        page.on('console', (msg) => {
          if (msg.type() === 'error') {
            consoleErrors.push(msg.text());
          }
        });
        page.on('pageerror', (err) => {
          pageErrors.push(err.message);
        });

        await page.goto(`${baseUrl}${route}`, { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        if (route === '/book' || route === '/trips') {
          await page.getByTestId('booking-sticky-cta').waitFor({ state: 'visible', timeout: 5000 });
          await page.locator('[aria-label="الرحلات الثابتة المتاحة"]').waitFor({ state: 'visible', timeout: 5000 });
        }

        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          const lang = doc.getAttribute('lang');
          const dir = doc.getAttribute('dir');
          const scrollWidth = doc.scrollWidth;
          const clientWidth = doc.clientWidth;

          const touchTargets = Array.from(
            document.querySelectorAll(
              'button, header a[href], main a[href], [data-testid="driver-bottom-nav"] a, [data-testid="booking-sticky-cta"] button, [data-testid="bottom-sheet-handle"]',
            ),
          ).filter((el) => {
            if (el.classList.contains('visually-hidden')) return false;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
          });
          const minTargetHeight = touchTargets.reduce((min, el) => {
            const h = el.getBoundingClientRect().height;
            return h > 0 ? Math.min(min, h) : min;
          }, Infinity);

          return {
            lang,
            dir,
            scrollWidth,
            clientWidth,
            overflowPx: scrollWidth - clientWidth,
            touchTargetCount: touchTargets.length,
            minTargetHeight: Number.isFinite(minTargetHeight) ? Math.round(minTargetHeight * 10) / 10 : null,
          };
        });

        if (metrics.lang !== 'ar' || metrics.dir !== 'rtl') {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: expected lang="ar" dir="rtl", got lang="${metrics.lang}" dir="${metrics.dir}"`,
          );
        }
        if (metrics.scrollWidth > metrics.clientWidth) {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: horizontal overflow ${metrics.scrollWidth} > ${metrics.clientWidth}`,
          );
        }
        if (metrics.minTargetHeight === null || metrics.minTargetHeight < 44) {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: minimum interactive target height ${metrics.minTargetHeight}px < 44px`,
          );
        }
        if (consoleErrors.length > 0 || pageErrors.length > 0) {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: console/page errors: ${[...consoleErrors, ...pageErrors].join('; ')}`,
          );
        }

        // Interactive QA checks on /design-system at representative compact mobile & desktop widths
        if (route === '/design-system' && (viewport.width === 320 || viewport.width === 375 || viewport.width === 1280)) {
          // 1. BottomSheet snap toggle
          const sheet = page.getByTestId('bottom-sheet');
          const handle = page.getByTestId('bottom-sheet-handle');
          const initialSnap = await sheet.getAttribute('data-snap');
          await handle.click();
          const nextSnap = await sheet.getAttribute('data-snap');
          if (initialSnap === nextSnap) {
            throw new Error(`BottomSheet snap did not change on click at ${viewport.width}px`);
          }

          // 2. Driver dark surface token specificity check
          const driverDarkBtn = page.getByRole('button', { name: 'الوضع الليلي للسائق' });
          await driverDarkBtn.click();
          const driverBg = await page.evaluate(() => {
            const box = document.querySelector('[data-testid="driver-surface-preview"]');
            if (!box) return null;
            return getComputedStyle(box).getPropertyValue('--bg-canvas').trim();
          });
          if (driverBg !== '#060E1B') {
            throw new Error(`Expected [data-surface="driver"][data-theme="dark"] --bg-canvas=#060E1B, got "${driverBg}"`);
          }
          // Restore light theme for subsequent checks
          await page.getByRole('button', { name: 'الوضع النهاري' }).click();

          // 3. Mobile Admin drawer open/close check (< 1024px)
          if (viewport.width < 1024) {
            const menuTrigger = page.getByRole('button', { name: 'فتح قائمة الإدارة' });
            await menuTrigger.click();
            const dialog = page.locator('dialog[open]');
            await dialog.waitFor({ state: 'visible', timeout: 3000 });
            await page.getByRole('button', { name: 'إغلاق قائمة الإدارة' }).click();
            const openCount = await page.locator('dialog[open]').count();
            if (openCount !== 0) {
              throw new Error(`Admin mobile dialog remained open after close at ${viewport.width}px`);
            }
          }
        }

        results.push({
          route,
          viewport: `${viewport.width}x${viewport.height}`,
          lang: metrics.lang,
          dir: metrics.dir,
          scrollWidth: metrics.scrollWidth,
          clientWidth: metrics.clientWidth,
          minTargetHeight: metrics.minTargetHeight ?? 'n/a',
          errors: 0,
        });

        await context.close();
      }
    }

    // Authenticated Customer Interactive Booking & Detail Flow (mobile 390x844, landscape 844x390, desktop 1280x800)
    for (const viewport of [
      { width: 390, height: 844 },
      LANDSCAPE_VIEWPORT,
      { width: 1280, height: 800 },
    ]) {
      const context = await browser.newContext({
        viewport,
        locale: 'ar-EG',
      });
      await installCustomerApiMocks(context, baseUrl);
      const page = await context.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(`${baseUrl}/book`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const ctaBtn = page.getByRole('button', { name: 'تأكيد الحجز' });
      await ctaBtn.waitFor({ state: 'visible', timeout: 7000 });
      const ctaBox = await ctaBtn.boundingBox();
      if (!ctaBox || ctaBox.height < 48) {
        throw new Error(`/book authenticated CTA height ${ctaBox?.height}px < 48px at ${viewport.width}x${viewport.height}`);
      }

      let bookFlowMetrics;
      if (viewport.width < 768) {
        const handle = page.getByTestId('bottom-sheet-handle');
        await handle.click();
        bookFlowMetrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        if (bookFlowMetrics.scrollWidth > bookFlowMetrics.clientWidth) {
          throw new Error(
            `/book @ ${viewport.width}x${viewport.height}: horizontal overflow with expanded BottomSheet (${bookFlowMetrics.scrollWidth} > ${bookFlowMetrics.clientWidth})`,
          );
        }
      } else {
        bookFlowMetrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        if (bookFlowMetrics.scrollWidth > bookFlowMetrics.clientWidth) {
          throw new Error(
            `/book @ ${viewport.width}x${viewport.height}: horizontal overflow (${bookFlowMetrics.scrollWidth} > ${bookFlowMetrics.clientWidth})`,
          );
        }
      }

      await ctaBtn.click();
      await page.waitForURL(`**/bookings/${MOCK_CUSTOMER_BOOKING_DETAIL.id}`, { timeout: 7000 });
      await page.getByText(MOCK_CUSTOMER_BOOKING_DETAIL.bookingCode).waitFor({ state: 'visible', timeout: 7000 });
      const detailMetrics = await page.evaluate(() => ({
        lang: document.documentElement.getAttribute('lang'),
        dir: document.documentElement.getAttribute('dir'),
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      if (detailMetrics.lang !== 'ar' || detailMetrics.dir !== 'rtl') {
        throw new Error(`Customer booking detail @ ${viewport.width}x${viewport.height}: bad RTL`);
      }
      if (detailMetrics.scrollWidth > detailMetrics.clientWidth) {
        throw new Error(
          `Customer booking detail @ ${viewport.width}x${viewport.height}: horizontal overflow ${detailMetrics.scrollWidth} > ${detailMetrics.clientWidth}`,
        );
      }
      if (consoleErrors.length > 0 || pageErrors.length > 0) {
        throw new Error(
          `Customer booking flow @ ${viewport.width}x${viewport.height}: errors: ${[...consoleErrors, ...pageErrors].join('; ')}`,
        );
      }

      results.push({
        route: '/book -> /bookings/[id] (interactive)',
        viewport: `${viewport.width}x${viewport.height}`,
        lang: detailMetrics.lang,
        dir: detailMetrics.dir,
        scrollWidth: Math.max(bookFlowMetrics.scrollWidth, detailMetrics.scrollWidth),
        clientWidth: detailMetrics.clientWidth,
        minTargetHeight: Math.round(ctaBox.height * 10) / 10,
        errors: 0,
      });
      await context.close();
    }

    // Authenticated Driver Mobile-First Portal checks across all 10 viewports + landscape (844x390)
    for (const route of DRIVER_ROUTES) {
      for (const viewport of DRIVER_VIEWPORTS) {
        const context = await browser.newContext({
          viewport,
          locale: 'ar-EG',
        });
        await installDriverApiMocks(context, baseUrl);
        const page = await context.newPage();
        const consoleErrors = [];
        const pageErrors = [];

        page.on('console', (msg) => {
          if (msg.type() === 'error') {
            consoleErrors.push(msg.text());
          }
        });
        page.on('pageerror', (err) => {
          pageErrors.push(err.message);
        });

        await page.goto(`${baseUrl}${route}`, { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        await page.locator('[data-surface="driver"]').waitFor({ state: 'visible', timeout: 5000 });
        await page.getByTestId('driver-bottom-nav').waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('h1').first().waitFor({ state: 'visible', timeout: 5000 });

        if (route === '/driver') {
          const startTripBtn = page.getByRole('button', { name: 'بدء الرحلة' });
          await startTripBtn.waitFor({ state: 'visible', timeout: 5000 });
          const box = await startTripBtn.boundingBox();
          if (!box || box.height < 48) {
            throw new Error(`/driver primary CTA height ${box?.height}px < 48px at ${viewport.width}px`);
          }
          if (viewport.width === 390) {
            const hubBtn = page.getByRole('button', { name: 'رمسيس' });
            await hubBtn.waitFor({ state: 'visible', timeout: 5000 });
            await hubBtn.click();
            await page.getByText('تم تحديث موقعك الحالي: رمسيس').waitFor({ state: 'visible', timeout: 5000 });
          }
        } else if (route === '/driver/requests') {
          const acceptBtn = page.getByRole('button', { name: 'قبول الطلب' });
          await acceptBtn.waitFor({ state: 'visible', timeout: 5000 });
          const box = await acceptBtn.boundingBox();
          if (!box || box.height < 48) {
            throw new Error(`/driver/requests primary CTA height ${box?.height}px < 48px at ${viewport.width}px`);
          }
        } else if (route === '/driver/payments') {
          const collectBtn = page.getByRole('button', { name: 'تحصيل نقدي مؤكد' });
          await collectBtn.waitFor({ state: 'visible', timeout: 5000 });
          const box = await collectBtn.boundingBox();
          if (!box || box.height < 48) {
            throw new Error(`/driver/payments primary CTA height ${box?.height}px < 48px at ${viewport.width}px`);
          }
        } else if (route === '/driver/profile') {
          await page.getByText('س م أ 4821').waitFor({ state: 'visible', timeout: 5000 });
        }

        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          const lang = doc.getAttribute('lang');
          const dir = doc.getAttribute('dir');
          const scrollWidth = doc.scrollWidth;
          const clientWidth = doc.clientWidth;
          const tableCount = document.querySelectorAll('table').length;

          const touchTargets = Array.from(
            document.querySelectorAll(
              'button, header a[href], main a[href], [data-testid="driver-bottom-nav"] a',
            ),
          ).filter((el) => {
            if (el.classList.contains('visually-hidden')) return false;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
          });
          const minTargetHeight = touchTargets.reduce((min, el) => {
            const h = el.getBoundingClientRect().height;
            return h > 0 ? Math.min(min, h) : min;
          }, Infinity);

          return {
            lang,
            dir,
            scrollWidth,
            clientWidth,
            tableCount,
            minTargetHeight: Number.isFinite(minTargetHeight) ? Math.round(minTargetHeight * 10) / 10 : null,
          };
        });

        if (metrics.lang !== 'ar' || metrics.dir !== 'rtl') {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: expected lang="ar" dir="rtl"`,
          );
        }
        if (metrics.tableCount !== 0) {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: expected 0 <table> elements in Driver portal, found ${metrics.tableCount}`,
          );
        }
        if (metrics.scrollWidth > metrics.clientWidth) {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: horizontal overflow ${metrics.scrollWidth} > ${metrics.clientWidth}`,
          );
        }
        if (metrics.minTargetHeight === null || metrics.minTargetHeight < 44) {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: minimum interactive target height ${metrics.minTargetHeight}px < 44px`,
          );
        }

        // Verify cash collection ConfirmDialog + .sf-input-shell at mobile width
        if (route === '/driver/payments' && viewport.width === 320) {
          await page.getByRole('button', { name: 'تحصيل نقدي مؤكد' }).click();
          const dialog = page.locator('dialog[open]');
          await dialog.waitFor({ state: 'visible', timeout: 3000 });
          const cashModalMetrics = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
          }));
          if (cashModalMetrics.scrollWidth > cashModalMetrics.clientWidth) {
            throw new Error(
              `/driver/payments @ 320x640: overflow with open ConfirmDialog (${cashModalMetrics.scrollWidth} > ${cashModalMetrics.clientWidth})`,
            );
          }
          const receiptInput = page.locator('#cash-receipt-ref');
          await receiptInput.fill('REC-QA-320');
          await page.getByRole('button', { name: 'تأكيد التحصيل النقدي' }).click();
          await page.getByText('مدفوع').waitFor({ state: 'visible', timeout: 3000 });
        }

        if (consoleErrors.length > 0 || pageErrors.length > 0) {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: console/page errors: ${[...consoleErrors, ...pageErrors].join('; ')}`,
          );
        }

        results.push({
          route,
          viewport: `${viewport.width}x${viewport.height}`,
          lang: metrics.lang,
          dir: metrics.dir,
          scrollWidth: metrics.scrollWidth,
          clientWidth: metrics.clientWidth,
          minTargetHeight: metrics.minTargetHeight ?? 'n/a',
          errors: 0,
        });

        await context.close();
      }
    }

    // Authenticated Admin Dashboard verification across all 19 routes and 10 viewports + landscape (844x390)
    const adminChecks = [
      ...ADMIN_CORE_ROUTES.flatMap((route) => ADMIN_VIEWPORTS.map((viewport) => ({ route, viewport }))),
      ...ADMIN_SECONDARY_ROUTES.flatMap((route) =>
        ADMIN_SECONDARY_VIEWPORTS.map((viewport) => ({ route, viewport })),
      ),
    ];

    for (const { route, viewport } of adminChecks) {
      const context = await browser.newContext({
        viewport,
        locale: 'ar-EG',
      });
      await installAdminApiMocks(context, baseUrl);
      const page = await context.newPage();
      const consoleErrors = [];
      const pageErrors = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => {
        pageErrors.push(err.message);
      });

      await page.goto(`${baseUrl}${route}`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      await page.locator('[data-surface="admin"]').waitFor({ state: 'visible', timeout: 7000 });
      await page.locator('h1').first().waitFor({ state: 'visible', timeout: 7000 });
      await page.waitForFunction(() => !document.body.textContent?.includes('جارٍ تحميل'), {
        timeout: 7000,
      });
      if (consoleErrors.length > 0 || pageErrors.length > 0) {
        throw new Error(
          `${route} @ ${viewport.width}x${viewport.height}: console/page errors: ${[...consoleErrors, ...pageErrors].join('; ')}`,
        );
      }

      if (route === '/admin' && viewport.width === 1280) {
        await page.getByText('وضع التشغيل: يدوي (بدون GPS خارجي)').first().waitFor({ state: 'visible', timeout: 5000 });
        const svgDir = await page.locator('svg[role="img"][dir="ltr"]').first().getAttribute('dir');
        if (svgDir !== 'ltr') {
          throw new Error(`/admin @ 1280x800: expected 7-day revenue SVG dir="ltr", got "${svgDir}"`);
        }
      }

      if (route === '/admin' && (viewport.width === 320 || viewport.width === 768)) {
        const drawerBtn = page.getByRole('button', { name: 'فتح قائمة الإدارة' });
        const drawerVisible = await drawerBtn.isVisible().catch(() => false);
        if (!drawerVisible) {
          const debugSnapshot = await page.evaluate(() => ({
            url: document.URL,
            h1: document.querySelector('h1')?.textContent ?? null,
            buttons: Array.from(document.querySelectorAll('button')).map((b) => ({
              aria: b.getAttribute('aria-label'),
              text: b.textContent?.trim(),
              hidden: getComputedStyle(b).display,
            })),
            bodySnippet: document.body.innerText.slice(0, 400),
          }));
          throw new Error(
            `Admin drawer toggle button missing on ${route} @ ${viewport.width}x${viewport.height}: ${JSON.stringify(debugSnapshot)}`,
          );
        }
        await drawerBtn.click();
        const drawerDialog = page.locator('dialog[open]');
        await drawerDialog.waitFor({ state: 'visible', timeout: 3000 });
        await page.getByRole('button', { name: 'إغلاق قائمة الإدارة' }).click();
        await drawerDialog.waitFor({ state: 'hidden', timeout: 3000 });
      }

      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const lang = doc.getAttribute('lang');
        const dir = doc.getAttribute('dir');
        const scrollWidth = doc.scrollWidth;
        const clientWidth = doc.clientWidth;

        const rdvTables = Array.from(document.querySelectorAll('table.rdv-table')).map((el) => {
          const thead = el.querySelector('thead');
          return {
            tableDisplay: getComputedStyle(el).display,
            theadDisplay: thead ? getComputedStyle(thead).display : null,
            regionWidth: el.closest('.rdv-region')?.getBoundingClientRect().width ?? 0,
          };
        });

        const tableRegionsWithTabindex = Array.from(
          document.querySelectorAll('div[role="region"][tabindex="0"]'),
        ).filter((el) => {
          const style = getComputedStyle(el);
          return style.display !== 'none' && el.getBoundingClientRect().width > 0;
        });

        const touchTargets = Array.from(
          document.querySelectorAll('button, header a[href], main a[href], dialog a[href]'),
        ).filter((el) => {
          if (el.classList.contains('visually-hidden')) return false;
          const style = getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        const minTargetHeight = touchTargets.reduce((min, el) => {
          const h = el.getBoundingClientRect().height;
          return h > 0 ? Math.min(min, h) : min;
        }, Infinity);

        const overflowCulprits =
          scrollWidth > clientWidth
            ? Array.from(document.querySelectorAll('*'))
                .map((el) => {
                  const r = el.getBoundingClientRect();
                  return r.right > clientWidth + 1 || r.left < -1
                    ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className || '').split(' ').slice(0, 3).join('.')} [${Math.round(r.left)}..${Math.round(r.right)}]`
                    : null;
                })
                .filter(Boolean)
                .slice(0, 5)
            : [];

        return {
          lang,
          dir,
          scrollWidth,
          clientWidth,
          overflowCulprits,
          rdvTables,
          tableRegionCount: tableRegionsWithTabindex.length,
          minTargetHeight: Number.isFinite(minTargetHeight) ? Math.round(minTargetHeight * 10) / 10 : null,
        };
      });

      if (metrics.lang !== 'ar' || metrics.dir !== 'rtl') {
        throw new Error(
          `${route} @ ${viewport.width}x${viewport.height}: expected lang="ar" dir="rtl", got lang="${metrics.lang}" dir="${metrics.dir}"`,
        );
      }
      if (metrics.scrollWidth > metrics.clientWidth) {
        throw new Error(
          `${route} @ ${viewport.width}x${viewport.height}: horizontal overflow ${metrics.scrollWidth} > ${metrics.clientWidth} (${metrics.overflowCulprits.join(' | ')})`,
        );
      }
      if (metrics.minTargetHeight !== null && metrics.minTargetHeight < 44) {
        throw new Error(
          `${route} @ ${viewport.width}x${viewport.height}: minimum interactive target height ${metrics.minTargetHeight}px < 44px`,
        );
      }
      if (ADMIN_TABLE_ROUTES.has(route)) {
        if (metrics.rdvTables.length === 0 || metrics.tableRegionCount === 0) {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: expected ResponsiveDataView <table> inside role="region" tabindex="0"`,
          );
        }
        if (viewport.width < 600) {
          const invalidMobile = metrics.rdvTables.some(
            (t) => t.tableDisplay !== 'block' || t.theadDisplay !== 'none',
          );
          if (invalidMobile) {
            throw new Error(
              `${route} @ ${viewport.width}x${viewport.height}: expected stacked card mode (table: block, thead: none), got ${JSON.stringify(metrics.rdvTables)}`,
            );
          }
        } else if (viewport.width >= 768) {
          const invalidDesktop = metrics.rdvTables.some(
            (t) => t.tableDisplay !== 'table' || t.theadDisplay === 'none',
          );
          if (invalidDesktop) {
            throw new Error(
              `${route} @ ${viewport.width}x${viewport.height}: expected desktop table mode (table: table, visible thead), got ${JSON.stringify(metrics.rdvTables)}`,
            );
          }
        }
      }
      if (consoleErrors.length > 0 || pageErrors.length > 0) {
        throw new Error(
          `${route} @ ${viewport.width}x${viewport.height}: console/page errors: ${[...consoleErrors, ...pageErrors].join('; ')}`,
        );
      }

      results.push({
        route,
        viewport: `${viewport.width}x${viewport.height}`,
        lang: metrics.lang,
        dir: metrics.dir,
        scrollWidth: metrics.scrollWidth,
        clientWidth: metrics.clientWidth,
        minTargetHeight: metrics.minTargetHeight ?? 'n/a',
        errors: 0,
      });

      await context.close();
    }

    // Interactive Admin Filter & Native <dialog> Modal Flows (Mobile 375x812 + Desktop 1280x800)
    for (const viewport of [
      { width: 375, height: 812 },
      { width: 1280, height: 800 },
    ]) {
      const context = await browser.newContext({
        viewport,
        locale: 'ar-EG',
      });
      await installAdminApiMocks(context, baseUrl);
      const page = await context.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => pageErrors.push(err.message));

      // 1. /admin/bookings filter + cancel modal flow
      await page.goto(`${baseUrl}/admin/bookings`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      await page.getByText(MOCK_ADMIN_BOOKING.bookingCode).waitFor({ state: 'visible', timeout: 7000 });

      await page.locator('#bookings-status').selectOption('CONFIRMED');
      await page.getByRole('button', { name: 'تطبيق التصفية' }).click();
      await page.getByText(MOCK_ADMIN_BOOKING.bookingCode).waitFor({ state: 'visible', timeout: 7000 });

      await page.getByRole('button', { name: 'إلغاء الحجز' }).click();
      const cancelDialog = page.locator('dialog[open]');
      await cancelDialog.waitFor({ state: 'visible', timeout: 3000 });

      const cancelModalMetrics = await page.evaluate(() => ({
        lang: document.documentElement.getAttribute('lang'),
        dir: document.documentElement.getAttribute('dir'),
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      if (cancelModalMetrics.lang !== 'ar' || cancelModalMetrics.dir !== 'rtl') {
        throw new Error(
          `/admin/bookings @ ${viewport.width}x${viewport.height}: expected lang="ar" dir="rtl" with open <dialog>, got lang="${cancelModalMetrics.lang}" dir="${cancelModalMetrics.dir}"`,
        );
      }
      if (cancelModalMetrics.scrollWidth > cancelModalMetrics.clientWidth) {
        throw new Error(
          `/admin/bookings @ ${viewport.width}x${viewport.height}: overflow with open <dialog> (${cancelModalMetrics.scrollWidth} > ${cancelModalMetrics.clientWidth})`,
        );
      }

      await cancelDialog.getByLabel(/سبب الإلغاء/).fill('إلغاء تشغيلي للتحقق');
      const confirmCancelBtn = cancelDialog.getByRole('button', { name: 'تأكيد إلغاء الحجز' });
      const confirmBox = await confirmCancelBtn.boundingBox();
      if (!confirmBox || confirmBox.height < 44) {
        throw new Error(`/admin/bookings dialog CTA height ${confirmBox?.height}px < 44px`);
      }
      await confirmCancelBtn.click();
      await cancelDialog.waitFor({ state: 'hidden', timeout: 3000 });
      await page.getByText('تم إلغاء الحجز وتحديث المقاعد بنجاح').waitFor({ state: 'visible', timeout: 3000 });

      // 2. /admin/vehicles assign-driver <dialog> flow
      await page.goto(`${baseUrl}/admin/vehicles`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      await page.getByText(MOCK_ADMIN_VEHICLE.plateNumber).waitFor({ state: 'visible', timeout: 7000 });
      await page.getByRole('button', { name: 'تعيين سائق' }).click();
      const assignDialog = page.locator('dialog[open]');
      await assignDialog.waitFor({ state: 'visible', timeout: 3000 });
      const assignModalMetrics = await page.evaluate(() => ({
        lang: document.documentElement.getAttribute('lang'),
        dir: document.documentElement.getAttribute('dir'),
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      if (assignModalMetrics.lang !== 'ar' || assignModalMetrics.dir !== 'rtl') {
        throw new Error(
          `/admin/vehicles @ ${viewport.width}x${viewport.height}: expected lang="ar" dir="rtl" with open <dialog>, got lang="${assignModalMetrics.lang}" dir="${assignModalMetrics.dir}"`,
        );
      }
      if (assignModalMetrics.scrollWidth > assignModalMetrics.clientWidth) {
        throw new Error(
          `/admin/vehicles @ ${viewport.width}x${viewport.height}: overflow with open <dialog> (${assignModalMetrics.scrollWidth} > ${assignModalMetrics.clientWidth})`,
        );
      }
      await assignDialog.getByRole('button', { name: 'إلغاء' }).click();
      await assignDialog.waitFor({ state: 'hidden', timeout: 3000 });

      await page.getByRole('button', { name: 'تحديد الموقع اليدوي' }).click();
      const manualPinDialog = page.locator('dialog[open]');
      await manualPinDialog.waitFor({ state: 'visible', timeout: 3000 });
      const pinDialogMetrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      if (pinDialogMetrics.scrollWidth > pinDialogMetrics.clientWidth) {
        throw new Error(
          `/admin/vehicles @ ${viewport.width}x${viewport.height}: overflow with manual pin <dialog> (${pinDialogMetrics.scrollWidth} > ${pinDialogMetrics.clientWidth})`,
        );
      }
      await manualPinDialog.getByRole('button', { name: 'إلغاء' }).click();
      await manualPinDialog.waitFor({ state: 'hidden', timeout: 3000 });

      const postCloseMetrics = await page.evaluate(() => ({
        lang: document.documentElement.getAttribute('lang'),
        dir: document.documentElement.getAttribute('dir'),
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      if (postCloseMetrics.scrollWidth > postCloseMetrics.clientWidth) {
        throw new Error(
          `/admin/vehicles @ ${viewport.width}x${viewport.height}: overflow after closing <dialog> (${postCloseMetrics.scrollWidth} > ${postCloseMetrics.clientWidth})`,
        );
      }

      if (consoleErrors.length > 0 || pageErrors.length > 0) {
        throw new Error(
          `Admin interactive flow @ ${viewport.width}x${viewport.height}: errors: ${[...consoleErrors, ...pageErrors].join('; ')}`,
        );
      }

      results.push({
        route: '/admin/bookings & /admin/vehicles (interactive)',
        viewport: `${viewport.width}x${viewport.height}`,
        lang: postCloseMetrics.lang,
        dir: postCloseMetrics.dir,
        scrollWidth: Math.max(
          cancelModalMetrics.scrollWidth,
          assignModalMetrics.scrollWidth,
          postCloseMetrics.scrollWidth,
        ),
        clientWidth: postCloseMetrics.clientWidth,
        minTargetHeight: Math.round(confirmBox.height * 10) / 10,
        errors: 0,
      });
      await context.close();
    }

    console.table(results);
    console.log(
      `Playwright RTL, Driver & Admin Portal verification PASSED (${results.length} checks, 0 errors, 0 overflow).`,
    );
  } catch (err) {
    console.error('Playwright verification failed:', err);
    if (serverLogs) {
      console.error('Next.js server logs:\n', serverLogs);
    }
    process.exitCode = 1;
  } finally {
    if (browser) {
      await browser.close();
    }
    serverProc.kill();
  }
}

await run();
