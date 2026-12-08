import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { sanitizeErrorMessage } from '../../common/utils/redact';
import type { AppEnv } from '../../config/env';

export interface RedisPingResult {
  ok: boolean;
  latencyMs: number;
  errorCode?: string;
}

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;
  private isShuttingDown = false;

  constructor(
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {
    const redisUrl =
      configService?.get('redisUrl', { infer: true }) ??
      process.env.REDIS_URL ??
      'redis://127.0.0.1:6379';
    const skipConnect =
      configService?.get('skipDbConnectOnBoot', { infer: true }) ??
      process.env.SKIP_DB_CONNECT_ON_BOOT === 'true';
    const nodeEnv = configService?.get('nodeEnv', { infer: true }) ?? process.env.NODE_ENV;
    const disableAutoReconnect = skipConnect || nodeEnv === 'test';

    this.client = new Redis(redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      retryStrategy: (times: number) => {
        if (disableAutoReconnect || this.isShuttingDown) {
          return null;
        }
        return Math.min(200 * 2 ** Math.min(times - 1, 5), 10_000);
      },
    });

    this.client.on('error', (error: Error) => {
      this.logger.warn(`Redis client error: ${sanitizeErrorMessage(error.message)}`);
    });
  }

  getClient(): Redis {
    return this.client;
  }

  async onModuleInit(): Promise<void> {
    const skipConnect =
      this.configService?.get('skipDbConnectOnBoot', { infer: true }) ??
      process.env.SKIP_DB_CONNECT_ON_BOOT === 'true';
    const nodeEnv = this.configService?.get('nodeEnv', { infer: true }) ?? process.env.NODE_ENV;

    if (skipConnect || nodeEnv === 'test') {
      return;
    }

    try {
      await this.client.connect();
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : 'Unknown Redis connect failure';
      this.logger.warn(`Deferred Redis connection on boot: ${sanitizeErrorMessage(rawMessage)}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.isShuttingDown = true;
    if (this.client.status === 'end') {
      return;
    }
    if (this.client.status === 'ready' || this.client.status === 'connect') {
      await this.client.quit().catch(() => {
        this.client.disconnect();
      });
      return;
    }
    this.client.disconnect();
  }

  async ping(): Promise<RedisPingResult> {
    const start = Date.now();
    if (this.isShuttingDown) {
      return {
        ok: false,
        latencyMs: 0,
        errorCode: 'REDIS_UNREACHABLE',
      };
    }

    try {
      if (this.client.status === 'wait' || this.client.status === 'end') {
        await this.client.connect();
      }
      const reply = await this.client.ping();
      const ok = reply.toUpperCase() === 'PONG';
      return {
        ok,
        latencyMs: Date.now() - start,
        ...(ok ? {} : { errorCode: 'REDIS_UNEXPECTED_PING_REPLY' }),
      };
    } catch {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        errorCode: 'REDIS_UNREACHABLE',
      };
    }
  }
}
