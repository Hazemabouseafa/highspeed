import { z } from 'zod';

export type NodeEnvironment = 'development' | 'test' | 'production';
export type GpsProviderMode = 'manual' | 'mock' | 'itrack';

export interface AppEnv {
  nodeEnv: NodeEnvironment;
  port: number;
  databaseUrl: string;
  redisUrl: string;
  corsOrigins: string[];
  gpsProvider: GpsProviderMode;
  allowMockGpsInProduction: boolean;
  appTimezone: string;
  defaultCurrency: string;
  defaultLocale: 'ar' | 'en';
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  jwtAccessTtl: string;
  jwtRefreshTtl: string;
  jwtAccessTtlSeconds: number;
  jwtRefreshTtlSeconds: number;
  cookieDomain?: string;
  cookieSecure: boolean;
  cookieSecureMode: 'true' | 'false' | 'auto';
  skipDbConnectOnBoot: boolean;
  throttleTtlMs: number;
  throttleLimit: number;
  itrackBaseUrl?: string;
  itrackAuthMode?: string;
  itrackApiKey?: string;
  itrackUsername?: string;
  itrackPassword?: string;
  itrackWebhookSecret?: string;
  googleMapsServerApiKey?: string;
  onlinePaymentProvider: string;
  paymentWebhookSecret?: string;
  paymentSuccessUrl: string;
  paymentFailUrl: string;
  adminBootstrapPhone?: string;
  adminBootstrapEmail?: string;
  adminBootstrapFullName: string;
  adminBootstrapPassword?: string;
}

const DURATION_PATTERN = /^(\d+)(ms|s|m|h|d)?$/i;

export function parseDurationToMs(raw: string, fieldName: string): number {
  const trimmed = raw.trim();
  const match = DURATION_PATTERN.exec(trimmed);
  if (!match) {
    throw new Error(
      `${fieldName} must be a positive duration (e.g. "15m", "30d", "3600s", or seconds)`,
    );
  }
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error(`${fieldName} must be greater than zero`);
  }
  const unit = (match[2] ?? 's').toLowerCase();
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1_000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };
  return amount * (multipliers[unit] ?? 1_000);
}

const PLACEHOLDER_SECRET_PATTERN = /CHANGE_ME|REPLACE_WITH|fleet_dev_|dev_local_only/i;

function isValidIanaTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function normalizeCorsOriginEntry(entry: string): string {
  const trimmed = entry.trim();
  if (trimmed === '*') {
    return '*';
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid CORS_ORIGINS entry: "${entry}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`CORS_ORIGINS entry must use http or https protocol: "${entry}"`);
  }
  return parsed.origin;
}

export function parseCorsOrigins(raw: string): string[] {
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    throw new Error('CORS_ORIGINS must contain at least one origin');
  }

  return Array.from(new Set(entries.map(normalizeCorsOriginEntry)));
}

function parseBooleanFlag(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  throw new Error(`Invalid boolean env flag value: "${raw}"`);
}

function parseCookieSecureSetting(
  raw: string | undefined,
  defaultValue: boolean,
): { cookieSecure: boolean; cookieSecureMode: 'true' | 'false' | 'auto' } {
  if (raw === undefined || raw.trim() === '') {
    return { cookieSecure: defaultValue, cookieSecureMode: defaultValue ? 'true' : 'false' };
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'auto') {
    return { cookieSecure: true, cookieSecureMode: 'auto' };
  }
  if (normalized === 'true' || normalized === '1') {
    return { cookieSecure: true, cookieSecureMode: 'true' };
  }
  if (normalized === 'false' || normalized === '0') {
    return { cookieSecure: false, cookieSecureMode: 'false' };
  }
  throw new Error(`Invalid COOKIE_SECURE value: "${raw}" (expected true, false, or auto)`);
}

