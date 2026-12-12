import type { GpsProviderCapabilities } from '@smart-fleet/shared/contracts/gps';
import { Queue, Worker, type ConnectionOptions, type Job, type RepeatOptions } from 'bullmq';
import Redis from 'ioredis';
import { createWorkerPgPool, type SqlPool } from './common/db';
import type { WorkerRedisClient } from './common/events';
import { createWorkerLogger, type WorkerLogger } from './common/logger';
import { sanitizeErrorMessage } from './common/redact';
import {
  getConfiguredItrackSecrets,
  validateWorkerEnv,
  type WorkerEnv,
} from './config/env';
import {
  touchHeartbeat,
  WorkerHealthServer,
  type WorkerHealthCheckReport,
} from './health';
import { runExpirySweepJob } from './jobs/expiry-sweep.processor';
import { runFixedTripSchedulerJob } from './jobs/fixed-trip-scheduler.processor';
import { runGpsPollJob } from './jobs/gps-poll.processor';
import { runGpsRetentionPrunerJob } from './jobs/gps-retention-pruner.processor';
import { runGpsStalenessSweepJob } from './jobs/gps-staleness-sweep.processor';
import { WorkerGpsProviderRegistry } from './providers/provider-registry';
import { CircuitBreaker } from './resilience/circuit-breaker';
import { TokenBucketRateLimiter } from './resilience/rate-limiter';

export const WORKER_QUEUE_NAMES = {
  GPS_POLL: 'gps-poll',
  GPS_STALENESS_SWEEP: 'gps-staleness-sweep',
  FIXED_TRIP_SCHEDULER: 'fixed-trip-scheduler',
  GPS_RETENTION_PRUNER: 'gps-retention-pruner',
  EXPIRY_SWEEP: 'expiry-sweep',
} as const;

export type WorkerQueueName = (typeof WORKER_QUEUE_NAMES)[keyof typeof WORKER_QUEUE_NAMES];

export interface WorkerJobSchedule {
  queueName: WorkerQueueName;
  schedulerId: string;
  jobName: string;
  repeat: Omit<RepeatOptions, 'key'>;
  data: Record<string, unknown>;
}

export function buildWorkerSchedules(
  env: WorkerEnv,
  capabilities: GpsProviderCapabilities,
  providerConfigured: boolean,
): WorkerJobSchedule[] {
  const schedules: WorkerJobSchedule[] = [];

  if (providerConfigured && env.gpsProvider !== 'manual') {
    const pollSeconds = Math.max(5, capabilities.recommendedPollIntervalSeconds);
    schedules.push({
      queueName: WORKER_QUEUE_NAMES.GPS_POLL,
      schedulerId: 'gps-poll-schedule',
      jobName: 'poll-gps',
      repeat: { every: pollSeconds * 1_000 },
      data: { provider: env.gpsProvider },
    });
  }

  schedules.push(
    {
      queueName: WORKER_QUEUE_NAMES.GPS_STALENESS_SWEEP,
      schedulerId: 'gps-staleness-sweep-schedule',
      jobName: 'sweep-gps-staleness',
      repeat: { every: 30_000 },
      data: { pollIntervalSeconds: capabilities.recommendedPollIntervalSeconds },
    },
    {
      queueName: WORKER_QUEUE_NAMES.FIXED_TRIP_SCHEDULER,
      schedulerId: 'fixed-trip-scheduler-schedule',
      jobName: 'schedule-fixed-trips',
      repeat: { every: 6 * 3_600_000 },
      data: { days: env.fixedTripHorizonDays },
    },
    {
      queueName: WORKER_QUEUE_NAMES.GPS_RETENTION_PRUNER,
      schedulerId: 'gps-retention-pruner-schedule',
      jobName: 'prune-gps-history',
      repeat: { pattern: '15 3 * * *', tz: env.appTimezone },
      data: { retentionDays: env.gpsHistoryRetentionDays },
    },
    {
      queueName: WORKER_QUEUE_NAMES.EXPIRY_SWEEP,
      schedulerId: 'expiry-sweep-schedule',
      jobName: 'sweep-expiries',
      repeat: { every: 60_000 },
      data: {},
    },
  );

  return schedules;
}

export function parseBullMqConnectionOptions(redisUrl: string): ConnectionOptions {
  const parsed = new URL(redisUrl);
  const dbPath = parsed.pathname.replace(/^\/+/, '');
  const dbNumber = dbPath ? Number(dbPath) : 0;

  return {
    host: parsed.hostname || '127.0.0.1',
    port: parsed.port ? Number(parsed.port) : 6379,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    ...(Number.isInteger(dbNumber) && dbNumber > 0 ? { db: dbNumber } : {}),
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };
}

