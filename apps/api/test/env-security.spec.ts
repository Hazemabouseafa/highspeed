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