function optionalNonEmpty(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.string().optional(),
  API_PORT: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
  CORS_ORIGINS: z.string().optional(),
  GPS_PROVIDER: z.string().optional(),
  ALLOW_MOCK_GPS_IN_PRODUCTION: z.string().optional(),
  APP_TIMEZONE: z
    .string()
    .trim()
    .min(1)
    .default('Africa/Cairo')
    .refine(isValidIanaTimezone, { message: 'APP_TIMEZONE must be a valid IANA timezone' }),
  DEFAULT_CURRENCY: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'DEFAULT_CURRENCY must be a 3-letter ISO-4217 code')
    .default('EGP'),
  DEFAULT_LOCALE: z.enum(['ar', 'en']).default('ar'),
  JWT_ACCESS_SECRET: z.string().optional(),
  JWT_REFRESH_SECRET: z.string().optional(),
  JWT_ACCESS_TTL: z.string().trim().min(1).default('15m'),
  JWT_REFRESH_TTL: z.string().trim().min(1).default('30d'),
  COOKIE_DOMAIN: z.string().optional(),
  COOKIE_SECURE: z.string().optional(),
  SKIP_DB_CONNECT_ON_BOOT: z.string().optional(),
  THROTTLE_TTL_MS: z.string().optional(),
  THROTTLE_LIMIT: z.string().optional(),
  ITRACK_BASE_URL: z.string().optional(),
  ITRACK_AUTH_MODE: z.string().optional(),
  ITRACK_API_KEY: z.string().optional(),
  ITRACK_USERNAME: z.string().optional(),
  ITRACK_PASSWORD: z.string().optional(),
  ITRACK_WEBHOOK_SECRET: z.string().optional(),
  GOOGLE_MAPS_SERVER_API_KEY: z.string().optional(),
  ONLINE_PAYMENT_PROVIDER: z.string().optional(),
  PAYMENT_WEBHOOK_SECRET: z.string().optional(),
  PAYMENT_SUCCESS_URL: z.string().optional(),
  PAYMENT_FAIL_URL: z.string().optional(),
  ADMIN_BOOTSTRAP_PHONE: z.string().optional(),
  ADMIN_BOOTSTRAP_EMAIL: z.string().optional(),
  ADMIN_BOOTSTRAP_FULL_NAME: z.string().optional(),
  ADMIN_BOOTSTRAP_PASSWORD: z.string().optional(),
});

