import type { BookingType, TripStatus } from '@prisma/client';
import { BookingType as SharedBookingType } from '@smart-fleet/shared/enums';
import { formatPiastersToDecimal } from '@smart-fleet/shared/utils';
import { SAFE_TRIP_ROUTE_SUMMARY_SELECT, SAFE_TRIP_SCALAR_SELECT } from '../trips/trips.schemas';
import { SAFE_DRIVER_SUMMARY_USER_SELECT, SAFE_VEHICLE_SELECT } from '../vehicles/vehicles.schemas';

export const TRIP_REQUEST_TTL_SETTING_KEY = 'trip_request.ttl_minutes';
export const DEFAULT_TRIP_REQUEST_TTL_MINUTES = 15;

export const ACTIVE_TRIP_CONFLICT_STATUSES: TripStatus[] = [
  'SCHEDULED',
  'ACCEPTING_REQUESTS',
  'DRIVER_ASSIGNED',
  'READY',
  'IN_PROGRESS',
];

export const DRIVER_TRIP_SELECT_FOR_REQUESTS = {
  ...SAFE_TRIP_SCALAR_SELECT,
  route: { select: SAFE_TRIP_ROUTE_SUMMARY_SELECT },
  vehicle: { select: SAFE_VEHICLE_SELECT },
} as const;

export const ADMIN_TRIP_SELECT_FOR_REQUESTS = {
  ...DRIVER_TRIP_SELECT_FOR_REQUESTS,
  driver: {
    select: {
      id: true,
      userId: true,
      licenseNumber: true,
      status: true,
      user: { select: SAFE_DRIVER_SUMMARY_USER_SELECT },
    },
  },
} as const;

export interface ClaimPricingBreakdown {
  bookedSeatsCount: number;
  seatPrice: string;
  fullVehiclePrice: string;
  bookingUnitPrice: string;
  bookingTotalAmount: string;
}

/**
 * Derives exact integer-piaster seat/full-vehicle Trip prices and Booking amounts
 * from a TripRequest's authoritative `quotedPrice`.
 */
export function buildClaimPricingBreakdown(params: {
  bookingType: BookingType;
  requestSeatCount: number;
  vehicleSeatCapacity: number;
  quotedPiasters: number;
}): ClaimPricingBreakdown {
  if (params.bookingType === SharedBookingType.FULL_VEHICLE) {
    const fullVehiclePrice = formatPiastersToDecimal(params.quotedPiasters);
    const seatPiasters = Math.max(
      0,
      Math.round(params.quotedPiasters / Math.max(1, params.vehicleSeatCapacity)),
    );
    return {
      bookedSeatsCount: params.vehicleSeatCapacity,
      seatPrice: formatPiastersToDecimal(seatPiasters),
      fullVehiclePrice,
      bookingUnitPrice: fullVehiclePrice,
      bookingTotalAmount: fullVehiclePrice,
    };
  }

  const safeSeatCount = Math.max(1, params.requestSeatCount);
  const perSeatPiasters = Math.max(0, Math.round(params.quotedPiasters / safeSeatCount));
  const seatPrice = formatPiastersToDecimal(perSeatPiasters);
  const fullVehiclePrice = formatPiastersToDecimal(
    perSeatPiasters * Math.max(1, params.vehicleSeatCapacity),
  );
  return {
    bookedSeatsCount: safeSeatCount,
    seatPrice,
    fullVehiclePrice,
    bookingUnitPrice: seatPrice,
    bookingTotalAmount: formatPiastersToDecimal(params.quotedPiasters),
  };
}
