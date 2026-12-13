'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  deriveTelemetryMode,
  GPS_SOURCES,
  LocationFreshness,
  TelemetryMode,
  type GpsSource,
} from '@smart-fleet/shared';
import { io, type Socket } from 'socket.io-client';
import type { ConnectionBannerState } from '@/components/primitives';
import { apiClient, getAccessToken, refreshAccessSession } from './api-client';

export interface RealtimeGpsPositionEvent {
  type: 'gps.position.updated';
  vehicleId?: string;
  tripId?: string;
  deviceId: string | null;
  externalDeviceId: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  source?: GpsSource | string;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode?: TelemetryMode | null;
  recordedAt: string;
  receivedAt?: string;
}

export interface RealtimeGpsFreshnessEvent {
  type: 'gps.freshness.changed';
  vehicleId?: string;
  tripId?: string;
  deviceId: string | null;
  previousFreshness: LocationFreshness;
  nextFreshness: LocationFreshness;
  lastGpsRecordedAt: string | null;
  evaluatedAt: string;
}

export interface SocketAckResponse<T = unknown> {
  ok: boolean;
  data?: T;
  errorCode?: string;
  message?: string;
}

export interface RealtimeEventHandlers {
  onSnapshot?: (snapshot: unknown) => void;
  onGpsPositionUpdated?: (payload: unknown) => void;
  onGpsFreshnessChanged?: (payload: unknown) => void;
  onGpsOutageEvent?: (eventName: string, payload: unknown) => void;
  onTripStatusUpdated?: (payload: unknown) => void;
  onTripRequestUpdated?: (payload: unknown) => void;
  onBookingUpdated?: (payload: unknown) => void;
  onNotificationCreated?: (payload: unknown) => void;
  onRealtimeError?: (payload: { errorCode?: string; message?: string }) => void;
}

export interface UseRealtimeConnectionOptions {
  enabled?: boolean;
  token?: string | null;
  tripIds?: readonly string[];
  bookingIds?: readonly string[];
  handlers?: RealtimeEventHandlers;
}

export interface UseRealtimeConnectionResult {
  connectionState: ConnectionBannerState;
  isConnected: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  syncSnapshot: () => Promise<unknown>;
  reconnect: () => void;
}

export function resolveSocketBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SOCKET_URL?.trim();
  if (configured === 'same-origin') {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin.replace(/\/+$/, '');
    }
    return 'http://localhost:4000';
  }
  const base = configured && configured.length > 0 ? configured : 'http://localhost:4000';
  return base.replace(/\/+$/, '');
}

const VALID_GPS_SOURCES = new Set<string>(GPS_SOURCES);

/**
 * Validates an incoming GPS source value against canonical `GpsSource` values.
 */
export function resolveValidGpsSource(source: unknown): GpsSource | null {
  if (typeof source === 'string' && VALID_GPS_SOURCES.has(source)) {
    return source as GpsSource;
  }
  return null;
}

export interface RealtimeVehicleTelemetryState {
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode?: TelemetryMode;
}

export interface RealtimeGpsPositionUpdateInput {
  latitude: number | null;
  longitude: number | null;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  source?: GpsSource | string | null;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode?: TelemetryMode | null;
  recordedAt: string;
  receivedAt?: string | null;
}

export interface RealtimeGpsFreshnessUpdateInput {
  nextFreshness: LocationFreshness;
  lastGpsRecordedAt: string | null;
}

function resolveRealtimePositionTelemetry(
  current: RealtimeVehicleTelemetryState,
  payload: RealtimeGpsPositionUpdateInput,
): {
  positionSource: GpsSource | null;
  manualZoneNameAr: string | null;
  telemetryMode: TelemetryMode;
} {
  const positionSource =
    resolveValidGpsSource(payload.positionSource) ??
    resolveValidGpsSource(payload.source) ??
    current.positionSource ??
    null;
  const manualZoneNameAr =
    payload.manualZoneNameAr !== undefined
      ? payload.manualZoneNameAr
      : (current.manualZoneNameAr ?? null);
  const hasCoordinates = payload.latitude !== null && payload.longitude !== null;
  const telemetryMode =
    payload.telemetryMode ??
    deriveTelemetryMode(payload.locationFreshness, positionSource, hasCoordinates);

  return {
    positionSource,
    manualZoneNameAr,
    telemetryMode,
  };
}

