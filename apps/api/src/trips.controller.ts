import { Body, ConflictException, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { IsArray, IsDateString, IsEmail, IsIn, IsInt, IsNumber, IsOptional, IsString, Min, MinLength, ValidateNested } from 'class-validator';
import { PrismaService } from '../db/prisma.service';
import { Type } from 'class-transformer';
import { CurrentUser, JwtGuard, SessionUser } from '../auth/jwt.guard';

class TripStatusDto { @IsIn(['BOARDING', 'IN_PROGRESS', 'COMPLETED']) status!: 'BOARDING' | 'IN_PROGRESS' | 'COMPLETED'; }
class CreateTripDto {
  @IsIn(['FIXED', 'FLEXIBLE']) kind!: 'FIXED' | 'FLEXIBLE';
  @IsOptional() @IsString() routeId?: string;
  @IsString() vehicleId!: string;
  @IsString() driverId!: string;
  @IsDateString() startsAt!: string;
  @IsDateString() endsAt!: string;
  @IsNumber() @Min(0) seatPrice!: number;
  @IsOptional() @IsNumber() @Min(0) vehiclePrice?: number;
  @IsInt() @Min(1) capacity!: number;
}

@Controller('trips')
export class TripsController {
  constructor(private db: PrismaService) {}
  @Get() list() {
    return this.db.trip.findMany({ where: { status: { in: ['SCHEDULED', 'BOARDING'] } }, include: { route: { include: { stops: { orderBy: { sequence: 'asc' } } } }, vehicle: { select: { id: true, label: true, capacity: true } } }, orderBy: { startsAt: 'asc' }, take: 100 });
  }
  @Get('mine') @UseGuards(JwtGuard) async mine(@CurrentUser() user: SessionUser) {
    if (user.role !== 'DRIVER') throw new ConflictException('هذا العرض مخصص للسائق.');
    const driver = await this.db.driver.findUnique({ where: { userId: user.sub } });
    if (!driver) return [];
    return this.db.trip.findMany({ where: { driverId: driver.id, status: { in: ['SCHEDULED', 'BOARDING', 'IN_PROGRESS'] } }, include: { route: true, vehicle: { select: { id: true, label: true, plateNumber: true, capacity: true } }, bookings: { where: { status: { in: ['PENDING', 'CONFIRMED'] } } } }, orderBy: { startsAt: 'asc' } });
  }
  @Post(':id/status') @UseGuards(JwtGuard) async updateStatus(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() dto: TripStatusDto) {
    const trip = await this.db.trip.findUnique({ where: { id }, include: { driver: true } });
    if (!trip) throw new ConflictException('الرحلة غير موجودة.');
    if (user.role !== 'ADMIN' && (user.role !== 'DRIVER' || trip.driver.userId !== user.sub)) throw new ConflictException('غير مصرح بتغيير حالة الرحلة.');
    const allowed = trip.status === 'SCHEDULED' ? ['BOARDING', 'IN_PROGRESS'] : trip.status === 'BOARDING' ? ['IN_PROGRESS'] : trip.status === 'IN_PROGRESS' ? ['COMPLETED'] : [];
    if (!allowed.includes(dto.status)) throw new ConflictException('انتقال حالة الرحلة غير مسموح.');
    return this.db.trip.update({ where: { id }, data: { status: dto.status } });
  }
  @Post() @UseGuards(JwtGuard) async create(@CurrentUser() user: SessionUser, @Body() dto: CreateTripDto) {
    if (user.role !== 'ADMIN') throw new ConflictException('إنشاء الرحلات متاح للإدارة فقط.');
    const start = new Date(dto.startsAt); const end = new Date(dto.endsAt);
    if (end <= start) throw new ConflictException('وقت نهاية الرحلة يجب أن يلي وقت بدايتها.');
    return this.db.$transaction(async tx => {
      const vehicle = await tx.vehicle.findUnique({ where: { id: dto.vehicleId } });
      if (!vehicle || vehicle.status !== 'ACTIVE') throw new ConflictException('المركبة غير متاحة.');
      if (dto.capacity > vehicle.capacity) throw new ConflictException('السعة تتجاوز سعة المركبة.');
      const assignment = await tx.vehicleAssignment.findFirst({ where: { vehicleId: dto.vehicleId, driverId: dto.driverId, startsAt: { lte: start }, OR: [{ endsAt: null }, { endsAt: { gte: end } }] } });
      if (!assignment) throw new ConflictException('عيّن السائق للمركبة خلال موعد الرحلة أولًا.');
      const conflict = await tx.trip.findFirst({ where: { status: { in: ['SCHEDULED', 'BOARDING', 'IN_PROGRESS'] }, startsAt: { lt: end }, endsAt: { gt: start }, OR: [{ vehicleId: dto.vehicleId }, { driverId: dto.driverId }] } });
      if (conflict) throw new ConflictException('يوجد تعارض زمني للمركبة أو السائق.');
      return tx.trip.create({ data: { ...dto, startsAt: start, endsAt: end } });
    }, { isolationLevel: 'Serializable' });
  }
}

class CreateVehicleDto { @IsString() label!: string; @IsString() plateNumber!: string; @IsInt() @Min(1) capacity!: number; @IsOptional() @IsString() gpsDeviceId?: string; }
class CreateDriverDto { @IsString() name!: string; @IsString() phone!: string; @IsOptional() @IsEmail() email?: string; @IsString() licenseRef!: string; @IsString() @MinLength(12) password!: string; }
class StopDto { @IsString() name!: string; @IsNumber() latitude!: number; @IsNumber() longitude!: number; @IsInt() @Min(0) sequence!: number; }
class AssignmentDto { @IsString() vehicleId!: string; @IsString() driverId!: string; }
class CreateRouteDto { @IsString() name!: string; @IsString() originLabel!: string; @IsString() destinationLabel!: string; @IsArray() @ValidateNested({ each: true }) @Type(() => StopDto) stops!: StopDto[]; }
@Controller('admin')
@UseGuards(JwtGuard)
export class AdminController {
  constructor(private db: PrismaService) {}
  @Get('summary') async summary(@CurrentUser() user: SessionUser) {
    this.ensureAdmin(user);
    const [trips, bookings, vehicles, pending] = await Promise.all([
      this.db.trip.count({ where: { startsAt: { gte: new Date(new Date().setHours(0,0,0,0)) } } }),
      this.db.booking.count({ where: { status: 'CONFIRMED' } }),
      this.db.vehicle.count({ where: { status: 'ACTIVE' } }),
      this.db.booking.count({ where: { status: 'PENDING' } }),
    ]);
    return { tripsToday: trips, confirmedBookings: bookings, activeVehicles: vehicles, pendingActions: pending };
  }
  @Get('vehicles') vehicles(@CurrentUser() user: SessionUser) { this.ensureAdmin(user); return this.db.vehicle.findMany({ include: { assignments: { where: { endsAt: null }, include: { driver: { include: { user: { select: { id: true, name: true, phone: true } } } } } } }); }
  @Get('routes') routes(@CurrentUser() user: SessionUser) { this.ensureAdmin(user); return this.db.route.findMany({ where: { active: true }, include: { stops: { orderBy: { sequence: 'asc' } } }, orderBy: { name: 'asc' } }); }
  @Get('drivers') drivers(@CurrentUser() user: SessionUser) { this.ensureAdmin(user); return this.db.driver.findMany({ include: { user: { select: { id: true, name: true, phone: true, active: true } } }, orderBy: { user: { name: 'asc' } } }); }
  @Post('vehicles') async createVehicle(@CurrentUser() user: SessionUser, @Body() dto: CreateVehicleDto) { this.ensureAdmin(user); return this.db.vehicle.create({ data: dto }); }
  @Post('drivers') async createDriver(@CurrentUser() user: SessionUser, @Body() dto: CreateDriverDto) {
    this.ensureAdmin(user);
    const { hash } = await import('bcryptjs');
    return this.db.$transaction(async tx => {
      const account = await tx.user.create({ data: { name: dto.name, phone: dto.phone, email: dto.email, passwordHash: await hash(dto.password, 12), role: 'DRIVER' } });
      return tx.driver.create({ data: { userId: account.id, licenseRef: dto.licenseRef } });
    });
  }
  @Post('routes') async createRoute(@CurrentUser() user: SessionUser, @Body() dto: CreateRouteDto) {
    this.ensureAdmin(user);
    return this.db.route.create({ data: { name: dto.name, originLabel: dto.originLabel, destinationLabel: dto.destinationLabel, stops: { create: dto.stops.map(s => ({ ...s })) } }, include: { stops: true } });
  }
  @Post('assignments') async assignVehicle(@CurrentUser() user: SessionUser, @Body() body: AssignmentDto) {
    this.ensureAdmin(user);
    return this.db.$transaction(async tx => {
      await tx.vehicleAssignment.updateMany({ where: { vehicleId: body.vehicleId, endsAt: null }, data: { endsAt: new Date() } });
      await tx.vehicleAssignment.updateMany({ where: { driverId: body.driverId, endsAt: null }, data: { endsAt: new Date() } });
      return tx.vehicleAssignment.create({ data: body });
    });
  }
  private ensureAdmin(user: SessionUser) { if (user.role !== 'ADMIN') throw new ConflictException('هذه العملية مخصصة للإدارة.'); }
}





