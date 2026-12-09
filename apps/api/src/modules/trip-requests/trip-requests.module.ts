import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { BookingsModule } from '../bookings/bookings.module';
import { MatchingModule } from '../matching/matching.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { SettingsModule } from '../settings/settings.module';
import { TripsModule } from '../trips/trips.module';
import { AdminTripRequestsController } from './admin-trip-requests.controller';
import { CustomerTripRequestsController } from './customer-trip-requests.controller';
import { DriverTripRequestsController } from './driver-trip-requests.controller';
import { TripRequestsService } from './trip-requests.service';
import { TripRequestsSqlRepository } from './trip-requests.sql';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    RbacModule,
    SettingsModule,
    BookingsModule,
    TripsModule,
    MatchingModule,
    RealtimeModule,
    NotificationsModule,
  ],
  controllers: [
    CustomerTripRequestsController,
    DriverTripRequestsController,
    AdminTripRequestsController,
  ],
  providers: [TripRequestsSqlRepository, TripRequestsService],
  exports: [TripRequestsSqlRepository, TripRequestsService],
})
export class TripRequestsModule {}
