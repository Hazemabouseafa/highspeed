import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { validateEnv, type AppEnv } from './config/env';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { DriversModule } from './modules/drivers/drivers.module';
import { GpsModule } from './modules/gps/gps.module';
import { HealthModule } from './modules/health/health.module';
import { MatchingModule } from './modules/matching/matching.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { JwtAuthGuard } from './modules/rbac/guards/jwt-auth.guard';
import { PermissionsGuard } from './modules/rbac/guards/permissions.guard';
import { RolesGuard } from './modules/rbac/guards/roles.guard';
import { RbacModule } from './modules/rbac/rbac.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { RedisModule } from './modules/redis/redis.module';
import { RoutesModule } from './modules/routes/routes.module';
import { SettingsModule } from './modules/settings/settings.module';
import { TripRequestsModule } from './modules/trip-requests/trip-requests.module';
import { TripsModule } from './modules/trips/trips.module';
import { UsersModule } from './modules/users/users.module';
import { VehiclesModule } from './modules/vehicles/vehicles.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      validate: validateEnv,
    }),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AppEnv>) => ({
        throttlers: [
          {
            ttl: configService.get('throttleTtlMs', { infer: true }) ?? 60_000,
            limit: configService.get('throttleLimit', { infer: true }) ?? 120,
          },
        ],
      }),
    }),
    PrismaModule,
    RedisModule,
    AuditModule,
    SettingsModule,
    RbacModule,
    AuthModule,
    UsersModule,
    DriversModule,
    VehiclesModule,
    RoutesModule,
    TripsModule,
    GpsModule,
    MatchingModule,
    RealtimeModule,
    NotificationsModule,
    BookingsModule,
    TripRequestsModule,
    PaymentsModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
  ],
})
export class AppModule {}
