export type Role = 'CUSTOMER' | 'DRIVER' | 'ADMIN';
export type TripKind = 'FIXED' | 'FLEXIBLE';
export type BookingType = 'SEAT' | 'FULL_VEHICLE';
export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED' | 'COMPLETED';
export type PaymentMethod = 'CASH' | 'ONLINE';

export interface CreateBookingInput {
  customerId: string;
  tripId: string;
  type: BookingType;
  seats: number;
  paymentMethod: PaymentMethod;
  pickupLabel: string;
  destinationLabel: string;
}

export interface GpsPositionDto {
  vehicleId: string;
  deviceId: string;
  latitude: number;
  longitude: number;
  speed?: number;
  heading?: number;
  recordedAt: string;
  receivedAt: string;
  source: string;
  freshness: 'LIVE' | 'STALE' | 'OFFLINE' | 'UNKNOWN';
}

export interface PaymentProvider {
  createPayment(input: { bookingId: string; amountMinor: number; currency: string }): Promise<{ providerReference: string; redirectUrl?: string }>;
  refund(input: { providerReference: string; amountMinor?: number }): Promise<void>;
}