function parsePositiveInt(raw: string | undefined, defaultValue: number, name: string): number {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export function assertProductionSafety(env: AppEnv): void {
  if (env.nodeEnv !== 'production') {
    return;
  }

  if (env.gpsProvider === 'mock' && !env.allowMockGpsInProduction) {
    throw new Error(
      'Production security guard: GPS_PROVIDER=mock is strictly forbidden when NODE_ENV=production unless ALLOW_MOCK_GPS_IN_PRODUCTION=true is explicitly declared.',
    );
  }

  if (!env.jwtAccessSecret || env.jwtAccessSecret.length < 32) {
    throw new Error(
      'Production security guard: JWT_ACCESS_SECRET is required and must be at least 32 characters.',
    );
  }
  if (PLACEHOLDER_SECRET_PATTERN.test(env.jwtAccessSecret)) {
    throw new Error(
      'Production security guard: JWT_ACCESS_SECRET cannot use a placeholder or dev-default value.',
    );
  }

  if (!env.jwtRefreshSecret || env.jwtRefreshSecret.length < 32) {
    throw new Error(
      'Production security guard: JWT_REFRESH_SECRET is required and must be at least 32 characters.',
    );
  }
  if (PLACEHOLDER_SECRET_PATTERN.test(env.jwtRefreshSecret)) {
    throw new Error(
      'Production security guard: JWT_REFRESH_SECRET cannot use a placeholder or dev-default value.',
    );
  }

  if (env.jwtAccessSecret === env.jwtRefreshSecret) {
    throw new Error(
      'Production security guard: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct.',
    );
  }

  if (env.corsOrigins.length === 0 || env.corsOrigins.includes('*')) {
    throw new Error(
      'Production security guard: CORS_ORIGINS must specify explicit origins and forbid wildcard "*".',
    );
  }

  if (PLACEHOLDER_SECRET_PATTERN.test(env.databaseUrl)) {
    throw new Error(
      'Production security guard: DATABASE_URL contains a placeholder or dev-default credential.',
    );
  }

  if (PLACEHOLDER_SECRET_PATTERN.test(env.redisUrl)) {
    throw new Error(
      'Production security guard: REDIS_URL contains a placeholder or dev-default credential.',
    );
  }

  if (env.adminBootstrapPhone && !env.adminBootstrapPassword) {
    throw new Error(
      'Production security guard: ADMIN_BOOTSTRAP_PASSWORD is required when ADMIN_BOOTSTRAP_PHONE is set.',
    );
  }

  if (env.adminBootstrapPassword && !env.adminBootstrapPhone) {
    throw new Error(
      'Production security guard: ADMIN_BOOTSTRAP_PHONE is required when ADMIN_BOOTSTRAP_PASSWORD is set.',
    );
  }

  if (env.adminBootstrapPassword) {
    if (PLACEHOLDER_SECRET_PATTERN.test(env.adminBootstrapPassword)) {
      throw new Error(
        'Production security guard: ADMIN_BOOTSTRAP_PASSWORD cannot use a placeholder or dev-default value.',
      );
    }
    if (env.adminBootstrapPassword.length < 12) {
      throw new Error(
        'Production security guard: ADMIN_BOOTSTRAP_PASSWORD must be at least 12 characters in production.',
      );
    }
  }
}

export function validateEnv(rawEnv: Record<string, unknown>): AppEnv {
  const parsedRaw = rawEnvSchema.parse(rawEnv);
  const nodeEnv = parsedRaw.NODE_ENV;
  const isProd = nodeEnv === 'production';

  const port = parsePositiveInt(
    optionalNonEmpty(parsedRaw.PORT) ?? optionalNonEmpty(parsedRaw.API_PORT),
    4000,
    'PORT',
  );
  if (port > 65535) {
    throw new Error('PORT must be between 1 and 65535');
  }

  const databaseUrl =
    optionalNonEmpty(parsedRaw.DATABASE_URL) ??
    (isProd ? '' : 'postgresql://fleet:fleet_dev_password@127.0.0.1:5432/smart_fleet?schema=public');
  if (!/^postgres(?:ql)?:\/\//i.test(databaseUrl)) {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection string');
  }

  const redisUrl =
    optionalNonEmpty(parsedRaw.REDIS_URL) ??
    (isProd ? '' : 'redis://:fleet_dev_redis_password@127.0.0.1:6379');
  if (!/^rediss?:\/\//i.test(redisUrl)) {
    throw new Error('REDIS_URL must be a valid Redis connection string');
  }

  const corsRaw =
    optionalNonEmpty(parsedRaw.CORS_ORIGINS) ??
    (isProd ? '' : 'http://localhost:3000,http://127.0.0.1:3000');
  const corsOrigins = parseCorsOrigins(corsRaw);

  const rawGps = (
    optionalNonEmpty(parsedRaw.GPS_PROVIDER) ?? (isProd ? 'manual' : 'mock')
  ).toLowerCase();
  if (rawGps !== 'manual' && rawGps !== 'mock' && rawGps !== 'itrack') {
    throw new Error('GPS_PROVIDER must be "manual", "mock", or "itrack"');
  }
  const gpsProvider: GpsProviderMode = rawGps;

  const jwtAccessSecret =
    optionalNonEmpty(parsedRaw.JWT_ACCESS_SECRET) ??
    (isProd ? '' : 'dev_local_only_access_secret_replace_in_production_32chars');
  const jwtRefreshSecret =
    optionalNonEmpty(parsedRaw.JWT_REFRESH_SECRET) ??
    (isProd ? '' : 'dev_local_only_refresh_secret_replace_in_production_32chars');

  const jwtAccessTtlMs = parseDurationToMs(parsedRaw.JWT_ACCESS_TTL, 'JWT_ACCESS_TTL');
  const jwtRefreshTtlMs = parseDurationToMs(parsedRaw.JWT_REFRESH_TTL, 'JWT_REFRESH_TTL');

  const rawPaymentProvider = optionalNonEmpty(parsedRaw.ONLINE_PAYMENT_PROVIDER)?.toLowerCase() ?? 'none';
  if (!/^[a-z0-9_-]{1,40}$/.test(rawPaymentProvider)) {
    throw new Error('ONLINE_PAYMENT_PROVIDER must be a valid provider key or "none"');
  }

  const paymentSuccessUrl =
    optionalNonEmpty(parsedRaw.PAYMENT_SUCCESS_URL) ??
    'http://localhost:3000/bookings/payment-return?status=success';
  const paymentFailUrl =
    optionalNonEmpty(parsedRaw.PAYMENT_FAIL_URL) ??
    'http://localhost:3000/bookings/payment-return?status=failed';

  const rawBootstrapPassword = parsedRaw.ADMIN_BOOTSTRAP_PASSWORD;
  const adminBootstrapPassword =
    rawBootstrapPassword !== undefined && rawBootstrapPassword.trim().length > 0
      ? rawBootstrapPassword
      : undefined;

  const env: AppEnv = {
    nodeEnv,
    port,
    databaseUrl,
    redisUrl,
    corsOrigins,
    gpsProvider,
    allowMockGpsInProduction: parseBooleanFlag(parsedRaw.ALLOW_MOCK_GPS_IN_PRODUCTION, false),
    appTimezone: parsedRaw.APP_TIMEZONE,
    defaultCurrency: parsedRaw.DEFAULT_CURRENCY,
    defaultLocale: parsedRaw.DEFAULT_LOCALE,
    jwtAccessSecret,
    jwtRefreshSecret,
    jwtAccessTtl: parsedRaw.JWT_ACCESS_TTL,
    jwtRefreshTtl: parsedRaw.JWT_REFRESH_TTL,
    jwtAccessTtlSeconds: Math.max(1, Math.floor(jwtAccessTtlMs / 1000)),
    jwtRefreshTtlSeconds: Math.max(1, Math.floor(jwtRefreshTtlMs / 1000)),
    cookieDomain: optionalNonEmpty(parsedRaw.COOKIE_DOMAIN),
    ...parseCookieSecureSetting(parsedRaw.COOKIE_SECURE, isProd),
    skipDbConnectOnBoot: parseBooleanFlag(parsedRaw.SKIP_DB_CONNECT_ON_BOOT, false),
    throttleTtlMs: parsePositiveInt(parsedRaw.THROTTLE_TTL_MS, 60_000, 'THROTTLE_TTL_MS'),
    throttleLimit: parsePositiveInt(parsedRaw.THROTTLE_LIMIT, 120, 'THROTTLE_LIMIT'),
    itrackBaseUrl: optionalNonEmpty(parsedRaw.ITRACK_BASE_URL),
    itrackAuthMode: optionalNonEmpty(parsedRaw.ITRACK_AUTH_MODE),
    itrackApiKey: optionalNonEmpty(parsedRaw.ITRACK_API_KEY),
    itrackUsername: optionalNonEmpty(parsedRaw.ITRACK_USERNAME),
    itrackPassword: optionalNonEmpty(parsedRaw.ITRACK_PASSWORD),
    itrackWebhookSecret: optionalNonEmpty(parsedRaw.ITRACK_WEBHOOK_SECRET),
    googleMapsServerApiKey: optionalNonEmpty(parsedRaw.GOOGLE_MAPS_SERVER_API_KEY),
    onlinePaymentProvider: rawPaymentProvider,
    paymentWebhookSecret: optionalNonEmpty(parsedRaw.PAYMENT_WEBHOOK_SECRET),
    paymentSuccessUrl,
    paymentFailUrl,
    adminBootstrapPhone: optionalNonEmpty(parsedRaw.ADMIN_BOOTSTRAP_PHONE),
    adminBootstrapEmail: optionalNonEmpty(parsedRaw.ADMIN_BOOTSTRAP_EMAIL)?.toLowerCase(),
    adminBootstrapFullName: optionalNonEmpty(parsedRaw.ADMIN_BOOTSTRAP_FULL_NAME) ?? 'مدير النظام',
    adminBootstrapPassword,
  };

  assertProductionSafety(env);
  return env;
}
