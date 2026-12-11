import { Body, Controller, Post, Res } from '@nestjs/common';
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';

class RegisterDto { @IsString() @MinLength(2) name!: string; @IsString() @MinLength(7) phone!: string; @IsOptional() @IsEmail() email?: string; @IsString() @MinLength(10) password!: string; }
class LoginDto { @IsString() phone!: string; @IsString() password!: string; }

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}
  @Post('register') @Throttle({ default: { limit: 5, ttl: 60_000 } }) async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.register(dto); this.setCookie(res, result.accessToken); return { user: result.user };
  }
  @Post('login') @Throttle({ default: { limit: 5, ttl: 60_000 } }) async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(dto); this.setCookie(res, result.accessToken); return { user: result.user };
  }
  @Post('logout') logout(@Res({ passthrough: true }) res: Response) { res.clearCookie('hst_session', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/' }); return { ok: true }; }
  private setCookie(res: Response, token: string) { res.cookie('hst_session', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 8 * 60 * 60 * 1000 }); }
}
