import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtGuard } from './jwt.guard';
import { PrismaService } from '../db/prisma.service';

@Module({ imports: [JwtModule.registerAsync({ useFactory: () => { const secret = process.env.JWT_SECRET; if (!secret) throw new Error('JWT_SECRET is required'); return { secret, signOptions: { expiresIn: '8h' } }; } })], controllers: [AuthController], providers: [AuthService, JwtGuard, PrismaService], exports: [JwtModule, JwtGuard, AuthService] })
export class AuthModule {}
