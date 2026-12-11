import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { PrismaService } from '../db/prisma.service';

@Injectable()
export class AuthService {
  constructor(private db: PrismaService, private jwt: JwtService) {}
  async register(input: { name: string; phone: string; password: string; email?: string }) {
    const exists = await this.db.user.findFirst({ where: { OR: [{ phone: input.phone }, ...(input.email ? [{ email: input.email }] : [])] } });
    if (exists) throw new ConflictException('رقم الهاتف أو البريد مسجل بالفعل.');
    const user = await this.db.user.create({ data: { name: input.name, phone: input.phone, email: input.email, passwordHash: await hash(input.password, 12) } });
    return this.issue(user);
  }
  async login(input: { phone: string; password: string }) {
    const user = await this.db.user.findUnique({ where: { phone: input.phone } });
    if (!user || !user.active || !(await compare(input.password, user.passwordHash))) throw new UnauthorizedException('بيانات الدخول غير صحيحة.');
    return this.issue(user);
  }
  private async issue(user: { id: string; name: string; role: string }) {
    const accessToken = await this.jwt.signAsync({ sub: user.id, role: user.role });
    return { accessToken, user: { id: user.id, name: user.name, role: user.role } };
  }
}
