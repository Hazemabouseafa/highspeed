import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../../config/env';
import { runAdminBootstrap, type AdminBootstrapPrismaClient } from '../../scripts/bootstrap-admin';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { SettingsService } from '../settings/settings.service';
import { PasswordService } from './password.service';

@Injectable()
export class AdminBootstrapStartupService implements OnModuleInit {
  private readonly logger = new Logger(AdminBootstrapStartupService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(RbacService) private readonly rbacService: RbacService,
    @Inject(SettingsService) private readonly settingsService: SettingsService,
    @Inject(ConfigService) private readonly configService: ConfigService<AppEnv, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    const nodeEnv = this.configService.get('nodeEnv', { infer: true });
    const skipDbConnectOnBoot = Boolean(
      this.configService.get('skipDbConnectOnBoot', { infer: true }),
    );
    if (skipDbConnectOnBoot || nodeEnv === 'test') {
      return;
    }

    const phone = this.configService.get('adminBootstrapPhone', { infer: true });
    const password = this.configService.get('adminBootstrapPassword', { infer: true });
    if (!phone || !password) {
      return;
    }

    const email = this.configService.get('adminBootstrapEmail', { infer: true });
    const fullName =
      this.configService.get('adminBootstrapFullName', { infer: true }) || 'مدير النظام';

    const result = await runAdminBootstrap(
      {
        phone,
        email,
        fullName,
        password,
        generatePassword: false,
        allowAdditional: false,
        nodeEnv,
      },
      {
        prisma: this.prisma as unknown as AdminBootstrapPrismaClient,
        passwordService: this.passwordService,
        ensureRbacSeeded: () => this.rbacService.ensureCatalogSeeded(),
        ensureSettingsSeeded: () => this.settingsService.ensureDefaultsIfMissing(),
      },
    );

    if (result.status === 'created') {
      this.logger.log(`Initial ADMIN provisioned safely from bootstrap environment (userId=${result.userId}).`);
    } else {
      this.logger.log(`ADMIN bootstrap skipped safely (existing admin userId=${result.userId}).`);
    }
  }
}
