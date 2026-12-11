import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaService } from './db/prisma.service';
import { HealthController } from './health/health.controller';
import { BookingRules } from './booking/booking-rules';
import { AuthModule } from './auth/auth.module';
import { BookingsController } from './bookings/bookings.controller';
import { BookingsService } from './bookings/bookings.service';
import { TripsController, AdminController } from './trips.controller';

@Module({ imports: [AuthModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])], controllers: [HealthController, BookingsController, TripsController, AdminController], providers: [PrismaService, BookingRules, BookingsService, { provide: APP_GUARD, useClass: ThrottlerGuard }] })
export class AppModule {}
