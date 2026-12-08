import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { AdminRoutesController } from './admin-routes.controller';
import { PublicRoutesController } from './public-routes.controller';
import { RoutesService } from './routes.service';
import { RoutesSqlRepository } from './routes.sql';

@Module({
  imports: [PrismaModule, AuditModule, RbacModule],
  controllers: [AdminRoutesController, PublicRoutesController],
  providers: [RoutesService, RoutesSqlRepository],
  exports: [RoutesService, RoutesSqlRepository],
})
export class RoutesModule {}