function resolveRealtimeFreshnessTelemetry(
  currentPositionSource: GpsSource | null | undefined,
  nextFreshness: LocationFreshness,
  hasCoordinates: boolean,
): {
  isReset: boolean;
  locationFreshness: LocationFreshness;
  telemetryMode: TelemetryMode;
} {
  if (nextFreshness === LocationFreshness.UNKNOWN) {
    return {
      isReset: true,
      locationFreshness: LocationFreshness.UNKNOWN,
      telemetryMode: TelemetryMode.UNPINNED,
    };
  }
  return {
    isReset: false,
    locationFreshness: nextFreshness,
    telemetryMode: deriveTelemetryMode(nextFreshness, currentPositionSource, hasCoordinates),
  };
}

/**
 * Applies a Socket.IO `gps.position.updated` payload to a vehicle DTO (`lastLatitude`/`lastLongitude`),
 * deriving `positionSource` and `telemetryMode` whenever omitted by the event payload.
 */
export function applyRealtimePositionToVehicle<
  T extends RealtimeVehicleTelemetryState & {
    lastLatitude: number | null;
    lastLongitude: number | null;
    lastSpeedKmh: number | null;
    lastHeadingDeg: number | null;
    locationFreshness: LocationFreshness;
    lastGpsRecordedAt: string | null;
    lastGpsReceivedAt: string | null;
  },
>(vehicle: T, payload: RealtimeGpsPositionUpdateInput): T {
  const telemetry = resolveRealtimePositionTelemetry(vehicle, payload);
  return {
    ...vehicle,
    lastLatitude: payload.latitude,
    lastLongitude: payload.longitude,
    lastSpeedKmh: payload.speedKmh,
    lastHeadingDeg: payload.headingDeg,
    locationFreshness: payload.locationFreshness,
    positionSource: telemetry.positionSource,
    manualZoneNameAr: telemetry.manualZoneNameAr,
    telemetryMode: telemetry.telemetryMode,
    lastGpsRecordedAt: payload.recordedAt,
    lastGpsReceivedAt: payload.receivedAt ?? vehicle.lastGpsReceivedAt,
  };
}

/**
 * Applies a Socket.IO `gps.freshness.changed` payload to a vehicle DTO, resetting coordinates,
 * source, zone, and `telemetryMode` back to `UNPINNED` when `nextFreshness` is `UNKNOWN`.
 */
export function applyRealtimeFreshnessToVehicle<
  T extends RealtimeVehicleTelemetryState & {
    lastLatitude: number | null;
    lastLongitude: number | null;
    lastSpeedKmh: number | null;
    lastHeadingDeg: number | null;
    locationFreshness: LocationFreshness;
    lastGpsRecordedAt: string | null;
  },
>(vehicle: T, payload: RealtimeGpsFreshnessUpdateInput): T {
  const hasCoordinates = vehicle.lastLatitude !== null && vehicle.lastLongitude !== null;
  const freshnessState = resolveRealtimeFreshnessTelemetry(
    vehicle.positionSource,
    payload.nextFreshness,
    hasCoordinates,
  );
  if (freshnessState.isReset) {
    return {
      ...vehicle,
      locationFreshness: freshnessState.locationFreshness,
      telemetryMode: freshnessState.telemetryMode,
      positionSource: null,
      manualZoneNameAr: null,
      lastLatitude: null,
      lastLongitude: null,
      lastSpeedKmh: null,
      lastHeadingDeg: null,
      lastGpsRecordedAt: null,
    };
  }
  return {
    ...vehicle,
    locationFreshness: freshnessState.locationFreshness,
    telemetryMode: freshnessState.telemetryMode,
    lastGpsRecordedAt: payload.lastGpsRecordedAt ?? vehicle.lastGpsRecordedAt,
  };
}

/**
 * Applies a Socket.IO `gps.position.updated` payload to an Admin live-position item (`latitude`/`longitude`),
 * deriving `positionSource` and `telemetryMode` whenever omitted by the event payload.
 */
export function applyRealtimePositionToLiveItem<
  T extends RealtimeVehicleTelemetryState & {
    latitude: number | null;
    longitude: number | null;
    speedKmh: number | null;
    headingDeg: number | null;
    locationFreshness: LocationFreshness;
    lastGpsRecordedAt: string | null;
    lastGpsReceivedAt: string | null;
    ageSeconds: number | null;
  },
