import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const e2eDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(e2eDir, '..');

const VIEWPORTS = [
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

const ROUTES = ['/', '/design-system', '/book', '/trips', '/bookings', '/login', '/register'];

const DRIVER_ROUTES = ['/driver', '/driver/requests', '/driver/payments', '/driver/profile'];
const DRIVER_VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
];

const MOCK_PUBLIC_BRANDING = {
  companyName: 'الأسطول الذكي للنقل',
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
          if (driverBg !== '#141415') {
            throw new Error(`Expected [data-surface="driver"][data-theme="dark"] --bg-canvas=#141415, got "${driverBg}"`);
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

    // Authenticated Driver Mobile-First Portal checks across 320x640, 375x812, 1280x800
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

    console.table(results);
    console.log(`Playwright RTL & Driver Portal verification PASSED (${results.length} checks, 0 errors, 0 overflow).`);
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
