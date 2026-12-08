import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtTokenService } from './jwt.service';
import { PasswordService } from './password.service';

@Module({
  imports: [PrismaModule, AuditModule, RbacModule],
  controllers: [AuthController],
  providers: [PasswordService, JwtTokenService, AuthService],
  exports: [PasswordService, JwtTokenService, AuthService],
})
export class AuthModule {}
