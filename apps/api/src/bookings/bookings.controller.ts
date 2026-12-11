import { Body, ConflictException, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { IsIn, IsInt, IsString, Min } from 'class-validator';
import { CurrentUser, JwtGuard, SessionUser } from '../auth/jwt.guard';
import { PrismaService } from '../db/prisma.service';
import { BookingsService } from './bookings.service';

class CreateBookingDto {
  @IsString() tripId!: string;
  @IsIn(['SEAT', 'FULL_VEHICLE']) type!: 'SEAT' | 'FULL_VEHICLE';
  @IsInt() @Min(1) seats!: number;
  @IsIn(['CASH', 'ONLINE']) paymentMethod!: 'CASH' | 'ONLINE';
  @IsString() pickupLabel!: string;
  @IsString() destinationLabel!: string;
}
class DecisionDto { @IsIn(['accept', 'reject']) decision!: 'accept' | 'reject'; }

@Controller('bookings')
@UseGuards(JwtGuard)
export class BookingsController {
  constructor(private bookings: BookingsService, private db: PrismaService) {}
  @Post() create(@CurrentUser() user: SessionUser, @Body() dto: CreateBookingDto) {
    if (user.role !== 'CUSTOMER' && user.role !== 'ADMIN') throw new ConflictException('غير مصرح بإنشاء الحجز.');
    return this.bookings.create({ ...dto, customerId: user.sub });
  }
  @Get('mine') mine(@CurrentUser() user: SessionUser) {
    if (user.role !== 'CUSTOMER') throw new ConflictException('هذا العرض مخصص للعميل.');
    return this.bookings.listForCustomer(user.sub);
  }
  @Post(':id/cancel') cancel(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    if (user.role !== 'CUSTOMER') throw new ConflictException('هذا الإجراء مخصص للعميل.');
    return this.bookings.cancelPending(id, user.sub);
  }
  @Get() async all(@CurrentUser() user: SessionUser) {
    if (user.role !== 'ADMIN') throw new ConflictException('غير مصرح بعرض جميع الحجوزات.');
    return this.bookings.listForAdmin();
  }
  @Post(':id/decision') async decide(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() dto: DecisionDto) {
    if (user.role !== 'DRIVER') throw new ConflictException('هذا الإجراء مخصص للسائق.');
    return this.bookings.decideFlexible(id, user.sub, dto.decision === 'accept');
  }
  @Post(':id/admin-decision') async adminDecide(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() dto: DecisionDto) {
    if (user.role !== 'ADMIN') throw new ConflictException('هذا الإجراء مخصص للإدارة.');
    return this.bookings.adminDecision(id, dto.decision === 'accept');
  }
  @Post(':id/collect-cash') async collectCash(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    if (user.role !== 'DRIVER') throw new ConflictException('تسجيل التحصيل مخصص للسائق.');
    return this.bookings.collectCash(id, user.sub);
  }
}
