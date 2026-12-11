import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

export interface SessionUser { sub: string; role: 'CUSTOMER' | 'DRIVER' | 'ADMIN' }
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): SessionUser => context.switchToHttp().getRequest().user);

@Injectable()
export class JwtGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const [scheme, bearerToken] = (request.headers.authorization ?? '').split(' ');
    const token = scheme === 'Bearer' ? bearerToken : request.cookies?.hst_session;
    if (!token) throw new UnauthorizedException('Authentication required.');
    try { request.user = await this.jwt.verifyAsync<SessionUser>(token); return true; }
    catch { throw new UnauthorizedException('Session is invalid or expired.'); }
  }
}

