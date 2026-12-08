import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
} from '@nestjs/websockets';
import type { BookingStatus, DriverStatus, UserAccountStatus } from '@prisma/client';
import { UserRole } from '@smart-fleet/shared/enums';
import type { Server, Socket } from 'socket.io';
import { sanitizeErrorMessage } from '../../common/utils/redact';
import type { AppEnv } from '../../config/env';
import { AuditService } from '../audit/audit.service';
import { JwtTokenService } from '../auth/jwt.service';
import { PrismaService } from '../prisma/prisma.service';
import { PERMISSIONS } from '../rbac/rbac.constants';
import { RbacService } from '../rbac/rbac.service';
import {
  subscribeBookingPayloadSchema,
  subscribeTripPayloadSchema,
  syncSnapshotPayloadSchema,
} from './realtime.schemas';
import {
  ADMIN_FLEET_ROOM,
  REALTIME_CLIENT_EVENTS,
  REALTIME_SERVER_EVENTS,
  bookingRoom,
  customerRoom,
  driverRoom,
  tripRoom,
  userRoom,
  type RealtimeSnapshotDto,
  type SocketAck,
  type SocketAuthenticatedUser,
} from './realtime.types';
import { RealtimePublisherService } from './realtime-publisher.service';
import { RealtimeSnapshotService } from './realtime-snapshot.service';

const ACTIVE_CUSTOMER_BOOKING_STATUSES: BookingStatus[] = ['PENDING', 'CONFIRMED'];
const TRACE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

interface LoadedSocketUser {
  id: string;
  email: string | null;
  phone: string;
  fullName: string;
  primaryRole: UserRole;
  status: UserAccountStatus;
  preferredLocale: string;
  archivedAt: Date | null;
  driverProfile?: {
    id: string;
    status: DriverStatus;
    archivedAt: Date | null;
  } | null;
}

interface SocketHandshakeContext {
  ipAddress: string | null;
  userAgent: string | null;
  traceId: string;
}

function extractSocketAccessToken(client: Socket): string | null {
  const authObj = client.handshake?.auth as Record<string, unknown> | undefined;
  const rawAuthToken = authObj?.token;
  if (typeof rawAuthToken === 'string') {
    const trimmed = rawAuthToken.trim();
    if (trimmed.length > 0) {
      return trimmed.toLowerCase().startsWith('bearer ')
        ? trimmed.slice(7).trim() || null
        : trimmed;
    }
  }

  const rawHeader = client.handshake?.headers?.authorization;
  const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof header === 'string') {
    const trimmed = header.trim();
    if (trimmed.toLowerCase().startsWith('bearer ')) {
      const token = trimmed.slice(7).trim();
      return token.length > 0 ? token : null;
    }
  }

  return null;
}

function readHandshakeHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  key: string,
  maxLength: number,
): string | null {
  const raw = headers?.[key];
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (typeof first !== 'string') return null;
  const trimmed = first.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLength) : null;
}

function extractSocketContext(client: Socket): SocketHandshakeContext {
  const headers = client.handshake?.headers;
  const forwarded = readHandshakeHeader(headers, 'x-forwarded-for', 256);
  const firstForwarded = forwarded ? forwarded.split(',')[0]?.trim() : null;
  const ipAddress = firstForwarded || client.handshake?.address || null;
  const userAgent = readHandshakeHeader(headers, 'user-agent', 512);
  const headerTrace = readHandshakeHeader(headers, 'x-request-id', 128);
  const traceId =
    headerTrace && TRACE_ID_PATTERN.test(headerTrace) ? headerTrace : randomUUID();

  return {
    ipAddress: ipAddress ? ipAddress.slice(0, 64) : null,
    userAgent,
    traceId,
  };
}

