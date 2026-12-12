import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnv, GpsProviderMode, NodeEnvironment } from '../../config/env';
import { GpsService, type GpsReadinessTelemetry } from '../gps/gps.service';
import { PrismaService, type DatabasePingResult } from '../prisma/prisma.service';
import { RedisService, type RedisPingResult } from '../redis/redis.service';

export interface LivenessResponse {
  status: 'ok';
  service: 'api';
  timestampUtc: string;
}

export interface ReadinessResponse {
  status: 'ok' | 'degraded';
  service: 'api';
  timestampUtc: string;
  checks: {
    database: {
      status: 'up' | 'down';
      latencyMs: number;
      errorCode?: string;
    };
    postgis: {
      status: 'up' | 'down';
      version: string | null;
      errorCode?: string;
    };
    redis: {
      status: 'up' | 'down';
      latencyMs: number;
      errorCode?: string;
    };
    gpsConfig: {
      status: 'ok' | 'invalid';
      provider: string;
      errorCode?: string;
    };
    gps: GpsReadinessTelemetry;
  };
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
    @Optional()
    @Inject(GpsService)
    private readonly gpsService?: GpsService,
  ) {}

  getLiveness(): LivenessResponse {
    return {
      status: 'ok',
      service: 'api',
      timestampUtc: new Date().toISOString(),
    };
  }

  async getReadiness(): Promise<{ ready: boolean; body: ReadinessResponse }> {
    const [dbSettled, redisSettled] = await Promise.allSettled([
      this.prisma.ping(),
      this.redis.ping(),
    ]);

    const dbPing: DatabasePingResult =
      dbSettled.status === 'fulfilled'
        ? dbSettled.value
        : {
            dbOk: false,
            postgisOk: false,
            postgisVersion: null,
            latencyMs: 0,
            errorCode: 'DB_UNREACHABLE',
          };

    const redisPing: RedisPingResult =
      redisSettled.status === 'fulfilled'
        ? redisSettled.value
        : {
            ok: false,
            latencyMs: 0,
            errorCode: 'REDIS_UNREACHABLE',
          };

    const nodeEnv: NodeEnvironment =
      this.configService?.get('nodeEnv', { infer: true }) ??
      (process.env.NODE_ENV as NodeEnvironment | undefined) ??
      'development';
    const gpsProvider: GpsProviderMode | string =
      this.configService?.get('gpsProvider', { infer: true }) ??
      (process.env.GPS_PROVIDER?.trim().toLowerCase() ||
        (nodeEnv === 'production' ? 'manual' : 'mock'));
    const allowMockInProd =
      this.configService?.get('allowMockGpsInProduction', { infer: true }) ??
      process.env.ALLOW_MOCK_GPS_IN_PRODUCTION === 'true';

    const gpsValid = !(nodeEnv === 'production' && gpsProvider === 'mock' && !allowMockInProd);
    const gpsTelemetry: GpsReadinessTelemetry = this.gpsService
      ? await this.gpsService.getReadinessTelemetry().catch(() => ({
          provider: gpsProvider,
          configured: false,
          healthy: false,
          circuitState: 'CLOSED' as const,
          lastSuccessfulSyncAt: null,
          errorCode: gpsValid ? 'GPS_PROVIDER_UNAVAILABLE' : 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION',
        }))
      : {
          provider: gpsProvider,
          configured: gpsValid && (gpsProvider === 'mock' || gpsProvider === 'manual'),
          healthy: gpsValid && (gpsProvider === 'mock' || gpsProvider === 'manual'),
          circuitState: 'CLOSED',
          lastSuccessfulSyncAt: null,
          ...(gpsValid
            ? gpsProvider === 'manual'
              ? { reasonCode: 'MANUAL_OPERATIONS_MODE' }
              : gpsProvider === 'itrack'
                ? { errorCode: 'ITRACK_CONTRACT_NOT_FINALIZED' }
                : {}
            : { errorCode: 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION' }),
        };

    const ready = dbPing.dbOk && dbPing.postgisOk && redisPing.ok && gpsValid;

    return {
      ready,
      body: {
        status: ready ? 'ok' : 'degraded',
        service: 'api',
        timestampUtc: new Date().toISOString(),
        checks: {
          database: {
            status: dbPing.dbOk ? 'up' : 'down',
            latencyMs: dbPing.latencyMs,
            ...(dbPing.dbOk ? {} : { errorCode: dbPing.errorCode ?? 'DB_UNREACHABLE' }),
          },
          postgis: {
            status: dbPing.postgisOk ? 'up' : 'down',
            version: dbPing.postgisVersion,
            ...(dbPing.postgisOk ? {} : { errorCode: 'POSTGIS_UNAVAILABLE' }),
          },
          redis: {
            status: redisPing.ok ? 'up' : 'down',
            latencyMs: redisPing.latencyMs,
            ...(redisPing.ok ? {} : { errorCode: redisPing.errorCode ?? 'REDIS_UNREACHABLE' }),
          },
          gpsConfig: {
            status: gpsValid ? 'ok' : 'invalid',
            provider: gpsProvider,
            ...(gpsValid ? {} : { errorCode: 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION' }),
          },
          gps: gpsTelemetry,
        },
      },
    };
  }
}
