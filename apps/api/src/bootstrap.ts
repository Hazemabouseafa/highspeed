import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { normalizeCorsOriginEntry, parseCorsOrigins, type AppEnv } from './config/env';

export interface BootstrapOptions {
  corsOrigins?: string[];
}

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

export function configureApp(app: INestApplication, options?: BootstrapOptions): INestApplication {
  const httpAdapter = app.getHttpAdapter?.();
  const instance = httpAdapter?.getInstance?.() as
    | { set?: (setting: string, val: unknown) => unknown }
    | undefined;
  if (instance && typeof instance.set === 'function') {
    instance.set('trust proxy', 1);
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

  app.enableShutdownHooks();
  return app;
}
