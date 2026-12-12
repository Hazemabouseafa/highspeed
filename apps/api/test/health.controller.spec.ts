import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { validateEnv } from '../src/config/env';
import { HealthController } from '../src/modules/health/health.controller';
import { HealthModule } from '../src/modules/health/health.module';
import { HealthService } from '../src/modules/health/health.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { RedisService } from '../src/modules/redis/redis.service';

interface MockPingDeps {
  dbOk: boolean;
  postgisOk: boolean;
  postgisVersion?: string | null;
  redisOk: boolean;
}

async function createHealthTestApp(
  deps: MockPingDeps,
  envOverrides: Record<string, string> = {},
): Promise<INestApplication> {
  const mockPrisma = {
    ping: vi.fn().mockResolvedValue({
      dbOk: deps.dbOk,
      postgisOk: deps.postgisOk,
      postgisVersion: deps.postgisVersion ?? (deps.postgisOk ? '3.4 USE_GEOS=1' : null),
      latencyMs: 2,
      ...(deps.dbOk
        ? deps.postgisOk
          ? {}
          : { errorCode: 'POSTGIS_UNAVAILABLE' }
        : { errorCode: 'DB_UNREACHABLE' }),
    }),
  };

  const mockRedis = {
    ping: vi.fn().mockResolvedValue({
      ok: deps.redisOk,
      latencyMs: 1,
      ...(deps.redisOk ? {} : { errorCode: 'REDIS_UNREACHABLE' }),
    }),
  };

  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [
          () =>
            validateEnv({
              NODE_ENV: 'test',
              PORT: '4000',
              DATABASE_URL: 'postgresql://fleet:test_pass@127.0.0.1:5432/smart_fleet',
              REDIS_URL: 'redis://:test_pass@127.0.0.1:6379',
              CORS_ORIGINS: 'http://localhost:3000',
              GPS_PROVIDER: 'mock',
              JWT_ACCESS_SECRET: 'test_access_secret_key_at_least_32_characters_long',
              JWT_REFRESH_SECRET: 'test_refresh_secret_key_at_least_32_characters_long',
              SKIP_DB_CONNECT_ON_BOOT: 'true',
              ...envOverrides,
            }),
        ],
      }),
      HealthModule,
    ],
  })
    .overrideProvider(PrismaService)
    .useValue(mockPrisma)
    .overrideProvider(RedisService)
    .useValue(mockRedis)
    .compile();

  const app = moduleRef.createNestApplication();
  configureApp(app, { corsOrigins: ['http://localhost:3000'] });
  await app.init();
  return app;
}

