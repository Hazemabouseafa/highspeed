import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { GpsModule } from '../gps/gps.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { AdminVehiclesController } from './admin-vehicles.controller';
import { VehiclesService } from './vehicles.service';

@Module({
  imports: [PrismaModule, AuditModule, RbacModule, GpsModule],
  controllers: [AdminVehiclesController],
  providers: [VehiclesService],
  exports: [VehiclesService],
})
export class VehiclesModule {}
