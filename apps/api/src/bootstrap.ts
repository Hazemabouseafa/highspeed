import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { normalizeCorsOriginEntry, parseCorsOrigins, type AppEnv } from './config/env';
import { RedisIoAdapter } from './modules/realtime/redis-io.adapter';

export interface BootstrapOptions {
  corsOrigins?: string[];
  enableRedisSocketAdapter?: boolean;
}

const adapterRegistry = new WeakMap<INestApplication, RedisIoAdapter>();

function resolveAllowedOrigins(app: INestApplication, options?: BootstrapOptions): string[] {
  if (options?.corsOrigins) {
    return options.corsOrigins.map(normalizeCorsOriginEntry);
  }
  try {
    const configService = app.get<ConfigService<AppEnv>>(ConfigService, { strict: false });
    const configured = configService?.get('corsOrigins', { infer: true });
    if (Array.isArray(configured) && configured.length > 0) {
      return configured.map(normalizeCorsOriginEntry);
    }
  } catch {
    // ConfigService may be absent in isolated controller test harnesses
  }

  const rawEnvOrigins = process.env.CORS_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000';
  return parseCorsOrigins(rawEnvOrigins);
}

function attachWebSocketAdapter(app: INestApplication, options?: BootstrapOptions): RedisIoAdapter {
  const existing = adapterRegistry.get(app);
  if (existing) {
    return existing;
  }
  const allowedOrigins = resolveAllowedOrigins(app, options);
  const adapter = new RedisIoAdapter(app, {
    corsOrigins: allowedOrigins,
    enableRedisAdapter: options?.enableRedisSocketAdapter,
  });
  app.useWebSocketAdapter(adapter);
  adapterRegistry.set(app, adapter);
  return adapter;
}

export async function configureWebSockets(
  app: INestApplication,
  options?: BootstrapOptions,
): Promise<RedisIoAdapter> {
  const adapter = attachWebSocketAdapter(app, options);
  await adapter.connectToRedis();
  return adapter;
}

export function configureApp(app: INestApplication, options?: BootstrapOptions): INestApplication {
  const httpAdapter = app.getHttpAdapter?.();
  const instance = httpAdapter?.getInstance?.() as
    | { set?: (setting: string, val: unknown) => unknown }
    | undefined;
  if (instance && typeof instance.set === 'function') {
    instance.set('trust proxy', 1);
  }

  // Ensure exact raw wire bytes (req.rawBody Buffer) are captured for HMAC payment webhooks
  // even in test harnesses where NestFactory.create(..., { rawBody: true }) was not used.
  const rawBodyAdapter = httpAdapter as
    | {
        isMiddlewareApplied?: (name: string) => boolean;
        useBodyParser?: (
          type: 'json' | 'urlencoded',
          rawBody?: boolean,
          options?: Record<string, unknown>,
        ) => unknown;
      }
    | undefined;
  if (
    rawBodyAdapter &&
    typeof rawBodyAdapter.useBodyParser === 'function' &&
    typeof rawBodyAdapter.isMiddlewareApplied === 'function'
  ) {
    if (!rawBodyAdapter.isMiddlewareApplied('jsonParser')) {
      rawBodyAdapter.useBodyParser('json', true);
    }
    if (!rawBodyAdapter.isMiddlewareApplied('urlencodedParser')) {
      rawBodyAdapter.useBodyParser('urlencoded', true, { extended: true });
    }
  }

  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  app.use(cookieParser());

  const allowedOrigins = new Set(resolveAllowedOrigins(app, options));
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'X-Request-Id',
      'X-CSRF-Token',
    ],
  });

  attachWebSocketAdapter(app, options);
  app.enableShutdownHooks();
  return app;
}