>(item: T, payload: RealtimeGpsPositionUpdateInput): T {
  const telemetry = resolveRealtimePositionTelemetry(item, payload);
  return {
    ...item,
    latitude: payload.latitude,
    longitude: payload.longitude,
    speedKmh: payload.speedKmh,
    headingDeg: payload.headingDeg,
    locationFreshness: payload.locationFreshness,
    positionSource: telemetry.positionSource,
    manualZoneNameAr: telemetry.manualZoneNameAr,
    telemetryMode: telemetry.telemetryMode,
    lastGpsRecordedAt: payload.recordedAt,
    lastGpsReceivedAt: payload.receivedAt ?? item.lastGpsReceivedAt,
    ageSeconds: 0,
  };
}

/**
 * Applies a Socket.IO `gps.freshness.changed` payload to an Admin live-position item, resetting
 * coordinates, source, zone, and `telemetryMode` back to `UNPINNED` when `nextFreshness` is `UNKNOWN`.
 */
export function applyRealtimeFreshnessToLiveItem<
  T extends RealtimeVehicleTelemetryState & {
    latitude: number | null;
    longitude: number | null;
    speedKmh: number | null;
    headingDeg: number | null;
    locationFreshness: LocationFreshness;
    lastGpsRecordedAt: string | null;
    ageSeconds: number | null;
  },
>(item: T, payload: RealtimeGpsFreshnessUpdateInput): T {
  const hasCoordinates = item.latitude !== null && item.longitude !== null;
  const freshnessState = resolveRealtimeFreshnessTelemetry(
    item.positionSource,
    payload.nextFreshness,
    hasCoordinates,
  );
  if (freshnessState.isReset) {
    return {
      ...item,
      locationFreshness: freshnessState.locationFreshness,
      telemetryMode: freshnessState.telemetryMode,
      positionSource: null,
      manualZoneNameAr: null,
      latitude: null,
      longitude: null,
      speedKmh: null,
      headingDeg: null,
      lastGpsRecordedAt: null,
      ageSeconds: null,
    };
  }
  return {
    ...item,
    locationFreshness: freshnessState.locationFreshness,
    telemetryMode: freshnessState.telemetryMode,
    lastGpsRecordedAt: payload.lastGpsRecordedAt,
  };
}

function emitWithAck<T = unknown>(
  socket: Socket,
  event: string,
  payload: Record<string, unknown>,
): Promise<SocketAckResponse<T>> {
  return new Promise((resolve) => {
    try {
      socket.emit(event, payload, (ack: SocketAckResponse<T> | undefined) => {
        resolve(ack ?? { ok: false, errorCode: 'EMPTY_ACK', message: 'لم يصل تأكيد من الخادم' });
      });
    } catch {
      resolve({ ok: false, errorCode: 'SOCKET_EMIT_ERROR', message: 'تعذر إرسال الطلب المباشر' });
    }
  });
}

/**
 * Authenticated Socket.IO lifecycle hook with room resubscription, reconnect snapshot sync,
 * and ConnectionBannerState alignment.
 */
