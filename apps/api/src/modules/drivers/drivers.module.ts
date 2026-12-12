import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { VehiclesModule } from '../vehicles/vehicles.module';
import { AdminDriversController } from './admin-drivers.controller';
import { DriverSelfController } from './driver-self.controller';
import { DriversService } from './drivers.service';

@Module({
  imports: [PrismaModule, AuditModule, RbacModule, AuthModule, VehiclesModule],
  controllers: [AdminDriversController, DriverSelfController],
  providers: [DriversService],
  exports: [DriversService],
})
export class DriversModule {}
