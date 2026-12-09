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

    console.table(results);
    console.log(`Playwright 10-viewport RTL verification PASSED (${results.length} checks, 0 errors, 0 overflow).`);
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
