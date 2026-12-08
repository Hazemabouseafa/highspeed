import { describe, expect, it } from 'vitest';
import {
  type BookingStatus,
  PaymentStatus,
  type TripRequestStatus,
  type TripStatus,
} from '../src/enums';
import {
  InvalidStateTransitionError,
  assertBookingTransition,
  assertPaymentTransition,
  assertTripRequestTransition,
  assertTripTransition,
  canTransitionBookingStatus,
  canTransitionPaymentStatus,
  canTransitionTripRequestStatus,
  canTransitionTripStatus,
} from '../src/state-machines';

describe('Domain state machine transition guards', () => {
  describe('BookingStatus state machine', () => {
    it.each<[BookingStatus, BookingStatus]>([
      ['PENDING', 'CONFIRMED'],
      ['PENDING', 'AWAITING_APPROVAL'],
      ['PENDING', 'CANCELLED'],
      ['PENDING', 'EXPIRED'],
      ['PENDING', 'REJECTED'],
      ['AWAITING_APPROVAL', 'PENDING'],
      ['AWAITING_APPROVAL', 'CONFIRMED'],
      ['AWAITING_APPROVAL', 'REJECTED'],
      ['AWAITING_APPROVAL', 'EXPIRED'],
      ['AWAITING_APPROVAL', 'CANCELLED'],
      ['CONFIRMED', 'IN_PROGRESS'],
      ['CONFIRMED', 'CANCELLED'],
      ['IN_PROGRESS', 'COMPLETED'],
      ['IN_PROGRESS', 'CANCELLED'],
    ])('allows valid BookingStatus transition %s -> %s', (from, to) => {
      expect(canTransitionBookingStatus(from, to)).toBe(true);
      expect(() => assertBookingTransition(from, to)).not.toThrow();
    });

    it.each<[BookingStatus, BookingStatus]>([
      ['EXPIRED', 'CONFIRMED'],
      ['EXPIRED', 'PENDING'],
      ['COMPLETED', 'IN_PROGRESS'],
      ['COMPLETED', 'CANCELLED'],
      ['CANCELLED', 'CONFIRMED'],
      ['REJECTED', 'CONFIRMED'],
      ['PENDING', 'IN_PROGRESS'],
      ['PENDING', 'COMPLETED'],
      ['CONFIRMED', 'PENDING'],
      ['CONFIRMED', 'CONFIRMED'],
    ])('rejects invalid BookingStatus transition %s -> %s', (from, to) => {
      expect(canTransitionBookingStatus(from, to)).toBe(false);
      expect(() => assertBookingTransition(from, to)).toThrowError(InvalidStateTransitionError);
    });
  });

  describe('PaymentStatus state machine', () => {
    it.each<[PaymentStatus, PaymentStatus]>([
      ['UNPAID', 'PENDING'],
      ['UNPAID', 'PAID'],
      ['UNPAID', 'FAILED'],
      ['PENDING', 'PAID'],
      ['PENDING', 'FAILED'],
      ['FAILED', 'PENDING'],
      ['PAID', 'PARTIALLY_REFUNDED'],
      ['PAID', 'REFUNDED'],
      ['PARTIALLY_REFUNDED', 'REFUNDED'],
    ])('allows valid PaymentStatus transition %s -> %s', (from, to) => {
      expect(canTransitionPaymentStatus(from, to)).toBe(true);
      expect(() => assertPaymentTransition(from, to)).not.toThrow();
    });

    it.each<[PaymentStatus, PaymentStatus]>([
      ['PAID', 'UNPAID'],
      ['PAID', 'PENDING'],
      ['PAID', 'FAILED'],
      ['PAID', 'PAID'],
      ['REFUNDED', 'PAID'],
      ['REFUNDED', 'UNPAID'],
      ['UNPAID', 'REFUNDED'],
      ['PENDING', 'UNPAID'],
    ])('rejects invalid PaymentStatus transition %s -> %s', (from, to) => {
      expect(canTransitionPaymentStatus(from, to)).toBe(false);
      expect(() => assertPaymentTransition(from, to)).toThrowError(InvalidStateTransitionError);
    });
  });

  describe('TripStatus state machine', () => {
    it.each<[TripStatus, TripStatus]>([
      ['SCHEDULED', 'ACCEPTING_REQUESTS'],
      ['SCHEDULED', 'DRIVER_ASSIGNED'],
      ['SCHEDULED', 'READY'],
      ['SCHEDULED', 'CANCELLED'],
      ['ACCEPTING_REQUESTS', 'DRIVER_ASSIGNED'],
      ['ACCEPTING_REQUESTS', 'READY'],
      ['ACCEPTING_REQUESTS', 'CANCELLED'],
      ['DRIVER_ASSIGNED', 'READY'],
      ['DRIVER_ASSIGNED', 'CANCELLED'],
      ['READY', 'IN_PROGRESS'],
      ['READY', 'CANCELLED'],
      ['IN_PROGRESS', 'COMPLETED'],
      ['IN_PROGRESS', 'CANCELLED'],
    ])('allows valid TripStatus transition %s -> %s', (from, to) => {
      expect(canTransitionTripStatus(from, to)).toBe(true);
      expect(() => assertTripTransition(from, to)).not.toThrow();
    });

    it.each<[TripStatus, TripStatus]>([
      ['COMPLETED', 'IN_PROGRESS'],
      ['COMPLETED', 'CANCELLED'],
      ['CANCELLED', 'READY'],
      ['CANCELLED', 'SCHEDULED'],
      ['DRIVER_ASSIGNED', 'COMPLETED'],
      ['SCHEDULED', 'IN_PROGRESS'],
      ['READY', 'READY'],
    ])('rejects invalid TripStatus transition %s -> %s', (from, to) => {
      expect(canTransitionTripStatus(from, to)).toBe(false);
      expect(() => assertTripTransition(from, to)).toThrowError(InvalidStateTransitionError);
    });
  });

  describe('TripRequestStatus state machine', () => {
    it.each<[TripRequestStatus, TripRequestStatus]>([
      ['OPEN', 'ACCEPTED'],
      ['OPEN', 'REJECTED'],
      ['OPEN', 'EXPIRED'],
      ['OPEN', 'CANCELLED'],
    ])('allows valid TripRequestStatus transition %s -> %s', (from, to) => {
      expect(canTransitionTripRequestStatus(from, to)).toBe(true);
      expect(() => assertTripRequestTransition(from, to)).not.toThrow();
    });

    it.each<[TripRequestStatus, TripRequestStatus]>([
      ['ACCEPTED', 'OPEN'],
      ['ACCEPTED', 'REJECTED'],
      ['ACCEPTED', 'CANCELLED'],
      ['REJECTED', 'ACCEPTED'],
      ['EXPIRED', 'ACCEPTED'],
      ['CANCELLED', 'OPEN'],
      ['OPEN', 'OPEN'],
    ])('rejects invalid TripRequestStatus transition %s -> %s', (from, to) => {
      expect(canTransitionTripRequestStatus(from, to)).toBe(false);
      expect(() => assertTripRequestTransition(from, to)).toThrowError(InvalidStateTransitionError);
    });
  });

  it('includes structured machine metadata on InvalidStateTransitionError', () => {
    try {
      assertPaymentTransition(PaymentStatus.PAID, PaymentStatus.UNPAID);
      expect.unreachable('Expected InvalidStateTransitionError to be thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidStateTransitionError);
      const err = error as InvalidStateTransitionError;
      expect(err.code).toBe('INVALID_STATE_TRANSITION');
      expect(err.machine).toBe('PaymentStatus');
      expect(err.from).toBe('PAID');
      expect(err.to).toBe('UNPAID');
    }
  });
});
