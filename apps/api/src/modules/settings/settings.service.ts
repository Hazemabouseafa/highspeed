import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import {
  systemSettingsPatchSchema,
  systemSettingsUpdateSchema,
  type SystemSettingsPatchInput,
  type SystemSettingsUpdateInput,
} from '@smart-fleet/shared/schemas/booking';
import type { AppEnv } from '../../config/env';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

export const COMPANY_BRAND_AND_POLICY_KEY = 'company.brand_and_policy';

export interface CompanyBrandAndPolicySettings {
  companyName: string;
  logoUrl: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  supportWhatsapp: string | null;
  currency: string;
  timezone: string;
  defaultLocale: 'ar' | 'en';
  holdTtlSeconds: number;
  cancellationCutoffMinutes: number;
}

export interface SettingsActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

function asPlainRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function omitUndefinedEntries<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      (result as Record<string, unknown>)[key] = value;
    }
  }
  return result;
}

function pickValidatedField<T>(
  validator: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  rawValue: unknown,
  fallback: T,
): T {
  if (rawValue === undefined) {
    return fallback;
  }
  const parsed = validator.safeParse(rawValue);
  return parsed.success ? parsed.data : fallback;
}

@Injectable()
export class SettingsService implements OnModuleInit {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  getDefaultCompanySettings(): CompanyBrandAndPolicySettings {
    const currency =
      this.configService?.get('defaultCurrency', { infer: true }) ??
      process.env.DEFAULT_CURRENCY ??
      'EGP';
    const timezone =
      this.configService?.get('appTimezone', { infer: true }) ??
      process.env.APP_TIMEZONE ??
      'Africa/Cairo';
    const rawLocale =
      this.configService?.get('defaultLocale', { infer: true }) ??
      process.env.DEFAULT_LOCALE ??
      'ar';
    const defaultLocale: 'ar' | 'en' = rawLocale === 'en' ? 'en' : 'ar';

    return {
      companyName: 'الأسطول الذكي للنقل',
      logoUrl: null,
      contactPhone: null,
      contactEmail: null,
      supportWhatsapp: null,
      currency: currency.toUpperCase(),
      timezone,
      defaultLocale,
      holdTtlSeconds: 600,
      cancellationCutoffMinutes: 60,
    };
  }

  async onModuleInit(): Promise<void> {
    const skipConnect =
      this.configService?.get('skipDbConnectOnBoot', { infer: true }) ??
      process.env.SKIP_DB_CONNECT_ON_BOOT === 'true';
    const nodeEnv = this.configService?.get('nodeEnv', { infer: true }) ?? process.env.NODE_ENV;

    if (skipConnect || nodeEnv === 'test') {
      return;
    }

    try {
      await this.ensureDefaultsIfMissing();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown settings init failure';
      this.logger.warn(`Deferred SystemSetting bootstrap check: ${message}`);
    }
  }

  /**
   * Non-destructive bootstrap: creates default `company.brand_and_policy` row
   * ONLY if absent, never overwriting admin-saved settings on restart or deploy.
   */
  async ensureDefaultsIfMissing(): Promise<void> {
    const existing = await this.prisma.systemSetting.findUnique({
      where: { key: COMPANY_BRAND_AND_POLICY_KEY },
    });
    if (existing) {
      return;
    }

    const defaults = this.getDefaultCompanySettings();
    await this.prisma.systemSetting.upsert({
      where: { key: COMPANY_BRAND_AND_POLICY_KEY },
      create: {
        key: COMPANY_BRAND_AND_POLICY_KEY,
        category: 'company',
        description: 'Brand identity, support channels, localization, and booking policy defaults',
        value: defaults as unknown as Prisma.InputJsonValue,
      },
      update: {},
    });
  }

  private normalizeStoredSettings(rawValue: unknown): CompanyBrandAndPolicySettings {
    const defaults = this.getDefaultCompanySettings();
    const record = asPlainRecord(rawValue);
    const shape = systemSettingsUpdateSchema.shape;

    const defaultLocale: 'ar' | 'en' =
      record.defaultLocale === 'ar' || record.defaultLocale === 'en'
        ? record.defaultLocale
        : defaults.defaultLocale;

    return {
      companyName: pickValidatedField(shape.companyName, record.companyName, defaults.companyName),
      logoUrl:
        pickValidatedField(shape.logoUrl, record.logoUrl, defaults.logoUrl) ?? defaults.logoUrl,
      contactPhone:
        pickValidatedField(shape.contactPhone, record.contactPhone, defaults.contactPhone) ??
        defaults.contactPhone,
      contactEmail:
        pickValidatedField(shape.contactEmail, record.contactEmail, defaults.contactEmail) ??
        defaults.contactEmail,
      supportWhatsapp:
        pickValidatedField(
          shape.supportWhatsapp,
          record.supportWhatsapp,
          defaults.supportWhatsapp,
        ) ?? defaults.supportWhatsapp,
      currency: pickValidatedField(shape.currency, record.currency, defaults.currency),
      timezone: pickValidatedField(shape.timezone, record.timezone, defaults.timezone),
      defaultLocale,
      holdTtlSeconds: pickValidatedField(
        shape.holdTtlSeconds,
        record.holdTtlSeconds,
        defaults.holdTtlSeconds,
      ),
      cancellationCutoffMinutes: pickValidatedField(
        shape.cancellationCutoffMinutes,
        record.cancellationCutoffMinutes,
        defaults.cancellationCutoffMinutes,
      ),
    };
  }

