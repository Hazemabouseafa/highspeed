import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, BookingStatus } from '@prisma/client';
import { PrismaService } from '../db/prisma.service';
import { BookingRules } from '../booking/booking-rules';
import type { CreateBookingInput } from '../../../../packages/shared/src/contracts';

@Injectable()
export class BookingsService {
  constructor(private db: PrismaService, private rules: BookingRules) {}

  async create(input: CreateBookingInput) {
    if (input.paymentMethod === 'ONLINE') throw new ConflictException('الدفع الإلكتروني غير مهيأ بعد. اختر الدفع النقدي.');
    try {
      return await this.db.$transaction(async tx => {
        const trip = await tx.trip.findUnique({ where: { id: input.tripId }, include: { bookings: { where: { status: BookingStatus.CONFIRMED } } } });
        if (!trip) throw new NotFoundException('الرحلة غير موجودة.');
        const inventory = {
          kind: trip.kind, capacity: trip.capacity,
          confirmedSeats: trip.bookings.reduce((sum, b) => sum + (b.type === 'SEAT' ? b.seats : trip.capacity), 0),
          activeFullVehicleBooking: trip.bookings.some(b => b.type === 'FULL_VEHICLE'), status: trip.status,
        } as const;
        const decision = this.rules.decide(inventory, { type: input.type, seats: input.seats });
        const amount = input.type === 'FULL_VEHICLE' ? trip.vehiclePrice : trip.seatPrice.mul(input.seats);
        if (!amount) throw new ConflictException('سعر حجز المركبة بالكامل غير مضبوط.');
        return tx.booking.create({ data: {
          customerId: input.customerId, tripId: trip.id, type: input.type, seats: input.type === 'FULL_VEHICLE' ? trip.capacity : input.seats,
          amount, paymentMethod: input.paymentMethod, paymentStatus: 'UNPAID', status: decision.status,
          pickupLabel: input.pickupLabel, destinationLabel: input.destinationLabel,
        } });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('تغيرت السعة أثناء الحجز. أعد المحاولة.');
      throw error;
    }
  }

  listForCustomer(customerId: string) { return this.db.booking.findMany({ where: { customerId }, include: { trip: true }, orderBy: { requestedAt: 'desc' } }); }
  async cancelPending(bookingId: string, customerId: string) {
    const changed = await this.db.booking.updateMany({ where: { id: bookingId, customerId, status: BookingStatus.PENDING }, data: { status: BookingStatus.CANCELLED } });
    if (changed.count !== 1) throw new ConflictException('يمكن إلغاء الطلبات التي ما زالت بانتظار الموافقة فقط.');
    return this.db.booking.findUnique({ where: { id: bookingId } });
  }
  listForAdmin() { return this.db.booking.findMany({ include: { trip: true, customer: { select: { id: true, name: true, phone: true } } }, orderBy: { requestedAt: 'desc' }, take: 200 }); }

  async adminDecision(bookingId: string, accept: boolean) {
    return this.db.$transaction(async tx => {
      const booking = await tx.booking.findUnique({ where: { id: bookingId, status: BookingStatus.PENDING }, include: { trip: { include: { bookings: { where: { status: BookingStatus.CONFIRMED } } } } });
      if (!booking) throw new ConflictException('الطلب لم يعد بانتظار الإجراء.');
      if (accept) {
        const occupied = booking.trip.bookings.reduce((n, b) => n + (b.type === 'FULL_VEHICLE' ? booking.trip.capacity : b.seats), 0);
        if (booking.type === 'FULL_VEHICLE' ? occupied > 0 : occupied + booking.seats > booking.trip.capacity) throw new ConflictException('لا توجد سعة كافية لتأكيد هذا الطلب.');
      }
      const changed = await tx.booking.updateMany({ where: { id: bookingId, status: BookingStatus.PENDING }, data: { status: accept ? BookingStatus.CONFIRMED : BookingStatus.REJECTED } });
      if (changed.count !== 1) throw new ConflictException('الطلب لم يعد بانتظار الإجراء.');
      return tx.booking.findUnique({ where: { id: bookingId } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async collectCash(bookingId: string, driverUserId: string) {
    const booking = await this.db.booking.findUnique({ where: { id: bookingId }, include: { trip: { include: { driver: true } } } });
    if (!booking) throw new NotFoundException('الحجز غير موجود.');
    if (booking.trip.driver.userId !== driverUserId) throw new ConflictException('هذا الحجز ليس ضمن رحلاتك.');
    if (booking.paymentMethod !== 'CASH' || booking.paymentStatus !== 'UNPAID') throw new ConflictException('لا يمكن تسجيل التحصيل النقدي لهذا الحجز.');
    if (!['CONFIRMED', 'COMPLETED'].includes(booking.status)) throw new ConflictException('يجب تأكيد الحجز قبل تسجيل التحصيل.');
    const updated = await this.db.booking.updateMany({ where: { id: bookingId, paymentMethod: 'CASH', paymentStatus: 'UNPAID', status: { in: ['CONFIRMED', 'COMPLETED'] } }, data: { paymentStatus: 'PAID', cashCollectedAt: new Date(), cashCollectedByDriverId: booking.trip.driverId } });
    if (updated.count !== 1) throw new ConflictException('تم تحديث حالة الدفع بالفعل.');
    return this.db.booking.findUnique({ where: { id: bookingId } });
  }

  async decideFlexible(bookingId: string, driverUserId: string, accept: boolean) {
    return this.db.$transaction(async tx => {
      const booking = await tx.booking.findUnique({ where: { id: bookingId }, include: { trip: { include: { driver: { include: { user: true } }, bookings: { where: { status: BookingStatus.CONFIRMED } } } } } });
      if (!booking) throw new NotFoundException('الحجز غير موجود.');
      if (booking.trip.kind !== 'FLEXIBLE' || booking.status !== 'PENDING') throw new ConflictException('هذا الطلب لم يعد متاحًا لاتخاذ القرار.');
      if (booking.trip.driver.user.id !== driverUserId) throw new ConflictException('الطلب غير مسند إلى حساب السائق.');
      if (accept) {
        const used = booking.trip.bookings.reduce((sum, b) => sum + (b.type === 'FULL_VEHICLE' ? booking.trip.capacity : b.seats), 0);
        const full = booking.type === 'FULL_VEHICLE' || booking.trip.bookings.some(b => b.type === 'FULL_VEHICLE');
        if (full || used + booking.seats > booking.trip.capacity) throw new ConflictException('لم تعد سعة المركبة كافية.');
      }
      const result = await tx.booking.updateMany({ where: { id: bookingId, status: BookingStatus.PENDING }, data: { status: accept ? BookingStatus.CONFIRMED : BookingStatus.REJECTED } });
      if (result.count !== 1) throw new ConflictException('سبق أن اتخذ إجراء على هذا الطلب.');
      return tx.booking.findUnique({ where: { id: bookingId } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}


