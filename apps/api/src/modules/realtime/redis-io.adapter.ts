import { type INestApplicationContext, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { isSameOriginHttpRequest } from '../../common/utils/http-origin';
import { sanitizeErrorMessage } from '../../common/utils/redact';
import { normalizeCorsOriginEntry, parseCorsOrigins, type AppEnv } from '../../config/env';

export interface RedisClientPair {
  pubClient: Redis;
  subClient: Redis;
}

export interface RedisIoAdapterOptions {
  corsOrigins?: string[];
  path?: string;
  enableRedisAdapter?: boolean;
  redisClientFactory?: () => RedisClientPair;
}

type IoAdapterServerArg = Parameters<IoAdapter['close']>[0];

export class RedisIoAdapter extends IoAdapter {
  private readonly adapterLogger = new Logger(RedisIoAdapter.name);
  private readonly socketPath: string;
  private readonly explicitOrigins?: string[];
  private readonly enableRedisAdapter?: boolean;
  private readonly redisClientFactory?: () => RedisClientPair;

  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private ioServer: Server | null = null;
  private isClosing = false;

  constructor(
    private readonly appContext: INestApplicationContext,
    options?: RedisIoAdapterOptions,
  ) {
    super(appContext);
    this.socketPath = options?.path ?? '/socket.io';
    this.explicitOrigins = options?.corsOrigins?.map(normalizeCorsOriginEntry);
    this.enableRedisAdapter = options?.enableRedisAdapter;
    this.redisClientFactory = options?.redisClientFactory;
  }

  isRedisAdapterAttached(): boolean {
    return this.adapterConstructor !== null;
  }

  async connectToRedis(): Promise<boolean> {
    if (this.adapterConstructor) {
      return true;
    }

    const configService = this.getConfigService();
    const skipConnect =
      configService?.get('skipDbConnectOnBoot', { infer: true }) ??
      process.env.SKIP_DB_CONNECT_ON_BOOT === 'true';
    const nodeEnv = configService?.get('nodeEnv', { infer: true }) ?? process.env.NODE_ENV;

    if (this.enableRedisAdapter === false) {
      return false;
    }

    if (!this.redisClientFactory && (skipConnect || (nodeEnv === 'test' && this.enableRedisAdapter !== true))) {
      return false;
    }

    let pubClient: Redis | null = null;
    let subClient: Redis | null = null;
    let initialConnected = false;

    try {
      if (this.redisClientFactory) {
        const pair = this.redisClientFactory();
        pubClient = pair.pubClient;
        subClient = pair.subClient;
      } else {
        const redisUrl =
          configService?.get('redisUrl', { infer: true }) ??
          process.env.REDIS_URL ??
          'redis://127.0.0.1:6379';
        const retryStrategy = (times: number): number | null => {
          if (this.isClosing) return null;
          if (!initialConnected && times > 2) return null;
          return Math.min(200 * 2 ** Math.min(times - 1, 5), 10_000);
        };
        pubClient = new Redis(redisUrl, {
          lazyConnect: true,
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
          connectTimeout: 2000,
          retryStrategy,
        });
        subClient = pubClient.duplicate({ retryStrategy });
      }

      pubClient.on('error', (error: Error) => {
        this.adapterLogger.warn(
          `Socket.IO Redis pubClient error: ${sanitizeErrorMessage(error.message)}`,
        );
      });
      subClient.on('error', (error: Error) => {
        this.adapterLogger.warn(
          `Socket.IO Redis subClient error: ${sanitizeErrorMessage(error.message)}`,
        );
      });

      const connectTasks: Promise<unknown>[] = [];
      if (pubClient.status !== 'ready') {
        connectTasks.push(pubClient.connect());
      }
      if (subClient.status !== 'ready') {
        connectTasks.push(subClient.connect());
      }
      if (connectTasks.length > 0) {
        await Promise.all(connectTasks);
      }
      if (this.isClosing) {
        await this.closeRedisClients(pubClient, subClient);
        return false;
      }
      initialConnected = true;

      this.pubClient = pubClient;
      this.subClient = subClient;
      this.adapterConstructor = createAdapter(pubClient, subClient);
      if (this.ioServer) {
        this.ioServer.adapter(this.adapterConstructor);
      }
      this.adapterLogger.log('Attached @socket.io/redis-adapter for cross-instance Socket.IO fanout.');
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Redis adapter error';
      this.adapterLogger.warn(
        `Socket.IO Redis adapter unavailable, using single-node in-memory adapter: ${sanitizeErrorMessage(message)}`,
      );
      await this.closeRedisClients(pubClient, subClient);
      this.pubClient = null;
      this.subClient = null;
      this.adapterConstructor = null;
      return false;
    }
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const allowedOrigins = new Set(this.resolveAllowedOrigins());
    const isOriginAllowed = (origin: string | undefined): boolean => {
      if (!origin) return true;
      if (allowedOrigins.has('*')) return true;
      try {
        return allowedOrigins.has(normalizeCorsOriginEntry(origin));
      } catch {
        return false;
      }
    };

    const mergedOptions: Partial<ServerOptions> = {
      ...(options ?? {}),
      path: this.socketPath,
      transports: ['websocket', 'polling'],
      allowEIO3: false,
      allowRequest: (req, callback) => {
        const rawOrigin = req.headers.origin;
        const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
        const sockEncrypted = Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);
        if (!isOriginAllowed(origin) && !isSameOriginHttpRequest(origin, req.headers, sockEncrypted)) {
          callback('Origin not allowed by CORS', false);
          return;
        }
        callback(null, true);
      },
      cors: {
        origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
          if (isOriginAllowed(origin)) {
            callback(null, true);
            return;
          }
          callback(null, false);
        },
        credentials: true,
        methods: ['GET', 'POST'],
      },
    };

    const server = super.createIOServer(port, mergedOptions as ServerOptions) as Server;
    this.ioServer = server;
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }

  override async close(server: IoAdapterServerArg): Promise<void> {
    this.isClosing = true;
    if (server) {
      await super.close(server);
    }
    await this.teardownRedisClients();
    this.ioServer = null;
  }

  override async dispose(): Promise<void> {
    this.isClosing = true;
    await this.teardownRedisClients();
    this.ioServer = null;
    await super.dispose();
  }

  private async teardownRedisClients(): Promise<void> {
    const pub = this.pubClient;
    const sub = this.subClient;
    this.pubClient = null;
    this.subClient = null;
    this.adapterConstructor = null;
    await this.closeRedisClients(pub, sub);
  }

  private getConfigService(): ConfigService<AppEnv> | undefined {
    try {
      return this.appContext.get<ConfigService<AppEnv>>(ConfigService, { strict: false });
    } catch {
      return undefined;
    }
  }

  private resolveAllowedOrigins(): string[] {
    if (this.explicitOrigins && this.explicitOrigins.length > 0) {
      return this.explicitOrigins;
    }
    const configService = this.getConfigService();
    const configured = configService?.get('corsOrigins', { infer: true });
    if (Array.isArray(configured) && configured.length > 0) {
      return configured.map(normalizeCorsOriginEntry);
    }
    const rawEnvOrigins = process.env.CORS_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000';
    return parseCorsOrigins(rawEnvOrigins);
  }

  private async closeRedisClients(pubClient: Redis | null, subClient: Redis | null): Promise<void> {
    const targets = [pubClient, subClient].filter((client): client is Redis => client !== null);
    await Promise.all(
      targets.map(async (client) => {
        try {
          if (client.status === 'end') return;
          if (client.status === 'ready' || client.status === 'connect') {
            await client.quit().catch(() => {
              client.disconnect();
            });
            return;
          }
          client.disconnect();
        } catch {
          // Ignore teardown errors
        }
      }),
    );
  }
}
