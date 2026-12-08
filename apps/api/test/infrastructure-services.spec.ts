import type { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../src/config/env';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { RedisService } from '../src/modules/redis/redis.service';

describe('PrismaService & RedisService reliability and log sanitization', () => {
  describe('PrismaService.ping()', () => {
    it('returns dbOk=true and postgisVersion when SELECT 1 and PostGIS_Version() succeed', async () => {
      const prisma = new PrismaService();
      const queryRawSpy = vi
        .spyOn(prisma, '$queryRaw')
        .mockResolvedValueOnce([{ ok: 1 }])
        .mockResolvedValueOnce([{ version: '3.4 USE_GEOS=1 USE_PROJ=1' }]);

      const result = await prisma.ping();
      expect(result.dbOk).toBe(true);
      expect(result.postgisOk).toBe(true);
      expect(result.postgisVersion).toContain('3.4');
      expect(queryRawSpy).toHaveBeenCalledTimes(2);
    });

    it('returns dbOk=false and DB_UNREACHABLE when SELECT 1 throws', async () => {
      const prisma = new PrismaService();
      vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

      const result = await prisma.ping();
      expect(result.dbOk).toBe(false);
      expect(result.postgisOk).toBe(false);
      expect(result.errorCode).toBe('DB_UNREACHABLE');
    });

    it('returns dbOk=true, postgisOk=false, POSTGIS_UNAVAILABLE when PostGIS is missing or throws', async () => {
      const prisma = new PrismaService();
      vi.spyOn(prisma, '$queryRaw')
        .mockResolvedValueOnce([{ ok: 1 }])
        .mockRejectedValueOnce(new Error('function postgis_version() does not exist'));

      const missingFnResult = await prisma.ping();
      expect(missingFnResult.dbOk).toBe(true);
      expect(missingFnResult.postgisOk).toBe(false);
      expect(missingFnResult.errorCode).toBe('POSTGIS_UNAVAILABLE');

      vi.spyOn(prisma, '$queryRaw')
        .mockResolvedValueOnce([{ ok: 1 }])
        .mockResolvedValueOnce([{ version: '' }]);

      const emptyVerResult = await prisma.ping();
      expect(emptyVerResult.dbOk).toBe(true);
      expect(emptyVerResult.postgisOk).toBe(false);
      expect(emptyVerResult.errorCode).toBe('POSTGIS_UNAVAILABLE');
    });
  });

  describe('RedisService reconnection, ping recovery, and sanitized logging', () => {
    function createConfig(overrides: Partial<AppEnv>): ConfigService<AppEnv> {
      return {
        get: (key: keyof AppEnv) => overrides[key],
      } as unknown as ConfigService<AppEnv>;
    }

    it('uses bounded exponential retryStrategy in non-test mode and null in test/skip mode', async () => {
      const prodRedis = new RedisService(
        createConfig({
          nodeEnv: 'production',
          skipDbConnectOnBoot: false,
          redisUrl: 'redis://:SuperSecretProdRedis@127.0.0.1:6379',
        }),
      );
      const testRedis = new RedisService(
        createConfig({
          nodeEnv: 'test',
          skipDbConnectOnBoot: false,
          redisUrl: 'redis://127.0.0.1:6379',
        }),
      );

      try {
        const prodStrategy = prodRedis.getClient().options.retryStrategy;
        const testStrategy = testRedis.getClient().options.retryStrategy;

        expect(typeof prodStrategy).toBe('function');
        const attempt1 = prodStrategy?.(1);
        const attempt3 = prodStrategy?.(3);
        const attempt20 = prodStrategy?.(20);
        expect(typeof attempt1).toBe('number');
        expect(typeof attempt3).toBe('number');
        expect(attempt1 as number).toBeGreaterThan(0);
        expect(attempt3 as number).toBeGreaterThan(attempt1 as number);
        expect(attempt20 as number).toBeLessThanOrEqual(10_000);

        expect(testStrategy?.(1)).toBeNull();
      } finally {
        await prodRedis.onModuleDestroy();
        await testRedis.onModuleDestroy();
      }
    });

    it('recovers in ping() from both wait and end client statuses after transient failure', async () => {
      const redisService = new RedisService(
        createConfig({
          nodeEnv: 'test',
          skipDbConnectOnBoot: true,
          redisUrl: 'redis://127.0.0.1:6379',
        }),
      );

      try {
        const client = redisService.getClient() as unknown as {
          status: string;
          connect: () => Promise<void>;
          ping: () => Promise<string>;
          quit: () => Promise<'OK'>;
          disconnect: () => void;
        };

        const connectMock = vi.fn().mockImplementation(async () => {
          client.status = 'ready';
        });
        const pingMock = vi.fn().mockResolvedValue('PONG');
        client.connect = connectMock;
        client.ping = pingMock;

        // Simulate initial 'wait' status -> connects and succeeds
        client.status = 'wait';
        const waitRes = await redisService.ping();
        expect(waitRes.ok).toBe(true);
        expect(connectMock).toHaveBeenCalledTimes(1);

        // Simulate failed boot / transient drop leaving client in 'end' status -> reconnects cleanly!
        client.status = 'end';
        const endRes = await redisService.ping();
        expect(endRes.ok).toBe(true);
        expect(connectMock).toHaveBeenCalledTimes(2);
      } finally {
        await redisService.onModuleDestroy();
      }
    });

    it('sanitizes Redis connection URLs and credentials in error and boot warning logs', async () => {
      const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const redisService = new RedisService(
        createConfig({
          nodeEnv: 'production',
          skipDbConnectOnBoot: false,
          redisUrl: 'redis://:SuperSecretRedisPass@redis:6379',
        }),
      );

      try {
        const client = redisService.getClient();
        client.connect = vi
          .fn()
          .mockRejectedValue(
            new Error('connect ECONNREFUSED redis://:SuperSecretRedisPass@redis:6379 password=abc'),
          );

        await redisService.onModuleInit();
        client.emit(
          'error',
          new Error('auth failed for https://admin:top_secret@redis-proxy.internal:6379'),
        );

        const loggedMessages = warnSpy.mock.calls.map((call) => String(call[0]));
        expect(loggedMessages.length).toBeGreaterThanOrEqual(2);
        for (const msg of loggedMessages) {
          expect(msg).not.toContain('SuperSecretRedisPass');
          expect(msg).not.toContain('top_secret');
          expect(msg).not.toContain('password=abc');
        }
      } finally {
        warnSpy.mockRestore();
        await redisService.onModuleDestroy();
      }
    });
  });
});
