import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminRbacController } from './admin-rbac.controller';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PermissionsGuard } from './guards/permissions.guard';
import { RolesGuard } from './guards/roles.guard';
import { OwnershipService } from './ownership.service';
import { RbacService } from './rbac.service';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [AdminRbacController],
  providers: [RbacService, OwnershipService, JwtAuthGuard, RolesGuard, PermissionsGuard],
  exports: [RbacService, OwnershipService, JwtAuthGuard, RolesGuard, PermissionsGuard],
})
export class RbacModule {}