describe('HealthModule & HTTP security bootstrap (/api/v1/health, /api/v1/ready)', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it('GET /api/v1/health returns 200 liveness payload and Helmet security headers', async () => {
    app = await createHealthTestApp({ dbOk: true, postgisOk: true, redisOk: true });

    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:3000')
      .expect(200);

    expect(res.body).toMatchObject({
      status: 'ok',
      service: 'api',
    });
    expect(typeof res.body.timestampUtc).toBe('string');
    expect(Number.isNaN(Date.parse(res.body.timestampUtc))).toBe(false);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');

    const expressApp = app.getHttpAdapter().getInstance() as { get?: (key: string) => unknown };
    expect(expressApp.get?.('trust proxy')).toBe(1);
  });

  it('blocks disallowed CORS origins from receiving Access-Control-Allow-Origin', async () => {
    app = await createHealthTestApp({ dbOk: true, postgisOk: true, redisOk: true });

    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', 'https://evil-attacker.example.com')
      .expect(200);

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('GET /api/v1/ready returns 200 when PostgreSQL, PostGIS, Redis, and GPS config are healthy', async () => {
    app = await createHealthTestApp({
      dbOk: true,
      postgisOk: true,
      postgisVersion: '3.4 USE_GEOS=1',
      redisOk: true,
    });

    const res = await request(app.getHttpServer()).get('/api/v1/ready').expect(200);

    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('api');
    expect(res.body.checks.database.status).toBe('up');
    expect(res.body.checks.postgis.status).toBe('up');
    expect(res.body.checks.postgis.version).toContain('3.4');
    expect(res.body.checks.redis.status).toBe('up');
    expect(res.body.checks.gpsConfig.status).toBe('ok');
    expect(res.body.checks.gps).toMatchObject({
      provider: 'mock',
      configured: true,
      healthy: true,
      circuitState: 'CLOSED',
    });
  });

  it('GET /api/v1/ready returns 503 degraded when PostgreSQL SELECT 1 fails', async () => {
    app = await createHealthTestApp({ dbOk: false, postgisOk: false, redisOk: true });

    const res = await request(app.getHttpServer()).get('/api/v1/ready').expect(503);

    expect(res.body.status).toBe('degraded');
    expect(res.body.checks.database.status).toBe('down');
    expect(res.body.checks.database.errorCode).toBe('DB_UNREACHABLE');
    expect(res.body.checks.redis.status).toBe('up');
  });

  it('GET /api/v1/ready returns 503 degraded when PostGIS extension is missing', async () => {
    app = await createHealthTestApp({
      dbOk: true,
      postgisOk: false,
      postgisVersion: null,
      redisOk: true,
    });

    const res = await request(app.getHttpServer()).get('/api/v1/ready').expect(503);

    expect(res.body.status).toBe('degraded');
    expect(res.body.checks.database.status).toBe('up');
    expect(res.body.checks.postgis.status).toBe('down');
    expect(res.body.checks.postgis.errorCode).toBe('POSTGIS_UNAVAILABLE');
  });

  it('GET /api/v1/ready returns 503 degraded when Redis PING fails', async () => {
    app = await createHealthTestApp({ dbOk: true, postgisOk: true, redisOk: false });

    const res = await request(app.getHttpServer()).get('/api/v1/ready').expect(503);

    expect(res.body.status).toBe('degraded');
    expect(res.body.checks.database.status).toBe('up');
    expect(res.body.checks.postgis.status).toBe('up');
    expect(res.body.checks.redis.status).toBe('down');
    expect(res.body.checks.redis.errorCode).toBe('REDIS_UNREACHABLE');
  });

  it('boots full AppModule with SKIP_DB_CONNECT_ON_BOOT=true and wires HealthController cleanly', async () => {
    const prevSkip = process.env.SKIP_DB_CONNECT_ON_BOOT;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.SKIP_DB_CONNECT_ON_BOOT = 'true';
    process.env.NODE_ENV = 'test';

    try {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(PrismaService)
        .useValue({
          ping: vi.fn().mockResolvedValue({
            dbOk: true,
            postgisOk: true,
            postgisVersion: '3.4',
            latencyMs: 1,
          }),
          systemSetting: { findUnique: vi.fn().mockResolvedValue(null) },
          auditLog: { create: vi.fn() },
        })
        .overrideProvider(RedisService)
        .useValue({
          ping: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }),
        })
        .compile();

      app = moduleRef.createNestApplication();
      configureApp(app);
      await app.init();

      const controller = app.get(HealthController);
      expect(controller).toBeDefined();

      const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
      expect(res.body.status).toBe('ok');

      const settingsRes = await request(app.getHttpServer())
        .get('/api/v1/settings/public')
        .expect(200);
      expect(settingsRes.body.currency).toBe('EGP');
      expect(settingsRes.body.timezone).toBe('Africa/Cairo');
    } finally {
      if (prevSkip === undefined) {
        delete process.env.SKIP_DB_CONNECT_ON_BOOT;
      } else {
        process.env.SKIP_DB_CONNECT_ON_BOOT = prevSkip;
      }
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });

  it('GET /api/v1/ready returns 503 degraded if GPS_PROVIDER=mock in production without override', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              nodeEnv: 'production',
              gpsProvider: 'mock',
              allowMockGpsInProduction: false,
            }),
          ],
        }),
        HealthModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({
        ping: vi.fn().mockResolvedValue({
          dbOk: true,
          postgisOk: true,
          postgisVersion: '3.4',
          latencyMs: 1,
        }),
      })
      .overrideProvider(RedisService)
      .useValue({
        ping: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }),
      })
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const res = await request(app.getHttpServer()).get('/api/v1/ready').expect(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.checks.gpsConfig.status).toBe('invalid');
    expect(res.body.checks.gpsConfig.errorCode).toBe('GPS_MOCK_FORBIDDEN_IN_PRODUCTION');
    expect(res.body.checks.gps).toMatchObject({
      provider: 'mock',
      configured: false,
      healthy: false,
      errorCode: 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION',
    });
  });

  it('GET /api/v1/ready reports healthy ok with MANUAL_OPERATIONS_MODE in GPS_PROVIDER=manual production mode (with and without GpsService)', async () => {
    app = await createHealthTestApp(
      { dbOk: true, postgisOk: true, postgisVersion: '3.4 USE_GEOS=1', redisOk: true },
      {
        NODE_ENV: 'production',
        GPS_PROVIDER: 'manual',
        JWT_ACCESS_SECRET: 'prod_access_secret_at_least_32_characters_long_001',
        JWT_REFRESH_SECRET: 'prod_refresh_secret_at_least_32_characters_long_002',
      },
    );

    const res = await request(app.getHttpServer()).get('/api/v1/ready').expect(200);

    expect(res.body.status).toBe('ok');
    expect(res.body.checks.gpsConfig).toMatchObject({
      status: 'ok',
      provider: 'manual',
    });
    expect(res.body.checks.gps).toMatchObject({
      provider: 'manual',
      configured: true,
      healthy: true,
      circuitState: 'CLOSED',
      reasonCode: 'MANUAL_OPERATIONS_MODE',
    });
    expect(res.body.checks.gps.errorCode).toBeUndefined();

    // Direct HealthService fallback (when optional GpsService is omitted) must also report manual healthy
    const directHealth = new HealthService(
      {
        ping: vi.fn().mockResolvedValue({
          dbOk: true,
          postgisOk: true,
          postgisVersion: '3.4',
          latencyMs: 1,
        }),
      } as never,
      { ping: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }) } as never,
      {
        get: (key: string) =>
          key === 'nodeEnv'
            ? 'production'
            : key === 'gpsProvider'
              ? 'manual'
              : key === 'allowMockGpsInProduction'
                ? false
                : undefined,
      } as never,
    );
    const direct = await directHealth.getReadiness();
    expect(direct.ready).toBe(true);
    expect(direct.body.status).toBe('ok');
    expect(direct.body.checks.gps).toMatchObject({
      provider: 'manual',
      configured: true,
      healthy: true,
      circuitState: 'CLOSED',
      reasonCode: 'MANUAL_OPERATIONS_MODE',
    });
  });
});
