import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { SettingsModule } from '../settings/settings.module';
import { AdminBookingsController } from './admin-bookings.controller';
import { AdminPricingController } from './admin-pricing.controller';
import { BookingsService } from './bookings.service';
import { CustomerBookingsController } from './customer-bookings.controller';
import { DriverBookingsController } from './driver-bookings.controller';
import { IdempotencyService } from './idempotency.service';
import { PricingService } from './pricing.service';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    RbacModule,
    SettingsModule,
    RealtimeModule,
    NotificationsModule,
  ],
  controllers: [
    CustomerBookingsController,
    DriverBookingsController,
    AdminBookingsController,
    AdminPricingController,
  ],
  providers: [IdempotencyService, PricingService, BookingsService],
  exports: [IdempotencyService, PricingService, BookingsService],
})
export class BookingsModule {}