export interface WorkerRuntime {
  readonly env: WorkerEnv;
  readonly healthServer: WorkerHealthServer;
  start(): Promise<void>;
  stop(): Promise<void>;
  getHealthReport(): Promise<WorkerHealthCheckReport>;
}

export function createWorkerRuntime(env: WorkerEnv): WorkerRuntime {
  const extraSecrets = getConfiguredItrackSecrets(env);
  const logger: WorkerLogger = createWorkerLogger('WorkerRuntime', extraSecrets);
  const registry = new WorkerGpsProviderRegistry(env);
  const configStatus = registry.getConfigStatus();
  const provider = registry.getActiveProvider();
  const capabilities = provider.getCapabilities();

  const rateLimiter = new TokenBucketRateLimiter({
    maxRequestsPerMinute: capabilities.maxRequestsPerMinute,
  });
  const circuitBreaker = new CircuitBreaker({
    failureThreshold: 5,
    baseCooldownMs: 15_000,
    maxCooldownMs: 300_000,
    extraSecrets,
  });

  const db: SqlPool = createWorkerPgPool(env.databaseUrl);
  const cacheRedis = new Redis(env.redisUrl, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 3_000,
    retryStrategy: (times: number) => {
      if (env.skipWorkerConnectOnBoot || env.nodeEnv === 'test' || isShuttingDown) {
        return null;
      }
      return Math.min(200 * 2 ** Math.min(times - 1, 5), 10_000);
    },
  });
  cacheRedis.on('error', (error: Error) => {
    logger.warn(`Redis client error: ${sanitizeErrorMessage(error.message)}`);
  });

  let isShuttingDown = false;
  let started = false;
  let stopPromise: Promise<void> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  const queues: Queue[] = [];
  const workers: Worker[] = [];

  const getHealthReport = async (): Promise<WorkerHealthCheckReport> => {
    if (isShuttingDown) {
      return {
        healthy: false,
        checks: {
          shuttingDown: true,
          queues: { status: 'stopping', count: queues.length },
        },
      };
    }

    if (env.skipWorkerConnectOnBoot) {
      return {
        healthy: true,
        checks: {
          mode: 'skip-connect',
          gpsProvider: configStatus.provider,
          providerConfigured: configStatus.configured,
          queues: { status: 'skipped', count: 0 },
        },
      };
    }

    let pgUp = false;
    let redisUp = false;
    try {
      await db.query('SELECT 1');
      pgUp = true;
    } catch {
      pgUp = false;
    }

    try {
      const pong = await cacheRedis.ping();
      redisUp = pong.toUpperCase() === 'PONG';
    } catch {
      redisUp = false;
    }

    const cbSnap = circuitBreaker.getSnapshot();
    const healthy = pgUp && redisUp;

    return {
      healthy,
      checks: {
        postgres: { status: pgUp ? 'up' : 'down' },
        redis: { status: redisUp ? 'up' : 'down' },
        queues: { status: queues.length > 0 ? 'up' : 'down', count: queues.length },
        gps: {
          provider: configStatus.provider,
          configured: configStatus.configured,
          circuitState: cbSnap.state,
          consecutiveFailures: cbSnap.consecutiveFailures,
          ...(cbSnap.lastErrorCode ? { lastErrorCode: cbSnap.lastErrorCode } : {}),
        },
      },
    };
  };

  const healthServer = new WorkerHealthServer({
    port: env.workerHealthPort,
    host: '0.0.0.0',
    heartbeatFile: env.workerHeartbeatFile,
    checkHealth: getHealthReport,
    logger,
  });

  const executeJob = async (queueName: WorkerQueueName, job: Job): Promise<unknown> => {
    switch (queueName) {
      case WORKER_QUEUE_NAMES.GPS_POLL: {
        const externalDeviceIds = Array.isArray(job.data?.externalDeviceIds)
          ? (job.data.externalDeviceIds as unknown[]).filter(
              (v): v is string => typeof v === 'string' && v.trim().length > 0,
            )
          : undefined;
        return runGpsPollJob({
          db,
          redis: cacheRedis as unknown as WorkerRedisClient,
          provider,
          rateLimiter,
          circuitBreaker,
          externalDeviceIds,
          extraSecrets,
          logger,
        });
      }
      case WORKER_QUEUE_NAMES.GPS_STALENESS_SWEEP: {
        return runGpsStalenessSweepJob({
          db,
          redis: cacheRedis as unknown as WorkerRedisClient,
          pollIntervalSeconds: capabilities.recommendedPollIntervalSeconds,
          logger,
        });
      }
      case WORKER_QUEUE_NAMES.FIXED_TRIP_SCHEDULER: {
        const days =
          typeof job.data?.days === 'number' && Number.isInteger(job.data.days)
            ? job.data.days
            : env.fixedTripHorizonDays;
        return runFixedTripSchedulerJob({
          db,
          days,
          logger,
        });
      }
      case WORKER_QUEUE_NAMES.GPS_RETENTION_PRUNER: {
        return runGpsRetentionPrunerJob({
          db,
          retentionDays: env.gpsHistoryRetentionDays,
        });
      }
      case WORKER_QUEUE_NAMES.EXPIRY_SWEEP: {
        return runExpirySweepJob({
          db,
          redis: cacheRedis as unknown as WorkerRedisClient,
          logger,
        });
      }
    }
  };

  const start = async (): Promise<void> => {
    if (started) return;
    started = true;

    await healthServer.start();
    await touchHeartbeat(env.workerHeartbeatFile, new Date(), logger);
    heartbeatTimer = setInterval(() => {
      void touchHeartbeat(env.workerHeartbeatFile, new Date(), logger);
    }, 15_000);
    heartbeatTimer.unref?.();

    if (env.skipWorkerConnectOnBoot) {
      logger.info('Worker booted with SKIP_WORKER_CONNECT_ON_BOOT=true');
      return;
    }

    try {
      await cacheRedis.connect();
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Redis connect failure';
      logger.warn(`Deferred cache Redis connect on boot: ${sanitizeErrorMessage(msg)}`);
    }

    const bullConnection = parseBullMqConnectionOptions(env.redisUrl);
    const schedules = buildWorkerSchedules(env, capabilities, configStatus.configured);

    for (const queueName of Object.values(WORKER_QUEUE_NAMES)) {
      const queue = new Queue(queueName, { connection: bullConnection });
      queue.on('error', (error: Error) => {
        logger.warn(`BullMQ queue error (${queueName}): ${sanitizeErrorMessage(error.message)}`);
      });
      queues.push(queue);

      const worker = new Worker(
        queueName,
        async (job) => executeJob(queueName, job),
        {
          connection: bullConnection,
          concurrency: 1,
        },
      );
      worker.on('completed', () => {
        void touchHeartbeat(env.workerHeartbeatFile, new Date(), logger);
      });
      worker.on('failed', (_job, error: Error) => {
        logger.error(
          `BullMQ job failed (${queueName}): ${sanitizeErrorMessage(error.message)}`,
        );
      });
      worker.on('error', (error: Error) => {
        logger.warn(`BullMQ worker error (${queueName}): ${sanitizeErrorMessage(error.message)}`);
      });
      workers.push(worker);
    }

    for (const sched of schedules) {
      const queue = queues.find((q) => q.name === sched.queueName);
      if (!queue) continue;
      await queue.upsertJobScheduler(sched.schedulerId, sched.repeat, {
        name: sched.jobName,
        data: sched.data,
        opts: {
          removeOnComplete: 100,
          removeOnFail: 200,
        },
      });
    }

    logger.info('Worker queues and repeatable schedules registered', {
      queues: Object.values(WORKER_QUEUE_NAMES),
      schedulesCount: schedules.length,
      gpsProvider: configStatus.provider,
      providerConfigured: configStatus.configured,
    });
  };

  const stop = async (): Promise<void> => {
    if (stopPromise) {
      return stopPromise;
    }

    isShuttingDown = true;
    stopPromise = (async () => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }

      await Promise.allSettled(workers.map((w) => w.close()));
      await Promise.allSettled(queues.map((q) => q.close()));
      await healthServer.close().catch(() => undefined);

      if (cacheRedis.status === 'ready' || cacheRedis.status === 'connect') {
        await cacheRedis.quit().catch(() => {
          cacheRedis.disconnect();
        });
      } else if (cacheRedis.status !== 'end') {
        cacheRedis.disconnect();
      }

      await db.end().catch(() => undefined);
      logger.info('Worker shutdown complete');
    })();

    return stopPromise;
  };

  return {
    env,
    healthServer,
    start,
    stop,
    getHealthReport,
  };
}

export interface BootstrapWorkerOptions {
  rawEnv?: Record<string, unknown>;
  dryRun?: boolean;
  registerSignalHandlers?: boolean;
  runtimeFactory?: (env: WorkerEnv) => WorkerRuntime;
}

export async function bootstrapWorker(
  options: BootstrapWorkerOptions = {},
): Promise<WorkerRuntime> {
  const env = validateWorkerEnv(options.rawEnv ?? process.env);
  const runtime = (options.runtimeFactory ?? createWorkerRuntime)(env);

  try {
    await runtime.start();
  } catch (error) {
    await runtime.stop().catch(() => undefined);
    throw error;
  }

  if (options.dryRun) {
    await runtime.stop();
    return runtime;
  }

  if (options.registerSignalHandlers !== false) {
    const shutdown = (signal: string) => {
      const logger = createWorkerLogger('Bootstrap');
      logger.info(`Received ${signal}, draining worker...`);
      void runtime.stop().finally(() => {
        process.exitCode = 0;
      });
    };

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
  }

  return runtime;
}