export function useRealtimeConnection(
  options: UseRealtimeConnectionOptions = {},
): UseRealtimeConnectionResult {
  const { enabled = true, token, tripIds = [], bookingIds = [], handlers } = options;
  const resolvedToken = token ?? getAccessToken();

  const [connectionState, setConnectionState] = useState<ConnectionBannerState>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'reconnecting',
  );
  const [isConnected, setIsConnected] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const handlersRef = useRef<RealtimeEventHandlers | undefined>(handlers);
  const tripIdsRef = useRef<readonly string[]>(tripIds);
  const bookingIdsRef = useRef<readonly string[]>(bookingIds);
  const activeTripRoomsRef = useRef<Set<string>>(new Set());
  const activeBookingRoomsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  useEffect(() => {
    tripIdsRef.current = tripIds;
  }, [tripIds]);

  useEffect(() => {
    bookingIdsRef.current = bookingIds;
  }, [bookingIds]);

  const tripIdsKey = tripIds.join(',');
  const bookingIdsKey = bookingIds.join(',');

  const syncSnapshot = useCallback(async (): Promise<unknown> => {
    const socket = socketRef.current;
    if (socket && socket.connected) {
      const ack = await emitWithAck(socket, 'sync:snapshot', {});
      if (ack.ok && ack.data !== undefined) {
        setLastSyncAt(new Date().toISOString());
        handlersRef.current?.onSnapshot?.(ack.data);
        return ack.data;
      }
    }

    if (!getAccessToken() && !resolvedToken) {
      return null;
    }

    try {
      const snapshot = await apiClient.get('/realtime/snapshot');
      setLastSyncAt(new Date().toISOString());
      handlersRef.current?.onSnapshot?.(snapshot);
      return snapshot;
    } catch {
      return null;
    }
  }, [resolvedToken]);

  const subscribeActiveRooms = useCallback(async (socket: Socket) => {
    for (const tripId of tripIdsRef.current) {
      if (!tripId || activeTripRoomsRef.current.has(tripId)) continue;
      activeTripRoomsRef.current.add(tripId);
      const ack = await emitWithAck(socket, 'subscribe:trip', { tripId });
      if (!ack.ok) {
        activeTripRoomsRef.current.delete(tripId);
      }
    }
    for (const bookingId of bookingIdsRef.current) {
      if (!bookingId || activeBookingRoomsRef.current.has(bookingId)) continue;
      activeBookingRoomsRef.current.add(bookingId);
      const ack = await emitWithAck(socket, 'subscribe:booking', { bookingId });
      if (!ack.ok) {
        activeBookingRoomsRef.current.delete(bookingId);
      }
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      if (socketRef.current && !socketRef.current.connected) {
        setConnectionState('reconnecting');
        socketRef.current.connect();
      }
    };
    const handleOffline = () => {
      setIsConnected(false);
      setConnectionState('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!enabled || !resolvedToken) {
      return;
    }

    const socket = io(resolveSocketBaseUrl(), {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
      randomizationFactor: 0.3,
      auth: (cb) => {
        cb({ token: getAccessToken() ?? resolvedToken });
      },
    });
    socketRef.current = socket;

    const handleConnect = () => {
      activeTripRoomsRef.current.clear();
      activeBookingRoomsRef.current.clear();
      setIsConnected(true);
      setConnectionState('online');
      setLastError(null);
      void subscribeActiveRooms(socket);
      void syncSnapshot();
    };

    const handleDisconnect = () => {
      activeTripRoomsRef.current.clear();
      activeBookingRoomsRef.current.clear();
      setIsConnected(false);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setConnectionState('offline');
      } else {
        setConnectionState('reconnecting');
      }
    };

    const handleConnectError = () => {
      setIsConnected(false);
      setConnectionState(
        typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'reconnecting',
      );
    };

    const handleReconnectAttempt = () => {
      setIsConnected(false);
      setConnectionState('reconnecting');
    };

    const handleReconnectFailed = () => {
      setIsConnected(false);
      setConnectionState('offline');
    };

    const handleRealtimeError = (payload: { errorCode?: string; message?: string }) => {
      setLastError(payload?.message ?? 'تعذر الاتصال اللحظي');
      handlersRef.current?.onRealtimeError?.(payload);
      if (
        payload?.errorCode === 'AUTH_TOKEN_INVALID' ||
        payload?.errorCode === 'AUTH_TOKEN_MISSING'
      ) {
        void refreshAccessSession().then((refreshed) => {
          if (refreshed?.accessToken && socketRef.current) {
            socketRef.current.connect();
          } else {
            setConnectionState('offline');
          }
        });
      }
    };

    const handleSnapshot = (payload: unknown) => {
      setLastSyncAt(new Date().toISOString());
      handlersRef.current?.onSnapshot?.(payload);
    };

    const handleGpsPosition = (payload: unknown) => {
      handlersRef.current?.onGpsPositionUpdated?.(payload);
    };
    const handleGpsFreshness = (payload: unknown) => {
      handlersRef.current?.onGpsFreshnessChanged?.(payload);
    };
    const handleOutageOpened = (payload: unknown) => {
      handlersRef.current?.onGpsOutageEvent?.('gps.outage.opened', payload);
    };
    const handleOutageUpdated = (payload: unknown) => {
      handlersRef.current?.onGpsOutageEvent?.('gps.outage.updated', payload);
    };
    const handleOutageResolved = (payload: unknown) => {
      handlersRef.current?.onGpsOutageEvent?.('gps.outage.resolved', payload);
    };
    const handleTripStatus = (payload: unknown) => {
      handlersRef.current?.onTripStatusUpdated?.(payload);
    };
    const handleTripRequest = (payload: unknown) => {
      handlersRef.current?.onTripRequestUpdated?.(payload);
    };
    const handleBookingUpdated = (payload: unknown) => {
      handlersRef.current?.onBookingUpdated?.(payload);
    };
    const handleNotification = (payload: unknown) => {
      handlersRef.current?.onNotificationCreated?.(payload);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('realtime:error', handleRealtimeError);
    socket.on('realtime:snapshot', handleSnapshot);
    socket.on('gps.position.updated', handleGpsPosition);
    socket.on('gps.freshness.changed', handleGpsFreshness);
    socket.on('gps.outage.opened', handleOutageOpened);
    socket.on('gps.outage.updated', handleOutageUpdated);
    socket.on('gps.outage.resolved', handleOutageResolved);
    socket.on('trip.status.updated', handleTripStatus);
    socket.on('trip_request.updated', handleTripRequest);
    socket.on('booking.updated', handleBookingUpdated);
    socket.on('notification.created', handleNotification);
    socket.io.on('reconnect_attempt', handleReconnectAttempt);
    socket.io.on('reconnect_failed', handleReconnectFailed);

    const activeTrips = activeTripRoomsRef.current;
    const activeBookings = activeBookingRoomsRef.current;

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('realtime:error', handleRealtimeError);
      socket.off('realtime:snapshot', handleSnapshot);
      socket.off('gps.position.updated', handleGpsPosition);
      socket.off('gps.freshness.changed', handleGpsFreshness);
      socket.off('gps.outage.opened', handleOutageOpened);
      socket.off('gps.outage.updated', handleOutageUpdated);
      socket.off('gps.outage.resolved', handleOutageResolved);
      socket.off('trip.status.updated', handleTripStatus);
      socket.off('trip_request.updated', handleTripRequest);
      socket.off('booking.updated', handleBookingUpdated);
      socket.off('notification.created', handleNotification);
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.io.off('reconnect_failed', handleReconnectFailed);
      socket.disconnect();
      socketRef.current = null;
      activeTrips.clear();
      activeBookings.clear();
    };
  }, [enabled, resolvedToken, subscribeActiveRooms, syncSnapshot]);

  // Dynamically reconcile trip/booking subscriptions when props change while connected
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !socket.connected) return;

    const desiredTrips = new Set(tripIdsRef.current.filter(Boolean));
    for (const prevTripId of Array.from(activeTripRoomsRef.current)) {
      if (!desiredTrips.has(prevTripId)) {
        activeTripRoomsRef.current.delete(prevTripId);
        void emitWithAck(socket, 'unsubscribe:trip', { tripId: prevTripId });
      }
    }
    for (const nextTripId of desiredTrips) {
      if (!activeTripRoomsRef.current.has(nextTripId)) {
        activeTripRoomsRef.current.add(nextTripId);
        void emitWithAck(socket, 'subscribe:trip', { tripId: nextTripId });
      }
    }

    const desiredBookings = new Set(bookingIdsRef.current.filter(Boolean));
    for (const prevBookingId of Array.from(activeBookingRoomsRef.current)) {
      if (!desiredBookings.has(prevBookingId)) {
        activeBookingRoomsRef.current.delete(prevBookingId);
        void emitWithAck(socket, 'unsubscribe:booking', { bookingId: prevBookingId });
      }
    }
    for (const nextBookingId of desiredBookings) {
      if (!activeBookingRoomsRef.current.has(nextBookingId)) {
        activeBookingRoomsRef.current.add(nextBookingId);
        void emitWithAck(socket, 'subscribe:booking', { bookingId: nextBookingId });
      }
    }
  }, [bookingIdsKey, tripIdsKey]);

  const reconnect = useCallback(() => {
    const socket = socketRef.current;
    if (!socket) return;
    setConnectionState('reconnecting');
    socket.connect();
  }, []);

  const isActive = enabled && Boolean(resolvedToken);

  return {
    connectionState: isActive ? connectionState : 'offline',
    isConnected: isActive ? isConnected : false,
    lastSyncAt,
    lastError,
    syncSnapshot,
    reconnect,
  };
}
