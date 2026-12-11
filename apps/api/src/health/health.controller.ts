import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service';

@Controller()
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}
  @Get('health') health() { return { status: 'ok', service: 'hst-api' }; }
  @Get('ready') async ready() {
    try { await this.prisma.$queryRaw`SELECT 1`; return { status: 'ready' }; }
    catch { throw new ServiceUnavailableException({ status: 'not_ready', dependency: 'database' }); }
  }
}
