import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { sanitizeErrorMessage } from '../../common/utils/redact';
import type { AppEnv } from '../../config/env';
import {
  GpsEventsService,
  type GpsFreshnessChangedEvent,
  type GpsOutageEvent,
  type GpsPositionUpdatedEvent,
} from '../gps/gps.events';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { workerRealtimeEventSchema } from './realtime.schemas';
import { ACTIVE_TRIP_TRACKING_STATUSES, REDIS_REALTIME_CHANNEL } from './realtime.types';
import {
  type GpsPositionRoomTargets,
  RealtimePublisherService,
} from './realtime-publisher.service';

export interface RedisSubscriberLike {
  status?: string;
  on: (event: 'message' | 'error', listener: (...args: unknown[]) => void) => unknown;
  off?: (event: 'message' | 'error', listener: (...args: unknown[]) => void) => unknown;
  removeListener?: (
    event: 'message' | 'error',
    listener: (...args: unknown[]) => void,
  ) => unknown;
  subscribe: (channel: string) => Promise<unknown>;
  unsubscribe?: (channel: string) => Promise<unknown>;
  quit?: () => Promise<unknown>;
  disconnect?: () => void;
}

@Injectable()
export class RealtimeBridgeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeBridgeService.name);
  private readonly unsubscribers: Array<() => void> = [];
  private subClient: RedisSubscriberLike | null = null;
  private ownsSubClient = false;
  private isShuttingDown = false;
  private onSubError: ((...args: unknown[]) => void) | null = null;
  private onSubMessage: ((...args: unknown[]) => void) | null = null;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(GpsEventsService) private readonly gpsEvents: GpsEventsService,
    @Inject(RealtimePublisherService) private readonly publisher: RealtimePublisherService,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  async onModuleInit(): Promise<void> {
    this.unsubscribers.push(
      this.gpsEvents.onPositionUpdated((event) => {
        void this.handleInProcessPositionUpdated(event);
      }),
      this.gpsEvents.onFreshnessChanged((event) => {
        void this.handleInProcessFreshnessChanged(event);
      }),
      this.gpsEvents.onOutageEvent((event) => {
        this.handleInProcessOutageEvent(event);
      }),
    );

    const skipConnect =
      this.configService?.get('skipDbConnectOnBoot', { infer: true }) ??
      process.env.SKIP_DB_CONNECT_ON_BOOT === 'true';
    const nodeEnv = this.configService?.get('nodeEnv', { infer: true }) ?? process.env.NODE_ENV;

    if (skipConnect || nodeEnv === 'test') {
      return;
    }

    await this.startRedisSubscriber();
  }

  async onModuleDestroy(): Promise<void> {
    this.isShuttingDown = true;
    for (const unsubscribe of this.unsubscribers.splice(0, this.unsubscribers.length)) {
      try {
        unsubscribe();
      } catch {
        // Ignore cleanup errors
      }
    }

    await this.stopRedisSubscriber();
  }

  async startRedisSubscriber(customClient?: RedisSubscriberLike): Promise<boolean> {
    if (this.subClient) {
      return true;
    }

    let initialConnected = false;
    let client: RedisSubscriberLike | null = null;
    let owns = false;

    try {
      if (customClient) {
        client = customClient;
        owns = false;
      } else {
        const baseClient = this.redisService.getClient() as Redis & {
          duplicate?: (options?: { retryStrategy?: (times: number) => number | null }) => Redis;
        };
        if (typeof baseClient.duplicate !== 'function') {
          return false;
        }
        client = baseClient.duplicate({
          retryStrategy: (times: number) => {
            if (this.isShuttingDown) return null;
            if (!initialConnected && times > 2) return null;
            return Math.min(200 * 2 ** Math.min(times - 1, 5), 10_000);
          },
        }) as unknown as RedisSubscriberLike & {
          connect?: () => Promise<void>;
        };
        owns = true;
      }

      const errorListener = (error: unknown): void => {
        const msg = error instanceof Error ? error.message : 'Redis subscriber error';
        this.logger.warn(`Realtime Redis Pub/Sub subscriber error: ${sanitizeErrorMessage(msg)}`);
      };

      const messageListener = (channel: unknown, rawMessage: unknown): void => {
        if (channel === REDIS_REALTIME_CHANNEL && typeof rawMessage === 'string') {
          void this.handleRedisMessage(rawMessage);
        }
      };

      this.onSubError = errorListener;
      this.onSubMessage = messageListener;
      client.on('error', errorListener);
      client.on('message', messageListener);

      const connectable = client as RedisSubscriberLike & { connect?: () => Promise<void> };
      if (
        typeof connectable.connect === 'function' &&
        client.status !== 'ready' &&
        client.status !== 'connect'
      ) {
        await connectable.connect();
      }
      initialConnected = true;

      await client.subscribe(REDIS_REALTIME_CHANNEL);
      this.subClient = client;
      this.ownsSubClient = owns;
      this.logger.log(`Subscribed to Redis channel ${REDIS_REALTIME_CHANNEL}.`);
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown Redis subscribe error';
      this.logger.warn(
        `Realtime Redis Pub/Sub disabled (falling back to local events): ${sanitizeErrorMessage(msg)}`,
      );
      if (client) {
        this.subClient = client;
        this.ownsSubClient = owns;
        await this.stopRedisSubscriber();
      }
      return false;
    }
  }

  async stopRedisSubscriber(): Promise<void> {
    const client = this.subClient;
    const owns = this.ownsSubClient;
    const errorListener = this.onSubError;
    const messageListener = this.onSubMessage;
    this.subClient = null;
    this.ownsSubClient = false;
    this.onSubError = null;
    this.onSubMessage = null;
    if (!client) return;

    try {
      this.detachSubscriberListener(client, 'message', messageListener);
      if (typeof client.unsubscribe === 'function') {
        await client.unsubscribe(REDIS_REALTIME_CHANNEL).catch(() => undefined);
      }
      if (owns) {
        if (client.status === 'ready' || client.status === 'connect') {
          if (typeof client.quit === 'function') {
            await client.quit().catch(() => {
              client.disconnect?.();
            });
            return;
          }
        }
        client.disconnect?.();
      }
    } catch {
      // Ignore teardown errors
    } finally {
      this.detachSubscriberListener(client, 'error', errorListener);
    }
  }

  private detachSubscriberListener(
    client: RedisSubscriberLike,
    event: 'message' | 'error',
    listener: ((...args: unknown[]) => void) | null,
  ): void {
    if (!listener) return;
    if (typeof client.off === 'function') {
      client.off(event, listener);
    } else if (typeof client.removeListener === 'function') {
      client.removeListener(event, listener);
    }
  }

  async handleRedisMessage(rawMessage: string): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawMessage);
    } catch {
      this.logger.warn('Ignored malformed JSON payload received from Redis realtime channel.');
      return;
    }

    const parsed = workerRealtimeEventSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.logger.warn('Ignored invalid schema payload received from Redis realtime channel.');
      return;
    }

    const event = parsed.data;
    switch (event.type) {
      case 'gps.position.updated': {
        const targets = event.isSpikeFlagged
          ? { tripIds: [], driverIds: [] }
          : await this.resolveVehicleTargets(event.vehicleId);
        this.publisher.emitGpsPositionUpdated(targets, {
          vehicleId: event.vehicleId,
          deviceId: event.deviceId ?? null,
          externalDeviceId: event.externalDeviceId ?? null,
          latitude: event.latitude,
          longitude: event.longitude,
          speedKmh: event.speedKmh,
          headingDeg: event.headingDeg,
          locationFreshness: event.locationFreshness,
          source: event.source,
          isSpikeFlagged: event.isSpikeFlagged,
          recordedAt: event.recordedAt,
          receivedAt: event.receivedAt,
        });
        break;
      }
      case 'gps.freshness.changed': {
        const targets = await this.resolveVehicleTargets(event.vehicleId);
        this.publisher.emitGpsFreshnessChanged(targets, {
          vehicleId: event.vehicleId,
          deviceId: event.deviceId,
          previousFreshness: event.previousFreshness,
          nextFreshness: event.nextFreshness,
          lastGpsRecordedAt: event.lastGpsRecordedAt,
          evaluatedAt: event.evaluatedAt,
        });
        break;
      }
      case 'gps.outage.opened':
      case 'gps.outage.updated':
      case 'gps.outage.resolved': {
        this.publisher.emitGpsOutage(event);
        break;
      }
      case 'booking.updated': {
        const driverId = await this.resolveTripDriverId(event.tripId);
        this.publisher.publishBookingUpdated({
          bookingId: event.bookingId,
          bookingCode: event.bookingCode,
          customerId: event.customerId,
          tripId: event.tripId,
          driverId,
          previousStatus: event.previousStatus,
          status: event.status,
          paymentStatus: event.paymentStatus,
          releasedSeats: event.releasedSeats,
          expiredAt: event.expiredAt,
          updatedAt: event.updatedAt,
        });
        break;
      }
      case 'trip_request.updated': {
        this.publisher.publishTripRequestUpdated({
          tripRequestId: event.tripRequestId,
          customerId: event.customerId,
          previousStatus: event.previousStatus,
          status: event.status,
          acceptedByDriverId: event.acceptedByDriverId,
          tripId: event.tripId,
          expiredAt: event.expiredAt,
          updatedAt: event.updatedAt,
        });
        break;
      }
    }
  }

  private async handleInProcessPositionUpdated(event: GpsPositionUpdatedEvent): Promise<void> {
    const targets = event.isSpikeFlagged
      ? { tripIds: [], driverIds: [] }
      : await this.resolveVehicleTargets(event.vehicleId);
    this.publisher.emitGpsPositionUpdated(targets, {
      vehicleId: event.vehicleId,
      deviceId: event.deviceId ?? null,
      externalDeviceId: event.externalDeviceId ?? null,
      latitude: event.latitude,
      longitude: event.longitude,
      speedKmh: event.speedKmh,
      headingDeg: event.headingDeg,
      locationFreshness: event.locationFreshness,
      source: event.source,
      isSpikeFlagged: event.isSpikeFlagged,
      recordedAt: event.recordedAt.toISOString(),
      receivedAt: event.receivedAt.toISOString(),
    });
  }

  private async handleInProcessFreshnessChanged(event: GpsFreshnessChangedEvent): Promise<void> {
    const targets = await this.resolveVehicleTargets(event.vehicleId);
    this.publisher.emitGpsFreshnessChanged(targets, {
      vehicleId: event.vehicleId,
      deviceId: event.deviceId,
      previousFreshness: event.previousFreshness,
      nextFreshness: event.nextFreshness,
      lastGpsRecordedAt: event.lastGpsRecordedAt ? event.lastGpsRecordedAt.toISOString() : null,
      evaluatedAt: event.evaluatedAt.toISOString(),
    });
  }

  private handleInProcessOutageEvent(event: GpsOutageEvent): void {
    this.publisher.emitGpsOutage({
      type: event.type,
      providerKey: event.providerKey,
      outageId: event.outageId,
      errorCode: event.errorCode,
      circuitState: event.circuitState,
      consecutiveFailures: event.consecutiveFailures,
      message: event.message,
      timestampUtc: event.timestampUtc.toISOString(),
    });
  }

  private async resolveVehicleTargets(vehicleId: string): Promise<GpsPositionRoomTargets> {
    const tripIds = new Set<string>();
    const driverIds = new Set<string>();

    try {
      if (typeof this.prisma.trip?.findMany === 'function') {
        const activeTrips = (await this.prisma.trip.findMany({
          where: {
            vehicleId,
            status: { in: ACTIVE_TRIP_TRACKING_STATUSES },
          },
          select: {
            id: true,
            driverId: true,
            driver: {
              select: {
                status: true,
                archivedAt: true,
              },
            },
          },
        })) as unknown as Array<{
          id: string;
          driverId: string | null;
          driver?: { status?: string; archivedAt?: Date | null } | null;
        }>;

        for (const trip of activeTrips) {
          tripIds.add(trip.id);
          if (
            trip.driverId &&
            trip.driver?.status !== 'SUSPENDED' &&
            trip.driver?.status !== 'ARCHIVED' &&
            trip.driver?.archivedAt == null
          ) {
            driverIds.add(trip.driverId);
          }
        }
      }

      if (typeof this.prisma.vehicleAssignment?.findMany === 'function') {
        const assignments = (await this.prisma.vehicleAssignment.findMany({
          where: {
            vehicleId,
            isCurrent: true,
          },
          select: {
            driverId: true,
            driver: {
              select: {
                status: true,
                archivedAt: true,
              },
            },
          },
        })) as unknown as Array<{
          driverId: string;
          driver?: { status?: string; archivedAt?: Date | null } | null;
        }>;

        for (const assignment of assignments) {
          if (
            assignment.driverId &&
            assignment.driver?.status !== 'SUSPENDED' &&
            assignment.driver?.status !== 'ARCHIVED' &&
            assignment.driver?.archivedAt == null
          ) {
            driverIds.add(assignment.driverId);
          }
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed resolving vehicle realtime targets';
      this.logger.warn(`Failed resolving vehicle realtime targets: ${sanitizeErrorMessage(msg)}`);
    }

    return {
      tripIds: Array.from(tripIds),
      driverIds: Array.from(driverIds),
    };
  }

  private async resolveTripDriverId(tripId: string): Promise<string | null> {
    try {
      if (typeof this.prisma.trip?.findUnique !== 'function') {
        return null;
      }
      const trip = (await this.prisma.trip.findUnique({
        where: { id: tripId },
        select: {
          driverId: true,
          driver: {
            select: {
              status: true,
              archivedAt: true,
            },
          },
        },
      })) as unknown as {
        driverId: string | null;
        driver?: { status?: string; archivedAt?: Date | null } | null;
      } | null;

      if (
        !trip?.driverId ||
        trip.driver?.status === 'SUSPENDED' ||
        trip.driver?.status === 'ARCHIVED' ||
        trip.driver?.archivedAt != null
      ) {
        return null;
      }
      return trip.driverId;
    } catch {
      return null;
    }
  }
}
