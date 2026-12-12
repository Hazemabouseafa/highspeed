import { Injectable, Logger } from '@nestjs/common';
import type { GpsSource, LocationFreshness } from '@smart-fleet/shared/enums';
import { Subject } from 'rxjs';
import { sanitizeErrorMessage } from '../../common/utils/redact';

export interface GpsPositionUpdatedEvent {
  type: 'gps.position.updated';
  vehicleId: string;
  deviceId: string | null;
  externalDeviceId: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  source: GpsSource;
  isSpikeFlagged: boolean;
  recordedAt: Date;
  receivedAt: Date;
}

export interface GpsFreshnessChangedEvent {
  type: 'gps.freshness.changed';
  vehicleId: string;
  deviceId: string | null;
  previousFreshness: LocationFreshness;
  nextFreshness: LocationFreshness;
  lastGpsRecordedAt: Date | null;
  evaluatedAt: Date;
}

export interface GpsOutageEvent {
  type: 'gps.outage.opened' | 'gps.outage.updated' | 'gps.outage.resolved';
  providerKey: string;
  outageId: string;
  errorCode: string;
  circuitState: string;
  consecutiveFailures: number;
  message: string;
  timestampUtc: Date;
}

export type GpsDomainEvent =
  | GpsPositionUpdatedEvent
  | GpsFreshnessChangedEvent
  | GpsOutageEvent;

export type GpsPositionListener = (event: GpsPositionUpdatedEvent) => void | Promise<void>;
export type GpsFreshnessListener = (event: GpsFreshnessChangedEvent) => void | Promise<void>;
export type GpsOutageListener = (event: GpsOutageEvent) => void | Promise<void>;
export type GpsAnyEventListener = (event: GpsDomainEvent) => void | Promise<void>;

@Injectable()
export class GpsEventsService {
  private readonly logger = new Logger(GpsEventsService.name);
  private readonly subject = new Subject<GpsDomainEvent>();
  private readonly positionListeners = new Set<GpsPositionListener>();
  private readonly freshnessListeners = new Set<GpsFreshnessListener>();
  private readonly outageListeners = new Set<GpsOutageListener>();
  private readonly anyListeners = new Set<GpsAnyEventListener>();

  readonly events$ = this.subject.asObservable();

  onPositionUpdated(listener: GpsPositionListener): () => void {
    this.positionListeners.add(listener);
    return () => {
      this.positionListeners.delete(listener);
    };
  }

  onFreshnessChanged(listener: GpsFreshnessListener): () => void {
    this.freshnessListeners.add(listener);
    return () => {
      this.freshnessListeners.delete(listener);
    };
  }

  onOutageEvent(listener: GpsOutageListener): () => void {
    this.outageListeners.add(listener);
    return () => {
      this.outageListeners.delete(listener);
    };
  }

  subscribeAll(listener: GpsAnyEventListener): () => void {
    this.anyListeners.add(listener);
    return () => {
      this.anyListeners.delete(listener);
    };
  }

  emitPositionUpdated(event: Omit<GpsPositionUpdatedEvent, 'type'>): void {
    const payload: GpsPositionUpdatedEvent = { type: 'gps.position.updated', ...event };
    this.dispatch(this.positionListeners, payload);
  }

  emitFreshnessChanged(event: Omit<GpsFreshnessChangedEvent, 'type'>): void {
    const payload: GpsFreshnessChangedEvent = { type: 'gps.freshness.changed', ...event };
    this.dispatch(this.freshnessListeners, payload);
  }

  emitOutageEvent(event: GpsOutageEvent): void {
    this.dispatch(this.outageListeners, event);
  }

  private dispatch<T extends GpsDomainEvent>(
    listeners: Set<(event: T) => void | Promise<void>>,
    event: T,
  ): void {
    for (const listener of listeners) {
      this.invokeSafely(listener, event);
    }
    for (const listener of this.anyListeners) {
      this.invokeSafely(listener, event);
    }
    try {
      this.subject.next(event);
    } catch (error) {
      this.logListenerError(error);
    }
  }

  private invokeSafely<T>(listener: (event: T) => void | Promise<void>, event: T): void {
    try {
      const maybePromise = listener(event);
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        void (maybePromise as Promise<void>).catch((err) => {
          this.logListenerError(err);
        });
      }
    } catch (error) {
      this.logListenerError(error);
    }
  }

  private logListenerError(error: unknown): void {
    const msg = error instanceof Error ? error.message : 'Unknown GPS event listener error';
    this.logger.warn(`Isolated GPS event listener failure: ${sanitizeErrorMessage(msg)}`);
  }
}
