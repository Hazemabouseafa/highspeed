import { z } from 'zod';

export type WorkerNodeEnvironment = 'development' | 'test' | 'production';
export type WorkerGpsProviderMode = 'manual' | 'mock' | 'itrack';

export interface WorkerEnv {
  nodeEnv: WorkerNodeEnvironment;
  databaseUrl: string;
  redisUrl: string;
  appTimezone: string;
  defaultCurrency: string;
  gpsProvider: WorkerGpsProviderMode;
  allowMockGpsInProduction: boolean;
  gpsHistoryRetentionDays: number;
  workerHeartbeatFile: string;
  workerHealthPort: number;
  skipWorkerConnectOnBoot: boolean;
  fixedTripHorizonDays: number;
  itrackBaseUrl?: string;
  itrackAuthMode?: string;
  itrackApiKey?: string;
  itrackUsername?: string;
  itrackPassword?: string;
  itrackWebhookSecret?: string;
  googleMapsServerApiKey?: string;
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

function optionalNonEmpty(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseBooleanFlag(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  throw new Error(`Invalid boolean env flag value: "${raw}"`);
}

function parseBoundedInt(
  raw: string | undefined,
  defaultValue: number,
  min: number,
  max: number,
  name: string,
): number {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

const rawWorkerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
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
  GPS_PROVIDER: z.string().optional(),
  ALLOW_MOCK_GPS_IN_PRODUCTION: z.string().optional(),
  GPS_HISTORY_RETENTION_DAYS: z.string().optional(),
  WORKER_HEARTBEAT_FILE: z.string().optional(),
  WORKER_HEALTH_PORT: z.string().optional(),
  SKIP_WORKER_CONNECT_ON_BOOT: z.string().optional(),
  FIXED_TRIP_HORIZON_DAYS: z.string().optional(),
  ITRACK_BASE_URL: z.string().optional(),
  ITRACK_AUTH_MODE: z.string().optional(),
  ITRACK_API_KEY: z.string().optional(),
  ITRACK_USERNAME: z.string().optional(),
  ITRACK_PASSWORD: z.string().optional(),
  ITRACK_WEBHOOK_SECRET: z.string().optional(),
  GOOGLE_MAPS_SERVER_API_KEY: z.string().optional(),
});

export function assertWorkerProductionSafety(env: WorkerEnv): void {
  if (env.nodeEnv !== 'production') {
    return;
  }

  if (env.gpsProvider === 'mock' && !env.allowMockGpsInProduction) {
    throw new Error(
      'Production security guard: GPS_PROVIDER=mock is strictly forbidden when NODE_ENV=production unless ALLOW_MOCK_GPS_IN_PRODUCTION=true is explicitly declared.',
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

  for (const [key, value] of [
    ['ITRACK_API_KEY', env.itrackApiKey],
    ['ITRACK_PASSWORD', env.itrackPassword],
    ['ITRACK_WEBHOOK_SECRET', env.itrackWebhookSecret],
  ] as const) {
    if (value && PLACEHOLDER_SECRET_PATTERN.test(value)) {
      throw new Error(
        `Production security guard: ${key} contains a placeholder or dev-default value.`,
      );
    }
  }
}

export function validateWorkerEnv(
  rawEnv: Record<string, unknown> = process.env,
): WorkerEnv {
  const parsedRaw = rawWorkerEnvSchema.parse(rawEnv);
  const nodeEnv = parsedRaw.NODE_ENV;
  const isProd = nodeEnv === 'production';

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

  const rawGps = (
    optionalNonEmpty(parsedRaw.GPS_PROVIDER) ?? (isProd ? 'manual' : 'mock')
  ).toLowerCase();
  if (rawGps !== 'manual' && rawGps !== 'mock' && rawGps !== 'itrack') {
    throw new Error('GPS_PROVIDER must be "manual", "mock", or "itrack"');
  }
  const gpsProvider: WorkerGpsProviderMode = rawGps;

  const env: WorkerEnv = {
    nodeEnv,
    databaseUrl,
    redisUrl,
    appTimezone: parsedRaw.APP_TIMEZONE,
    defaultCurrency: parsedRaw.DEFAULT_CURRENCY,
    gpsProvider,
    allowMockGpsInProduction: parseBooleanFlag(
      optionalNonEmpty(parsedRaw.ALLOW_MOCK_GPS_IN_PRODUCTION),
      false,
    ),
    gpsHistoryRetentionDays: parseBoundedInt(
      optionalNonEmpty(parsedRaw.GPS_HISTORY_RETENTION_DAYS),
      90,
      1,
      3650,
      'GPS_HISTORY_RETENTION_DAYS',
    ),
    workerHeartbeatFile:
      optionalNonEmpty(parsedRaw.WORKER_HEARTBEAT_FILE) ?? '/tmp/worker-heartbeat',
    workerHealthPort: parseBoundedInt(
      optionalNonEmpty(parsedRaw.WORKER_HEALTH_PORT),
      4001,
      1,
      65535,
      'WORKER_HEALTH_PORT',
    ),
    skipWorkerConnectOnBoot: parseBooleanFlag(
      optionalNonEmpty(parsedRaw.SKIP_WORKER_CONNECT_ON_BOOT),
      false,
    ),
    fixedTripHorizonDays: parseBoundedInt(
      optionalNonEmpty(parsedRaw.FIXED_TRIP_HORIZON_DAYS),
      14,
      1,
      31,
      'FIXED_TRIP_HORIZON_DAYS',
    ),
    itrackBaseUrl: optionalNonEmpty(parsedRaw.ITRACK_BASE_URL),
    itrackAuthMode: optionalNonEmpty(parsedRaw.ITRACK_AUTH_MODE),
    itrackApiKey: optionalNonEmpty(parsedRaw.ITRACK_API_KEY),
    itrackUsername: optionalNonEmpty(parsedRaw.ITRACK_USERNAME),
    itrackPassword: optionalNonEmpty(parsedRaw.ITRACK_PASSWORD),
    itrackWebhookSecret: optionalNonEmpty(parsedRaw.ITRACK_WEBHOOK_SECRET),
    googleMapsServerApiKey: optionalNonEmpty(parsedRaw.GOOGLE_MAPS_SERVER_API_KEY),
  };

  assertWorkerProductionSafety(env);
  return env;
}

export function getConfiguredItrackSecrets(env: WorkerEnv): Array<string | undefined> {
  return [
    env.itrackApiKey,
    env.itrackUsername,
    env.itrackPassword,
    env.itrackWebhookSecret,
    env.googleMapsServerApiKey,
  ];
}
