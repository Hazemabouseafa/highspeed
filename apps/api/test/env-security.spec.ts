import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateEnv } from '../src/config/env';

const VALID_PROD_ENV = {
  NODE_ENV: 'production',
  PORT: '4000',
  DATABASE_URL: 'postgresql://fleet_prod:StrongRandomPass_98765@postgres:5432/smart_fleet_prod',
  REDIS_URL: 'redis://:StrongRandomRedisPass_98765@redis:6379',
  CORS_ORIGINS: 'https://fleet.example.com,https://admin.fleet.example.com',
  GPS_PROVIDER: 'itrack',
  APP_TIMEZONE: 'Africa/Cairo',
  DEFAULT_CURRENCY: 'EGP',
  DEFAULT_LOCALE: 'ar',
  JWT_ACCESS_SECRET: 'prod_access_secret_at_least_32_characters_long_001',
  JWT_REFRESH_SECRET: 'prod_refresh_secret_at_least_32_characters_long_002',
};

describe('Environment & Production Security Guards (env.ts)', () => {
  it('accepts valid production config and enforces Africa/Cairo + EGP defaults', () => {
    const parsed = validateEnv(VALID_PROD_ENV);

    expect(parsed.nodeEnv).toBe('production');
    expect(parsed.port).toBe(4000);
    expect(parsed.appTimezone).toBe('Africa/Cairo');
    expect(parsed.defaultCurrency).toBe('EGP');
    expect(parsed.gpsProvider).toBe('itrack');
    expect(parsed.corsOrigins).toEqual([
      'https://fleet.example.com',
      'https://admin.fleet.example.com',
    ]);
    expect(parsed.cookieSecure).toBe(true);
  });

  it('rejects GPS_PROVIDER=mock when NODE_ENV=production', () => {
    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        GPS_PROVIDER: 'mock',
      }),
    ).toThrow(/GPS_PROVIDER=mock/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        GPS_PROVIDER: 'MOCK',
      }),
    ).toThrow(/GPS_PROVIDER=mock/i);
  });

  it('rejects missing, short, placeholder, or identical JWT secrets when NODE_ENV=production', () => {
    const missingAccess = { ...VALID_PROD_ENV } as Record<string, string>;
    delete missingAccess.JWT_ACCESS_SECRET;
    expect(() => validateEnv(missingAccess)).toThrow(/JWT_ACCESS_SECRET/i);

    const missingRefresh = { ...VALID_PROD_ENV } as Record<string, string>;
    delete missingRefresh.JWT_REFRESH_SECRET;
    expect(() => validateEnv(missingRefresh)).toThrow(/JWT_REFRESH_SECRET/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        JWT_ACCESS_SECRET: 'too_short',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        JWT_REFRESH_SECRET: 'CHANGE_ME_GENERATE_WITH_OPENSSL_RAND_HEX_32',
      }),
    ).toThrow(/JWT_REFRESH_SECRET/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        JWT_REFRESH_SECRET: VALID_PROD_ENV.JWT_ACCESS_SECRET,
      }),
    ).toThrow(/different|distinct/i);
  });

  it('rejects wildcard CORS_ORIGINS or placeholder database/redis credentials in production', () => {
    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        CORS_ORIGINS: '*',
      }),
    ).toThrow(/CORS_ORIGINS/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        DATABASE_URL: 'postgresql://fleet:CHANGE_ME_PASS@postgres:5432/db',
      }),
    ).toThrow(/DATABASE_URL/i);

    expect(() =>
      validateEnv({
        ...VALID_PROD_ENV,
        REDIS_URL: 'redis://:CHANGE_ME_REDIS_PASS@redis:6379',
      }),
    ).toThrow(/REDIS_URL/i);
  });

  it('falls back cleanly when PORT or API_PORT is empty string', () => {
    const emptyPort = validateEnv({
      ...VALID_PROD_ENV,
      PORT: '',
      API_PORT: '',
    });
    expect(emptyPort.port).toBe(4000);

    const emptyPortWithApiPort = validateEnv({
      ...VALID_PROD_ENV,
      PORT: '',
      API_PORT: '4500',
    });
    expect(emptyPortWithApiPort.port).toBe(4500);
  });

  it('permits GPS_PROVIDER=mock in development with Egypt/EGP/Africa/Cairo defaults', () => {
    const devEnv = validateEnv({
      NODE_ENV: 'development',
      API_PORT: '4000',
      DATABASE_URL: 'postgresql://fleet:fleet_dev_password@127.0.0.1:5432/smart_fleet?schema=public',
      REDIS_URL: 'redis://:fleet_dev_redis_password@127.0.0.1:6379',
      CORS_ORIGINS: 'http://localhost:3000',
      GPS_PROVIDER: 'mock',
      JWT_ACCESS_SECRET: 'dev_local_only_access_secret_replace_in_production_32chars',
      JWT_REFRESH_SECRET: 'dev_local_only_refresh_secret_replace_in_production_32chars',
    });

    expect(devEnv.nodeEnv).toBe('development');
    expect(devEnv.port).toBe(4000);
    expect(devEnv.gpsProvider).toBe('mock');
    expect(devEnv.appTimezone).toBe('Africa/Cairo');
    expect(devEnv.defaultCurrency).toBe('EGP');
    expect(devEnv.cookieSecure).toBe(false);
  });

  it('normalizes CORS_ORIGINS entries to canonical URL origins by stripping trailing slashes', () => {
    const parsed = validateEnv({
      ...VALID_PROD_ENV,
      CORS_ORIGINS: 'https://fleet.example.com/, http://localhost:3000/subpath',
    });

    expect(parsed.corsOrigins).toEqual(['https://fleet.example.com', 'http://localhost:3000']);
  });
});

