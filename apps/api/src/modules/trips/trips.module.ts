import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { RoutesModule } from '../routes/routes.module';
import { AdminTripsController } from './admin-trips.controller';
import { DriverTripsController } from './driver-trips.controller';
import { PublicTripsController } from './public-trips.controller';
import { TripGeneratorService } from './trip-generator.service';
import { TripsService } from './trips.service';
import { TripsSqlRepository } from './trips.sql';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    RbacModule,
    RoutesModule,
    RealtimeModule,
    NotificationsModule,
  ],
  controllers: [AdminTripsController, DriverTripsController, PublicTripsController],
  providers: [TripsService, TripGeneratorService, TripsSqlRepository],
  exports: [TripsService, TripGeneratorService, TripsSqlRepository],
})
export class TripsModule {}
