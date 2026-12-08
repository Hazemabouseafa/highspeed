import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { AppEnv } from '../../config/env';

export interface DatabasePingResult {
  dbOk: boolean;
  postgisOk: boolean;
  postgisVersion: string | null;
  latencyMs: number;
  errorCode?: string;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {
    const databaseUrl = configService?.get('databaseUrl', { infer: true }) ?? process.env.DATABASE_URL;
    super(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : undefined);
  }

  async onModuleInit(): Promise<void> {
    const skipConnect =
      this.configService?.get('skipDbConnectOnBoot', { infer: true }) ??
      process.env.SKIP_DB_CONNECT_ON_BOOT === 'true';

    if (skipConnect) {
      this.logger.log('Skipping initial Prisma database connection (SKIP_DB_CONNECT_ON_BOOT=true).');
      return;
    }

    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect().catch(() => undefined);
  }

  async ping(): Promise<DatabasePingResult> {
    const start = Date.now();
    try {
      await this.$queryRaw`SELECT 1 AS ok`;
    } catch {
      return {
        dbOk: false,
        postgisOk: false,
        postgisVersion: null,
        latencyMs: Date.now() - start,
        errorCode: 'DB_UNREACHABLE',
      };
    }

    try {
      const rows = await this.$queryRaw<Array<{ version: string | null }>>`
        SELECT PostGIS_Version() AS version
      `;
      const version = rows[0]?.version?.trim() || null;
      if (!version) {
        return {
          dbOk: true,
          postgisOk: false,
          postgisVersion: null,
          latencyMs: Date.now() - start,
          errorCode: 'POSTGIS_UNAVAILABLE',
        };
      }
      return {
        dbOk: true,
        postgisOk: true,
        postgisVersion: version,
        latencyMs: Date.now() - start,
      };
    } catch {
      return {
        dbOk: true,
        postgisOk: false,
        postgisVersion: null,
        latencyMs: Date.now() - start,
        errorCode: 'POSTGIS_UNAVAILABLE',
      };
    }
  }
}
