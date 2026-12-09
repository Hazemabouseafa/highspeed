import {
  Inject,
  Injectable,
  Optional,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Server } from 'socket.io';
import { redactSensitiveData, redactSensitiveText } from '../../common/utils/redact';
import type { AppEnv } from '../../config/env';
import {
  ADMIN_FLEET_ROOM,
  REALTIME_SERVER_EVENTS,
  bookingRoom,
  customerRoom,
  driverRoom,
  tripRoom,
  userRoom,
  type AdminGpsFreshnessPayload,
  type AdminGpsPositionPayload,
  type BookingUpdatedPayload,
  type CustomerTripGpsFreshnessPayload,
  type CustomerTripGpsPositionPayload,
  type DriverGpsFreshnessPayload,
  type DriverGpsPositionPayload,
  type GpsOutageRealtimePayload,
  type NotificationCreatedPayload,
  type TripRequestUpdatedPayload,
  type TripStatusUpdatedPayload,
} from './realtime.types';

export interface GpsPositionRoomTargets {
  tripIds: string[];
  driverIds: string[];
}

@Injectable()
export class RealtimePublisherService implements OnModuleDestroy {
  private server: Server | null = null;

  constructor(
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  bindServer(server: Server): void {
    this.server = server;
  }

  unbindServer(): void {
    this.server = null;
  }

  onModuleDestroy(): void {
    this.server = null;
  }

  emitGpsPositionUpdated(
    targets: GpsPositionRoomTargets,
    payload: Omit<AdminGpsPositionPayload, 'type'>,
  ): void {
    const adminPayload: AdminGpsPositionPayload = {
      type: 'gps.position.updated',
      ...payload,
    };
    this.emitToRoom(ADMIN_FLEET_ROOM, REALTIME_SERVER_EVENTS.GPS_POSITION_UPDATED, adminPayload);

    // Teleportation-flagged readings are surfaced to Admin diagnostics only, never moving driver/customer markers.
    if (payload.isSpikeFlagged) {
      return;
    }

    if (targets.driverIds.length > 0) {
      const driverPayload: DriverGpsPositionPayload = {
        type: 'gps.position.updated',
        vehicleId: payload.vehicleId,
        latitude: payload.latitude,
        longitude: payload.longitude,
        speedKmh: payload.speedKmh,
        headingDeg: payload.headingDeg,
        locationFreshness: payload.locationFreshness,
        recordedAt: payload.recordedAt,
        receivedAt: payload.receivedAt,
      };
      this.emitToRooms(
        targets.driverIds.map(driverRoom),
        REALTIME_SERVER_EVENTS.GPS_POSITION_UPDATED,
        driverPayload,
      );
    }

    for (const tripId of targets.tripIds) {
      const customerTripPayload: CustomerTripGpsPositionPayload = {
        type: 'gps.position.updated',
        tripId,
        latitude: payload.latitude,
        longitude: payload.longitude,
        speedKmh: payload.speedKmh,
        headingDeg: payload.headingDeg,
        locationFreshness: payload.locationFreshness,
        recordedAt: payload.recordedAt,
      };
      this.emitToRoom(
        tripRoom(tripId),
        REALTIME_SERVER_EVENTS.GPS_POSITION_UPDATED,
        customerTripPayload,
      );
    }
  }

  emitGpsFreshnessChanged(
    targets: GpsPositionRoomTargets,
    payload: Omit<AdminGpsFreshnessPayload, 'type'>,
  ): void {
    const adminPayload: AdminGpsFreshnessPayload = {
      type: 'gps.freshness.changed',
      ...payload,
    };
    this.emitToRoom(ADMIN_FLEET_ROOM, REALTIME_SERVER_EVENTS.GPS_FRESHNESS_CHANGED, adminPayload);

    if (targets.driverIds.length > 0) {
      const driverPayload: DriverGpsFreshnessPayload = {
        type: 'gps.freshness.changed',
        vehicleId: payload.vehicleId,
        previousFreshness: payload.previousFreshness,
        nextFreshness: payload.nextFreshness,
        lastGpsRecordedAt: payload.lastGpsRecordedAt,
        evaluatedAt: payload.evaluatedAt,
      };
      this.emitToRooms(
        targets.driverIds.map(driverRoom),
        REALTIME_SERVER_EVENTS.GPS_FRESHNESS_CHANGED,
        driverPayload,
      );
    }

    for (const tripId of targets.tripIds) {
      const tripPayload: CustomerTripGpsFreshnessPayload = {
        type: 'gps.freshness.changed',
        tripId,
        previousFreshness: payload.previousFreshness,
        nextFreshness: payload.nextFreshness,
        lastGpsRecordedAt: payload.lastGpsRecordedAt,
        evaluatedAt: payload.evaluatedAt,
      };
      this.emitToRoom(
        tripRoom(tripId),
        REALTIME_SERVER_EVENTS.GPS_FRESHNESS_CHANGED,
        tripPayload,
      );
    }
  }

  emitGpsOutage(payload: GpsOutageRealtimePayload): void {
    const sanitized: GpsOutageRealtimePayload = {
      type: payload.type,
      providerKey: payload.providerKey,
      outageId: payload.outageId,
      errorCode: payload.errorCode,
      circuitState: payload.circuitState,
      consecutiveFailures: payload.consecutiveFailures,
      message: redactSensitiveText(payload.message, this.getConfiguredSecrets()).slice(0, 500),
      timestampUtc: payload.timestampUtc,
    };
    this.emitToRoom(ADMIN_FLEET_ROOM, payload.type, sanitized);
  }

  publishTripStatusUpdated(payload: TripStatusUpdatedPayload): void {
    const adminAndDriverPayload = {
      type: REALTIME_SERVER_EVENTS.TRIP_STATUS_UPDATED,
      tripId: payload.tripId,
      ...(payload.previousStatus !== undefined ? { previousStatus: payload.previousStatus } : {}),
      status: payload.status,
      ...(payload.actualDepartureAt !== undefined
        ? { actualDepartureAt: payload.actualDepartureAt }
        : {}),
      ...(payload.actualArrivalAt !== undefined
        ? { actualArrivalAt: payload.actualArrivalAt }
        : {}),
      ...(payload.cancellationReason !== undefined
        ? {
            cancellationReason:
              payload.cancellationReason !== null
                ? redactSensitiveText(payload.cancellationReason, this.getConfiguredSecrets())
                : null,
          }
        : {}),
      updatedAt: payload.updatedAt,
    };

    const targetRooms = [ADMIN_FLEET_ROOM, tripRoom(payload.tripId)];
    if (payload.driverId) {
      targetRooms.push(driverRoom(payload.driverId));
    }

    this.emitToRooms(targetRooms, REALTIME_SERVER_EVENTS.TRIP_STATUS_UPDATED, adminAndDriverPayload);
  }

  publishTripRequestUpdated(payload: TripRequestUpdatedPayload): void {
    const basePayload = {
      type: REALTIME_SERVER_EVENTS.TRIP_REQUEST_UPDATED,
      tripRequestId: payload.tripRequestId,
      customerId: payload.customerId,
      ...(payload.previousStatus !== undefined ? { previousStatus: payload.previousStatus } : {}),
      status: payload.status,
      ...(payload.tripId !== undefined ? { tripId: payload.tripId } : {}),
      ...(payload.expiredAt !== undefined ? { expiredAt: payload.expiredAt } : {}),
      ...(payload.updatedAt !== undefined ? { updatedAt: payload.updatedAt } : {}),
    };

    const customerPayload = {
      ...basePayload,
      driverAssigned: Boolean(payload.acceptedByDriverId),
    };
    this.emitToRoom(
      customerRoom(payload.customerId),
      REALTIME_SERVER_EVENTS.TRIP_REQUEST_UPDATED,
      customerPayload,
    );

    const adminAndDriverPayload = {
      ...basePayload,
      ...(payload.acceptedByDriverId !== undefined
        ? { acceptedByDriverId: payload.acceptedByDriverId }
        : {}),
    };
    const adminAndDriverRooms = [ADMIN_FLEET_ROOM];
    if (payload.acceptedByDriverId) {
      adminAndDriverRooms.push(driverRoom(payload.acceptedByDriverId));
    }
    if (payload.status === 'OPEN' && Array.isArray(payload.targetDriverIds)) {
      for (const targetDriverId of payload.targetDriverIds) {
        if (targetDriverId) {
          adminAndDriverRooms.push(driverRoom(targetDriverId));
        }
      }
    }
    this.emitToRooms(
      adminAndDriverRooms,
      REALTIME_SERVER_EVENTS.TRIP_REQUEST_UPDATED,
      adminAndDriverPayload,
    );
  }

  publishBookingUpdated(payload: BookingUpdatedPayload): void {
    const safePayload = {
      type: REALTIME_SERVER_EVENTS.BOOKING_UPDATED,
      bookingId: payload.bookingId,
      bookingCode: payload.bookingCode,
      customerId: payload.customerId,
      tripId: payload.tripId,
      ...(payload.previousStatus !== undefined ? { previousStatus: payload.previousStatus } : {}),
      status: payload.status,
      ...(payload.paymentStatus !== undefined ? { paymentStatus: payload.paymentStatus } : {}),
      ...(payload.releasedSeats !== undefined ? { releasedSeats: payload.releasedSeats } : {}),
      ...(payload.expiredAt !== undefined ? { expiredAt: payload.expiredAt } : {}),
      ...(payload.updatedAt !== undefined ? { updatedAt: payload.updatedAt } : {}),
    };

    const targetRooms = [
      ADMIN_FLEET_ROOM,
      customerRoom(payload.customerId),
      bookingRoom(payload.bookingId),
    ];
    if (payload.driverId) {
      targetRooms.push(driverRoom(payload.driverId));
    }
    this.emitToRooms(targetRooms, REALTIME_SERVER_EVENTS.BOOKING_UPDATED, safePayload);
  }

  publishNotificationCreated(payload: NotificationCreatedPayload): void {
    const secrets = this.getConfiguredSecrets();
    const safePayload = {
      type: payload.type,
      notificationId: payload.notificationId,
      userId: payload.userId,
      titleAr: redactSensitiveText(payload.titleAr, secrets),
      bodyAr: redactSensitiveText(payload.bodyAr, secrets),
      ...(payload.entityType !== undefined ? { entityType: payload.entityType } : {}),
      ...(payload.entityId !== undefined ? { entityId: payload.entityId } : {}),
      ...(payload.payload !== undefined
        ? { payload: redactSensitiveData(payload.payload) as Record<string, unknown> | null }
        : {}),
      createdAt: payload.createdAt,
    };

    this.emitToRooms(
      [userRoom(payload.userId), customerRoom(payload.userId)],
      REALTIME_SERVER_EVENTS.NOTIFICATION_CREATED,
      safePayload,
    );
  }

  private emitToRoom(room: string, event: string, payload: unknown): void {
    if (!this.server) return;
    this.server.to(room).emit(event, payload);
  }

  private emitToRooms(rooms: string[], event: string, payload: unknown): void {
    if (!this.server || rooms.length === 0) return;
    const uniqueRooms = Array.from(new Set(rooms));
    this.server.to(uniqueRooms).emit(event, payload);
  }

  private getConfiguredSecrets(): Array<string | undefined> {
    const read = (cfgKey: keyof AppEnv, envKey: string): string | undefined => {
      const v = this.configService?.get(cfgKey, { infer: true });
      if (typeof v === 'string' && v.trim().length > 0) return v.trim();
      const p = process.env[envKey];
      return typeof p === 'string' && p.trim().length > 0 ? p.trim() : undefined;
    };

    return [
      read('jwtAccessSecret', 'JWT_ACCESS_SECRET'),
      read('jwtRefreshSecret', 'JWT_REFRESH_SECRET'),
      read('itrackApiKey', 'ITRACK_API_KEY'),
      read('itrackUsername', 'ITRACK_USERNAME'),
      read('itrackPassword', 'ITRACK_PASSWORD'),
      read('itrackWebhookSecret', 'ITRACK_WEBHOOK_SECRET'),
      read('paymentWebhookSecret', 'PAYMENT_WEBHOOK_SECRET'),
    ];
  }
}
