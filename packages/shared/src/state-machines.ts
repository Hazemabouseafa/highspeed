import {
  type BookingStatus,
  type PaymentStatus,
  type TripRequestStatus,
  type TripStatus,
} from './enums.js';

export type StateMachineName =
  | 'BookingStatus'
  | 'PaymentStatus'
  | 'TripStatus'
  | 'TripRequestStatus';

export class InvalidStateTransitionError extends Error {
  public readonly code = 'INVALID_STATE_TRANSITION' as const;
  public readonly machine: StateMachineName;
  public readonly from: string;
  public readonly to: string;

  constructor(machine: StateMachineName, from: string, to: string) {
    super(`Invalid ${machine} transition from ${from} to ${to}`);
    this.name = 'InvalidStateTransitionError';
    this.machine = machine;
    this.from = from;
    this.to = to;
  }
}

export const BOOKING_STATUS_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  PENDING: ['CONFIRMED', 'AWAITING_APPROVAL', 'CANCELLED', 'EXPIRED', 'REJECTED'],
  AWAITING_APPROVAL: ['PENDING', 'CONFIRMED', 'REJECTED', 'EXPIRED', 'CANCELLED'],
  CONFIRMED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: [],
  REJECTED: [],
};

export const PAYMENT_STATUS_TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  UNPAID: ['PENDING', 'PAID', 'FAILED'],
  PENDING: ['PAID', 'FAILED'],
  PAID: ['PARTIALLY_REFUNDED', 'REFUNDED'],
  FAILED: ['PENDING'],
  PARTIALLY_REFUNDED: ['REFUNDED'],
  REFUNDED: [],
};

export const TRIP_STATUS_TRANSITIONS: Record<TripStatus, readonly TripStatus[]> = {
  SCHEDULED: ['ACCEPTING_REQUESTS', 'DRIVER_ASSIGNED', 'READY', 'CANCELLED'],
  ACCEPTING_REQUESTS: ['DRIVER_ASSIGNED', 'READY', 'CANCELLED'],
  DRIVER_ASSIGNED: ['READY', 'CANCELLED'],
  READY: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export const TRIP_REQUEST_STATUS_TRANSITIONS: Record<
  TripRequestStatus,
  readonly TripRequestStatus[]
> = {
  OPEN: ['ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED'],
  ACCEPTED: [],
  REJECTED: [],
  EXPIRED: [],
  CANCELLED: [],
};

function canTransition<T extends string>(
  table: Record<T, readonly T[]>,
  from: T,
  to: T,
): boolean {
  return table[from].includes(to);
}

function assertTransition<T extends string>(
  machine: StateMachineName,
  table: Record<T, readonly T[]>,
  from: T,
  to: T,
): void {
  if (!canTransition(table, from, to)) {
    throw new InvalidStateTransitionError(machine, from, to);
  }
}

export function canTransitionBookingStatus(from: BookingStatus, to: BookingStatus): boolean {
  return canTransition(BOOKING_STATUS_TRANSITIONS, from, to);
}

export function assertBookingTransition(from: BookingStatus, to: BookingStatus): void {
  assertTransition('BookingStatus', BOOKING_STATUS_TRANSITIONS, from, to);
}

export function canTransitionPaymentStatus(from: PaymentStatus, to: PaymentStatus): boolean {
  return canTransition(PAYMENT_STATUS_TRANSITIONS, from, to);
}

export function assertPaymentTransition(from: PaymentStatus, to: PaymentStatus): void {
  assertTransition('PaymentStatus', PAYMENT_STATUS_TRANSITIONS, from, to);
}

export function canTransitionTripStatus(from: TripStatus, to: TripStatus): boolean {
  return canTransition(TRIP_STATUS_TRANSITIONS, from, to);
}

export function assertTripTransition(from: TripStatus, to: TripStatus): void {
  assertTransition('TripStatus', TRIP_STATUS_TRANSITIONS, from, to);
}

export function canTransitionTripRequestStatus(
  from: TripRequestStatus,
  to: TripRequestStatus,
): boolean {
  return canTransition(TRIP_REQUEST_STATUS_TRANSITIONS, from, to);
}

export function assertTripRequestTransition(
  from: TripRequestStatus,
  to: TripRequestStatus,
): void {
  assertTransition('TripRequestStatus', TRIP_REQUEST_STATUS_TRANSITIONS, from, to);
}
