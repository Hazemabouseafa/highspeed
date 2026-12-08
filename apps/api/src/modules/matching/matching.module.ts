import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { GpsModule } from '../gps/gps.module';
import { PrismaModule } from '../prisma/prisma.module';
import { GoogleMapsService, GOOGLE_ROUTES_FETCH } from './google-maps.service';
import { AdminMatchingController, MatchingController } from './matching.controller';
import { MatchingService } from './matching.service';
import { MatchingSqlRepository } from './matching.sql';

@Module({
  imports: [PrismaModule, AuditModule, GpsModule],
  controllers: [MatchingController, AdminMatchingController],
  providers: [
    { provide: GOOGLE_ROUTES_FETCH, useValue: undefined },
    GoogleMapsService,
    MatchingSqlRepository,
    MatchingService,
  ],
  exports: [GoogleMapsService, MatchingService],
})
export class MatchingModule {}
