import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { SettingsModule } from '../settings/settings.module';
import { AdminBootstrapStartupService } from './admin-bootstrap.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtTokenService } from './jwt.service';
import { PasswordService } from './password.service';

@Module({
  imports: [PrismaModule, AuditModule, RbacModule, SettingsModule],
  controllers: [AuthController],
  providers: [PasswordService, JwtTokenService, AuthService, AdminBootstrapStartupService],
  exports: [PasswordService, JwtTokenService, AuthService, AdminBootstrapStartupService],
})
export class AuthModule {}
