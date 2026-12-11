import { Injectable } from '@nestjs/common';

export interface InventorySnapshot {
  kind: 'FIXED' | 'FLEXIBLE';
  capacity: number;
  confirmedSeats: number;
  activeFullVehicleBooking: boolean;
  status: 'SCHEDULED' | 'BOARDING' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
}

export interface BookingIntent {
  type: 'SEAT' | 'FULL_VEHICLE';
  seats: number;
}

export interface BookingDecision {
  status: 'PENDING' | 'CONFIRMED';
  reason: 'APPROVAL_REQUIRED' | 'FIXED_TRIP_AVAILABLE';
}

@Injectable()
export class BookingRules {
  decide(inventory: InventorySnapshot, intent: BookingIntent): BookingDecision {
    if (!Number.isInteger(intent.seats) || intent.seats < 1) {
      throw new Error('Seat count must be a positive whole number.');
    }
    if (inventory.status !== 'SCHEDULED' && inventory.status !== 'BOARDING') {
      throw new Error('This trip is not accepting bookings.');
    }
    if (inventory.activeFullVehicleBooking) {
      throw new Error('The vehicle is already reserved in full.');
    }
    if (intent.type === 'FULL_VEHICLE' && inventory.confirmedSeats > 0) {
      throw new Error('A vehicle with confirmed seat bookings cannot be reserved in full.');
    }
    if (intent.type === 'SEAT' && inventory.confirmedSeats + intent.seats > inventory.capacity) {
      throw new Error('There are not enough seats available.');
    }

    return inventory.kind === 'FIXED'
      ? { status: 'CONFIRMED', reason: 'FIXED_TRIP_AVAILABLE' }
      : { status: 'PENDING', reason: 'APPROVAL_REQUIRED' };
  }
}