  async getCompanySettings(): Promise<CompanyBrandAndPolicySettings> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: COMPANY_BRAND_AND_POLICY_KEY },
    });
    if (!row) {
      return this.getDefaultCompanySettings();
    }
    return this.normalizeStoredSettings(row.value);
  }

  async getPublicSettings(): Promise<CompanyBrandAndPolicySettings> {
    const settings = await this.getCompanySettings();
    return {
      companyName: settings.companyName,
      logoUrl: settings.logoUrl,
      contactPhone: settings.contactPhone,
      contactEmail: settings.contactEmail,
      supportWhatsapp: settings.supportWhatsapp,
      currency: settings.currency,
      timezone: settings.timezone,
      defaultLocale: settings.defaultLocale,
      holdTtlSeconds: settings.holdTtlSeconds,
      cancellationCutoffMinutes: settings.cancellationCutoffMinutes,
    };
  }

  async upsertCompanySettings(
    patchInput: SystemSettingsPatchInput | SystemSettingsUpdateInput,
    actor?: SettingsActorContext,
  ): Promise<CompanyBrandAndPolicySettings> {
    const validatedPatch = omitUndefinedEntries(systemSettingsPatchSchema.parse(patchInput));
    const existingRow = await this.prisma.systemSetting.findUnique({
      where: { key: COMPANY_BRAND_AND_POLICY_KEY },
    });
    const beforeSettings = existingRow
      ? this.normalizeStoredSettings(existingRow.value)
      : this.getDefaultCompanySettings();

    const mergedCandidate = {
      ...beforeSettings,
      ...validatedPatch,
    };
    const validatedFull = systemSettingsUpdateSchema.parse(mergedCandidate);
    const nextSettings: CompanyBrandAndPolicySettings = {
      companyName: validatedFull.companyName,
      logoUrl: validatedFull.logoUrl ?? null,
      contactPhone: validatedFull.contactPhone ?? null,
      contactEmail: validatedFull.contactEmail ?? null,
      supportWhatsapp: validatedFull.supportWhatsapp ?? null,
      currency: validatedFull.currency,
      timezone: validatedFull.timezone,
      defaultLocale: beforeSettings.defaultLocale,
      holdTtlSeconds: validatedFull.holdTtlSeconds,
      cancellationCutoffMinutes: validatedFull.cancellationCutoffMinutes,
    };

    await this.prisma.systemSetting.upsert({
      where: { key: COMPANY_BRAND_AND_POLICY_KEY },
      create: {
        key: COMPANY_BRAND_AND_POLICY_KEY,
        category: 'company',
        description: 'Brand identity, support channels, localization, and booking policy defaults',
        value: nextSettings as unknown as Prisma.InputJsonValue,
        updatedByUserId: actor?.userId ?? null,
      },
      update: {
        value: nextSettings as unknown as Prisma.InputJsonValue,
        updatedByUserId: actor?.userId ?? null,
      },
    });

    await this.auditService.record({
      actorUserId: actor?.userId ?? null,
      actorRole: actor?.actorRole ?? null,
      action: 'SYSTEM_SETTINGS_UPDATED',
      entityType: 'SystemSetting',
      entityId: COMPANY_BRAND_AND_POLICY_KEY,
      beforeState: beforeSettings,
      afterState: nextSettings,
      ipAddress: actor?.ipAddress ?? null,
      userAgent: actor?.userAgent ?? null,
      traceId: actor?.traceId ?? null,
    });

    return nextSettings;
  }

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key } });
    if (!row) {
      return fallback;
    }
    return row.value as T;
  }

  async setSettingIfMissing(
    key: string,
    category: string,
    value: unknown,
    description?: string,
  ): Promise<boolean> {
    const existing = await this.prisma.systemSetting.findUnique({ where: { key } });
    if (existing) {
      return false;
    }
    await this.prisma.systemSetting.upsert({
      where: { key },
      create: {
        key,
        category,
        description: description ?? null,
        value: value as Prisma.InputJsonValue,
      },
      update: {},
    });
    return true;
  }
}
