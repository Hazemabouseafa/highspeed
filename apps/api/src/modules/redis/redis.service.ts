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

  constructor(
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {
    const redisUrl =
      configService?.get('redisUrl', { infer: true }) ??
      process.env.REDIS_URL ??
      'redis://127.0.0.1:6379';

    this.client = new Redis(redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      retryStrategy: () => null,
    });

    this.client.on('error', (error: Error) => {
      this.logger.warn(`Redis client error: ${error.message}`);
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
      const message = error instanceof Error ? error.message : 'Unknown Redis connect failure';
      this.logger.warn(`Deferred Redis connection on boot: ${message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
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
    try {
      if (this.client.status === 'wait') {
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