function walkSourceFiles(
  dir: string,
  extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs'],
): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(full, extensions));
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results.sort();
}

describe('Phase 6 Static Security & Controller RBAC Audit', () => {
  const repoRoot = path.resolve(__dirname, '../../..');

  it('guarantees zero $queryRawUnsafe/$executeRawUnsafe in apps/api/src and zero unparameterized SQL interpolation in apps/worker/src', () => {
    const apiFiles = walkSourceFiles(path.join(repoRoot, 'apps/api/src'));
    expect(apiFiles.length).toBeGreaterThan(20);
    for (const file of apiFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `Unsafe Prisma raw SQL in ${file}`).not.toMatch(
        /\$queryRawUnsafe|\$executeRawUnsafe/,
      );
    }

    const workerFiles = walkSourceFiles(path.join(repoRoot, 'apps/worker/src'));
    expect(workerFiles.length).toBeGreaterThan(5);
    for (const file of workerFiles) {
      const content = fs.readFileSync(file, 'utf8');
      for (const match of content.matchAll(/\.query\(\s*(`[^`]*`|'[^']*'|"[^"]*")/g)) {
        expect(match[1], `Unparameterized template SQL interpolation in ${file}`).not.toContain(
          '${',
        );
      }
    }
  });

  it('guarantees zero localStorage token/secret writes and zero server secret references in apps/web/src', () => {
    const webFiles = walkSourceFiles(path.join(repoRoot, 'apps/web/src'));
    expect(webFiles.length).toBeGreaterThan(20);

    const forbiddenServerSecrets =
      /ITRACK_API_KEY|ITRACK_PASSWORD|PAYMENT_WEBHOOK_SECRET|GOOGLE_MAPS_SERVER_API_KEY|JWT_SECRET|JWT_REFRESH_SECRET|JWT_ACCESS_SECRET/;

    for (const file of webFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `localStorage reference found in ${file}`).not.toMatch(/\blocalStorage\b/);
      expect(content, `Server secret reference found in ${file}`).not.toMatch(
        forbiddenServerSecrets,
      );
    }
  });

  it('guarantees zero legacy vendor branding or adapter leakage across apps/ and packages/', () => {
    const allSourceFiles = [
      ...walkSourceFiles(path.join(repoRoot, 'apps')),
      ...walkSourceFiles(path.join(repoRoot, 'packages')),
    ];
    expect(allSourceFiles.length).toBeGreaterThan(50);

    const legacyVendorPattern = new RegExp(['sha', '7nawy'].join(''), 'i');
    for (const file of allSourceFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `Legacy vendor reference found in ${file}`).not.toMatch(legacyVendorPattern);
    }
  });

  it('verifies every NestJS controller route under apps/api/src/modules carries @Public() or explicit @Roles/@RequirePermissions', () => {
    const controllerFiles = walkSourceFiles(path.join(repoRoot, 'apps/api/src/modules')).filter(
      (f) => f.endsWith('.controller.ts'),
    );
    expect(controllerFiles.length).toBe(31);

    const publicRoutes: string[] = [];
    const unprotectedRoutes: string[] = [];
    let totalRoutes = 0;

    for (const file of controllerFiles) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      let currentCtrl = '/';
      let ctrlPublic = false;
      let ctrlHasRoles = false;
      let ctrlHasPerms = false;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        const ctrlMatch = line.match(/@Controller\(([^)]*)\)/);
        if (ctrlMatch) {
          let endIdx = i;
          while (endIdx < lines.length && !lines[endIdx]!.includes('export class ')) endIdx++;
          const block = lines.slice(Math.max(0, i - 5), endIdx + 1).join(' ');
          currentCtrl = ctrlMatch[1]!.replace(/['"]/g, '').trim() || '/';
          ctrlPublic = /@Public\(/.test(block);
          ctrlHasRoles = /@Roles\(/.test(block);
          ctrlHasPerms = /@RequirePermissions\(/.test(block);
        }

        const methodMatch = line.match(/@(Get|Post|Patch|Put|Delete)\(([^)]*)\)/);
        if (methodMatch) {
          totalRoutes += 1;
          const mBlock = lines.slice(Math.max(0, i - 4), Math.min(lines.length, i + 6)).join(' ');
          const isPublic = ctrlPublic || /@Public\(/.test(mBlock);
          const hasRoles = ctrlHasRoles || /@Roles\(/.test(mBlock);
          const hasPerms = ctrlHasPerms || /@RequirePermissions\(/.test(mBlock);
          const routeKey = `${methodMatch[1]!.toUpperCase()} /${currentCtrl}/${methodMatch[2]!.replace(/['"]/g, '').trim()}`
            .replace(/\/+/g, '/')
            .replace(/\/$/, '');

          if (isPublic) {
            publicRoutes.push(routeKey);
          } else if (!hasRoles || !hasPerms) {
            unprotectedRoutes.push(routeKey);
          }
        }
      }
    }

    expect(totalRoutes).toBe(96);
    expect(unprotectedRoutes).toEqual([]);
    expect(publicRoutes.sort()).toEqual([
      'GET /health',
      'GET /ready',
      'GET /routes',
      'GET /routes/:id',
      'GET /settings/public',
      'GET /trips',
      'POST /auth/login',
      'POST /auth/logout',
      'POST /auth/refresh',
      'POST /auth/register',
      'POST /bookings/quote',
      'POST /matching/search',
      'POST /webhooks/payments/:providerKey',
    ]);
  });
});