@Injectable()
@WebSocketGateway({
  path: '/socket.io',
  transports: ['websocket', 'polling'],
})
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  private server?: Server;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtTokenService) private readonly jwtTokenService: JwtTokenService,
    @Inject(RbacService) private readonly rbacService: RbacService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RealtimeSnapshotService) private readonly snapshotService: RealtimeSnapshotService,
    @Inject(RealtimePublisherService) private readonly publisher: RealtimePublisherService,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  afterInit(server: Server): void {
    this.server = server;
    this.publisher.bindServer(server);
  }

  onModuleDestroy(): void {
    this.publisher.unbindServer();
  }

  async handleConnection(client: Socket): Promise<void> {
    const authPromise = this.authenticateAndJoinRooms(client);
    client.data.authPromise = authPromise;
    await authPromise;
  }

  handleDisconnect(client: Socket): void {
    if (client.data) {
      delete client.data.user;
      delete client.data.authPromise;
    }
  }

  @SubscribeMessage(REALTIME_CLIENT_EVENTS.SUBSCRIBE_TRIP)
  async handleSubscribeTrip(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<SocketAck<{ room: string; tripId: string }>> {
    const user = await this.requireAuthenticatedClient(client);
    if (!user) {
      return {
        ok: false,
        errorCode: 'AUTH_TOKEN_MISSING',
        message: 'مطلوب تسجيل الدخول للوصول إلى هذا المورد',
      };
    }

    const parsed = subscribeTripPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        message: 'معرف الرحلة غير صالح',
      };
    }

    const { tripId } = parsed.data;
    const trip = await this.prisma.trip.findUnique({
      where: { id: tripId },
      select: { id: true, driverId: true },
    });

    if (!trip) {
      if (user.primaryRole === UserRole.ADMIN) {
        return {
          ok: false,
          errorCode: 'TRIP_NOT_FOUND',
          message: 'الرحلة غير موجودة',
        };
      }
      await this.recordForbiddenAudit(client, user, 'RealtimeTripSubscription', tripId, {
        reason: 'TRIP_NOT_FOUND_OR_UNAUTHORIZED',
        room: tripRoom(tripId),
      });
      return {
        ok: false,
        errorCode: 'AUTH_FORBIDDEN',
        message: 'ليس لديك صلاحية لمتابعة هذه الرحلة',
      };
    }

    let allowed = false;
    if (user.primaryRole === UserRole.ADMIN) {
      allowed = true;
    } else if (user.primaryRole === UserRole.DRIVER) {
      allowed = Boolean(
        user.driverId &&
          user.driverStatus !== 'SUSPENDED' &&
          user.driverStatus !== 'ARCHIVED' &&
          trip.driverId === user.driverId,
      );
    } else if (user.primaryRole === UserRole.CUSTOMER) {
      const activeBooking = await this.prisma.booking.findFirst({
        where: {
          tripId,
          customerId: user.id,
          status: { in: ACTIVE_CUSTOMER_BOOKING_STATUSES },
        },
        select: { id: true },
      });
      allowed = Boolean(activeBooking);
    }

    if (!allowed) {
      await this.recordForbiddenAudit(client, user, 'RealtimeTripSubscription', tripId, {
        reason: 'TRIP_SUBSCRIPTION_FORBIDDEN',
        room: tripRoom(tripId),
        actorDriverId: user.driverId,
      });
      return {
        ok: false,
        errorCode: 'AUTH_FORBIDDEN',
        message: 'ليس لديك صلاحية لمتابعة هذه الرحلة',
      };
    }

    const room = tripRoom(tripId);
    await client.join(room);
    return {
      ok: true,
      data: { room, tripId },
    };
  }

  @SubscribeMessage(REALTIME_CLIENT_EVENTS.SUBSCRIBE_BOOKING)
  async handleSubscribeBooking(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<SocketAck<{ room: string; bookingId: string }>> {
    const user = await this.requireAuthenticatedClient(client);
    if (!user) {
      return {
        ok: false,
        errorCode: 'AUTH_TOKEN_MISSING',
        message: 'مطلوب تسجيل الدخول للوصول إلى هذا المورد',
      };
    }

    const parsed = subscribeBookingPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        message: 'معرف الحجز غير صالح',
      };
    }

    const { bookingId } = parsed.data;
    const booking = (await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        customerId: true,
        tripId: true,
        trip: {
          select: {
            id: true,
            driverId: true,
          },
        },
      },
    })) as unknown as {
      id: string;
      customerId: string;
      tripId: string;
      trip: { id: string; driverId: string | null } | null;
    } | null;

    if (!booking) {
      if (user.primaryRole === UserRole.ADMIN) {
        return {
          ok: false,
          errorCode: 'BOOKING_NOT_FOUND',
          message: 'الحجز غير موجود',
        };
      }
      await this.recordForbiddenAudit(client, user, 'RealtimeBookingSubscription', bookingId, {
        reason: 'BOOKING_NOT_FOUND_OR_UNAUTHORIZED',
        room: bookingRoom(bookingId),
      });
      return {
        ok: false,
        errorCode: 'AUTH_FORBIDDEN',
        message: 'ليس لديك صلاحية لمتابعة هذا الحجز',
      };
    }

    let allowed = false;
    if (user.primaryRole === UserRole.ADMIN) {
      allowed = true;
    } else if (user.primaryRole === UserRole.CUSTOMER) {
      allowed = booking.customerId === user.id;
    } else if (user.primaryRole === UserRole.DRIVER) {
      allowed = Boolean(
        user.driverId &&
          user.driverStatus !== 'SUSPENDED' &&
          user.driverStatus !== 'ARCHIVED' &&
          booking.trip?.driverId === user.driverId,
      );
    }

    if (!allowed) {
      await this.recordForbiddenAudit(client, user, 'RealtimeBookingSubscription', bookingId, {
        reason: 'BOOKING_SUBSCRIPTION_FORBIDDEN',
        room: bookingRoom(bookingId),
        actorDriverId: user.driverId,
      });
      return {
        ok: false,
        errorCode: 'AUTH_FORBIDDEN',
        message: 'ليس لديك صلاحية لمتابعة هذا الحجز',
      };
    }

    const room = bookingRoom(bookingId);
    await client.join(room);
    return {
      ok: true,
      data: { room, bookingId },
    };
  }

  @SubscribeMessage(REALTIME_CLIENT_EVENTS.UNSUBSCRIBE_TRIP)
  async handleUnsubscribeTrip(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<SocketAck<{ room: string; tripId: string }>> {
    const user = await this.requireAuthenticatedClient(client);
    if (!user) {
      return {
        ok: false,
        errorCode: 'AUTH_TOKEN_MISSING',
        message: 'مطلوب تسجيل الدخول للوصول إلى هذا المورد',
      };
    }

    const parsed = subscribeTripPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        message: 'معرف الرحلة غير صالح',
      };
    }

    const { tripId } = parsed.data;
    const room = tripRoom(tripId);
    await client.leave(room);
    return {
      ok: true,
      data: { room, tripId },
    };
  }

  @SubscribeMessage(REALTIME_CLIENT_EVENTS.UNSUBSCRIBE_BOOKING)
  async handleUnsubscribeBooking(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<SocketAck<{ room: string; bookingId: string }>> {
    const user = await this.requireAuthenticatedClient(client);
    if (!user) {
      return {
        ok: false,
        errorCode: 'AUTH_TOKEN_MISSING',
        message: 'مطلوب تسجيل الدخول للوصول إلى هذا المورد',
      };
    }

    const parsed = subscribeBookingPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        message: 'معرف الحجز غير صالح',
      };
    }

    const { bookingId } = parsed.data;
    const room = bookingRoom(bookingId);
    await client.leave(room);
    return {
      ok: true,
      data: { room, bookingId },
    };
  }

  @SubscribeMessage(REALTIME_CLIENT_EVENTS.SYNC_SNAPSHOT)
  async handleSyncSnapshot(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<SocketAck<RealtimeSnapshotDto>> {
    const user = await this.requireAuthenticatedClient(client);
    if (!user) {
      return {
        ok: false,
        errorCode: 'AUTH_TOKEN_MISSING',
        message: 'مطلوب تسجيل الدخول للوصول إلى هذا المورد',
      };
    }

    const parsed = syncSnapshotPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        message: 'بيانات طلب المزامنة غير صالحة',
      };
    }

    const snapshot = await this.snapshotService.getSnapshotForUser(user);
    client.emit(REALTIME_SERVER_EVENTS.SNAPSHOT, snapshot);
    return {
      ok: true,
      data: snapshot,
    };
  }

  private async authenticateAndJoinRooms(
    client: Socket,
  ): Promise<SocketAuthenticatedUser | null> {
    const token = extractSocketAccessToken(client);
    if (!token) {
      return this.rejectAndDisconnect(
        client,
        'AUTH_TOKEN_MISSING',
        'مطلوب تسجيل الدخول للاتصال المباشر',
      );
    }

    let payload;
    try {
      payload = this.jwtTokenService.verifyAccessToken(token);
    } catch {
      return this.rejectAndDisconnect(
        client,
        'AUTH_TOKEN_INVALID',
        'رمز الدخول غير صالح أو منتهي الصلاحية',
      );
    }

    let user: LoadedSocketUser | null = null;
    let roleKeys: string[] = [];
    let permissions: string[] = [];
    try {
      user = (await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          email: true,
          phone: true,
          fullName: true,
          primaryRole: true,
          status: true,
          preferredLocale: true,
          archivedAt: true,
          driverProfile: {
            select: {
              id: true,
              status: true,
              archivedAt: true,
            },
          },
        },
      })) as LoadedSocketUser | null;

      if (!user || user.status !== 'ACTIVE' || user.archivedAt !== null) {
        return this.rejectAndDisconnect(
          client,
          'AUTH_ACCOUNT_INACTIVE',
          'الحساب موقوف أو غير نشط',
        );
      }

      if (
        user.primaryRole === UserRole.DRIVER &&
        user.driverProfile &&
        (user.driverProfile.status === 'SUSPENDED' ||
          user.driverProfile.status === 'ARCHIVED' ||
          user.driverProfile.archivedAt !== null)
      ) {
        return this.rejectAndDisconnect(
          client,
          'DRIVER_ACCOUNT_NOT_ACTIVE',
          'حساب السائق موقوف أو مؤرشف',
        );
      }

      const authz = await this.rbacService.getUserAuthorization(user.id, user.primaryRole);
      roleKeys = authz.roleKeys;
      permissions = authz.permissions;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Socket auth failure';
      this.logger.warn(`Socket authentication failed closed: ${sanitizeErrorMessage(msg)}`);
      return this.rejectAndDisconnect(
        client,
        'AUTH_TOKEN_INVALID',
        'تعذر التحقق من صلاحيات الاتصال المباشر',
      );
    }

    if (!client.connected) {
      return null;
    }

    const activeDriverProfile =
      user.primaryRole === UserRole.DRIVER &&
      user.driverProfile &&
      user.driverProfile.status !== 'SUSPENDED' &&
      user.driverProfile.status !== 'ARCHIVED' &&
      user.driverProfile.archivedAt === null
        ? user.driverProfile
        : null;

    const authenticatedUser: SocketAuthenticatedUser = {
      id: user.id,
      email: user.email,
      phone: user.phone,
      fullName: user.fullName,
      primaryRole: user.primaryRole,
      status: user.status,
      preferredLocale: user.preferredLocale,
      driverId: activeDriverProfile?.id ?? null,
      driverStatus: activeDriverProfile?.status ?? null,
      roleKeys,
      permissions,
    };

    const roomsToJoin: string[] = [userRoom(authenticatedUser.id)];
    if (
      authenticatedUser.primaryRole === UserRole.ADMIN &&
      (permissions.includes(PERMISSIONS.GPS_READ) ||
        permissions.includes(PERMISSIONS.BOOKINGS_MANAGE))
    ) {
      roomsToJoin.push(ADMIN_FLEET_ROOM);
    }
    if (authenticatedUser.primaryRole === UserRole.DRIVER && authenticatedUser.driverId) {
      roomsToJoin.push(driverRoom(authenticatedUser.driverId));
    }
    if (authenticatedUser.primaryRole === UserRole.CUSTOMER) {
      roomsToJoin.push(customerRoom(authenticatedUser.id));
    }

    await client.join(roomsToJoin);
    if (!client.connected) {
      return null;
    }

    client.data.user = authenticatedUser;
    client.emit(REALTIME_SERVER_EVENTS.CONNECTED, {
      userId: authenticatedUser.id,
      role: authenticatedUser.primaryRole,
      rooms: roomsToJoin,
      serverTimeUtc: new Date().toISOString(),
    });

    return authenticatedUser;
  }

  private rejectAndDisconnect(client: Socket, errorCode: string, message: string): null {
    try {
      client.emit(REALTIME_SERVER_EVENTS.ERROR, { errorCode, message });
      client.disconnect(true);
    } catch {
      // Ignore disconnect errors on already-closed sockets
    }
    return null;
  }

  private async requireAuthenticatedClient(
    client: Socket,
  ): Promise<SocketAuthenticatedUser | null> {
    const pending = client.data?.authPromise as
      | Promise<SocketAuthenticatedUser | null>
      | undefined;
    if (pending) {
      const resolved = await pending;
      if (resolved) {
        return resolved;
      }
      client.disconnect(true);
      return null;
    }

    if (client.data?.user) {
      return client.data.user as SocketAuthenticatedUser;
    }

    client.disconnect(true);
    return null;
  }

  private async recordForbiddenAudit(
    client: Socket,
    user: SocketAuthenticatedUser,
    entityType: string,
    entityId: string,
    afterState: Record<string, unknown>,
  ): Promise<void> {
    const ctx = extractSocketContext(client);
    await this.auditService
      .record({
        actorUserId: user.id,
        actorRole: user.primaryRole,
        action: 'AUTH_FORBIDDEN',
        entityType,
        entityId,
        afterState,
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
        traceId: ctx.traceId,
      })
      .catch(() => undefined);
  }
}
