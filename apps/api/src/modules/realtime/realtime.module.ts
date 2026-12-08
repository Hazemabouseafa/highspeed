import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { GpsModule } from '../gps/gps.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { RedisModule } from '../redis/redis.module';
import { RealtimeController } from './realtime.controller';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeBridgeService } from './realtime-bridge.service';
import { RealtimePublisherService } from './realtime-publisher.service';
import { RealtimeSnapshotService } from './realtime-snapshot.service';

@Module({
  imports: [PrismaModule, RedisModule, AuditModule, RbacModule, AuthModule, GpsModule],
  controllers: [RealtimeController],
  providers: [
    RealtimePublisherService,
    RealtimeSnapshotService,
    RealtimeBridgeService,
    RealtimeGateway,
  ],
  exports: [
    RealtimePublisherService,
    RealtimeSnapshotService,
    RealtimeBridgeService,
    RealtimeGateway,
  ],
})
export class RealtimeModule {}
