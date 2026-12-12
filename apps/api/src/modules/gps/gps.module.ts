import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';
import { AdminGpsController } from './admin-gps.controller';
import { GpsIngestionService } from './gps-ingestion.service';
import { GpsProviderRegistry } from './gps-provider.registry';
import { GpsEventsService } from './gps.events';
import { GpsService } from './gps.service';
import { GpsSqlRepository } from './gps.sql';
import { ITrackGpsAdapter } from './providers/itrack-gps.adapter';
import { ManualGpsProvider } from './providers/manual-gps.provider';
import { MockGpsProvider } from './providers/mock-gps.provider';

@Module({
  imports: [PrismaModule, RedisModule, AuditModule],
  controllers: [AdminGpsController],
  providers: [
    GpsSqlRepository,
    GpsEventsService,
    ManualGpsProvider,
    MockGpsProvider,
    ITrackGpsAdapter,
    GpsProviderRegistry,
    GpsIngestionService,
    GpsService,
  ],
  exports: [
    GpsSqlRepository,
    GpsEventsService,
    ManualGpsProvider,
    MockGpsProvider,
    ITrackGpsAdapter,
    GpsProviderRegistry,
    GpsIngestionService,
    GpsService,
  ],
})
export class GpsModule {}
