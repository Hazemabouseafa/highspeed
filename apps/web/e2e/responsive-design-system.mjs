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

const ROUTES = ['/', '/design-system'];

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

        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          const lang = doc.getAttribute('lang');
          const dir = doc.getAttribute('dir');
          const scrollWidth = doc.scrollWidth;
          const clientWidth = doc.clientWidth;

          const touchTargets = Array.from(
            document.querySelectorAll(
              '[data-testid="driver-bottom-nav"] a, [data-testid="booking-sticky-cta"] button, [data-testid="bottom-sheet-handle"]',
            ),
          );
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
        if (route === '/design-system' && (metrics.minTargetHeight === null || metrics.minTargetHeight < 44)) {
          throw new Error(
            `${route} @ ${viewport.width}x${viewport.height}: minimum Driver/CTA target height ${metrics.minTargetHeight}px < 44px`,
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
