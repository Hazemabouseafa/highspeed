import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  type INestApplication,
  Logger,
  Post,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { UserRole } from '@smart-fleet/shared/enums';
import request from 'supertest';
import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureApp } from '../src/bootstrap';
import {
  RequestContext,
  type RequestContextData,
} from '../src/common/decorators/request-context.decorator';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { ZodValidationPipe } from '../src/common/pipes/zod-validation.pipe';
import { AuditModule } from '../src/modules/audit/audit.module';
import { AuditService } from '../src/modules/audit/audit.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import {
  COMPANY_BRAND_AND_POLICY_KEY,
  SettingsService,
} from '../src/modules/settings/settings.service';
import { SettingsModule } from '../src/modules/settings/settings.module';

const testDtoSchema = z.object({
  companyName: z.string().min(2),
});

@Controller('test-security')
class TestSecurityController {
  @Get('boom')
  throwSensitiveError(): never {
    throw new Error(
      'ECONNREFUSED postgresql://fleet:super_secret_pg_pass@127.0.0.1:5432/smart_fleet ITRACK_API_KEY=live_itrack_999 SELECT * FROM users',
    );
  }

  @Get('http-bad')
  throwBadRequest(): never {
    throw new BadRequestException({
      errorCode: 'TEST_BAD_INPUT',
      message: 'بيانات غير صحيحة',
    });
  }

  @Get('http-string')
  throwStringBadRequest(): never {
    throw new HttpException(
      'Invalid callback https://user:topsecret@pay.example.com/hook?token=tok123',
      HttpStatus.BAD_REQUEST,
    );
  }

  @Get('http-null')
  throwNullHttpException(): never {
    throw new HttpException(null as unknown as string, HttpStatus.BAD_REQUEST);
  }

  @Post('validate')
  validateBody(@Body(new ZodValidationPipe(testDtoSchema)) body: { companyName: string }) {
    return body;
  }

  @Get('context')
  readContext(@RequestContext() ctx: RequestContextData): RequestContextData {
    return ctx;
  }
}

describe('SettingsService, AuditService, ZodValidationPipe & AllExceptionsFilter', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  function createMockPrisma(initialRow: { key: string; value: Record<string, unknown> } | null = null) {
    let storedSetting: {
      id: string;
      key: string;
      value: Record<string, unknown>;
      category: string;
      description: string | null;
      updatedByUserId: string | null;
    } | null = initialRow
      ? {
          id: '11111111-1111-4111-8111-111111111111',
          key: initialRow.key,
          value: initialRow.value,
          category: 'company',
          description: null,
          updatedByUserId: null,
        }
      : null;

    const auditCreate = vi.fn().mockImplementation(async ({ data }) => ({
      id: '22222222-2222-4222-8222-222222222222',
      createdAt: new Date('2026-12-08T10:00:00.000Z'),
      ...data,
    }));

    const findUnique = vi.fn().mockImplementation(async ({ where }) => {
      if (storedSetting && storedSetting.key === where.key) {
        return storedSetting;
      }
      return null;
    });

    const create = vi.fn().mockImplementation(async ({ data }) => {
      storedSetting = {
        id: '11111111-1111-4111-8111-111111111111',
        key: data.key,
        value: data.value,
        category: data.category,
        description: data.description ?? null,
        updatedByUserId: data.updatedByUserId ?? null,
      };
      return storedSetting;
    });

    const upsert = vi.fn().mockImplementation(async ({ where, create: createData, update }) => {
      if (storedSetting && storedSetting.key === where.key) {
        if (Object.keys(update).length > 0) {
          storedSetting = {
            ...storedSetting,
            ...update,
          };
        }
        return storedSetting;
      }
      storedSetting = {
        id: '11111111-1111-4111-8111-111111111111',
        key: createData.key,
        value: createData.value,
        category: createData.category,
        description: createData.description ?? null,
        updatedByUserId: createData.updatedByUserId ?? null,
      };
      return storedSetting;
    });

    return {
      prisma: {
        systemSetting: { findUnique, create, upsert },
        auditLog: { create: auditCreate },
      },
      auditCreate,
      upsert,
    };
  }

  it('returns Egypt/EGP/Africa/Cairo defaults when DB has no SystemSetting row yet', async () => {
    const { prisma } = createMockPrisma(null);
    const moduleRef = await Test.createTestingModule({
      imports: [AuditModule, SettingsModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    const settingsService = moduleRef.get(SettingsService);
    const publicSettings = await settingsService.getPublicSettings();

    expect(publicSettings.currency).toBe('EGP');
    expect(publicSettings.timezone).toBe('Africa/Cairo');
    expect(publicSettings.defaultLocale).toBe('ar');
    expect(publicSettings.holdTtlSeconds).toBe(600);
    expect(publicSettings.cancellationCutoffMinutes).toBe(60);
    expect(publicSettings.companyName.length).toBeGreaterThanOrEqual(2);
  });

  it('never overwrites admin-edited DB settings during non-destructive bootstrap', async () => {
    const { prisma } = createMockPrisma({
      key: COMPANY_BRAND_AND_POLICY_KEY,
      value: {
        companyName: 'النيل للنقل المميز',
        logoUrl: '/uploads/brand/nile.png',
        contactPhone: '+201012345678',
        contactEmail: 'support@nilefleet.eg',
        supportWhatsapp: '+201122334455',
        currency: 'EGP',
        timezone: 'Africa/Cairo',
        defaultLocale: 'ar',
        holdTtlSeconds: 900,
        cancellationCutoffMinutes: 90,
      },
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AuditModule, SettingsModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    const settingsService = moduleRef.get(SettingsService);
    await settingsService.ensureDefaultsIfMissing();
    const loaded = await settingsService.getCompanySettings();

    expect(loaded.companyName).toBe('النيل للنقل المميز');
    expect(loaded.holdTtlSeconds).toBe(900);
    expect(loaded.cancellationCutoffMinutes).toBe(90);
    expect(loaded.contactPhone).toBe('+201012345678');
  });

  it('upserts partial company settings cleanly and records an AuditLog entry', async () => {
    const { prisma, auditCreate } = createMockPrisma(null);
    const moduleRef = await Test.createTestingModule({
      imports: [AuditModule, SettingsModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    const settingsService = moduleRef.get(SettingsService);
    const updated = await settingsService.upsertCompanySettings(
      {
        companyName: 'رويال فليت مصر',
        contactPhone: '01099887766',
        holdTtlSeconds: 720,
      },
      {
        userId: '33333333-3333-4333-8333-333333333333',
        actorRole: UserRole.ADMIN,
        ipAddress: '197.55.10.20',
        traceId: 'trace-settings-1',
      },
    );

    expect(updated.companyName).toBe('رويال فليت مصر');
    expect(updated.contactPhone).toBe('+201099887766');
    expect(updated.currency).toBe('EGP');
    expect(updated.timezone).toBe('Africa/Cairo');
    expect(updated.holdTtlSeconds).toBe(720);

    expect(auditCreate).toHaveBeenCalledTimes(1);
    const auditCall = auditCreate.mock.calls[0]?.[0];
    expect(auditCall?.data.action).toBe('SYSTEM_SETTINGS_UPDATED');
    expect(auditCall?.data.entityType).toBe('SystemSetting');
    expect(auditCall?.data.actorRole).toBe(UserRole.ADMIN);
  });

  it('GET /api/v1/settings/public exposes zero secrets and no unauthenticated PATCH endpoint exists', async () => {
    const { prisma } = createMockPrisma({
      key: COMPANY_BRAND_AND_POLICY_KEY,
      value: {
        companyName: 'أسطول القاهرة الذكي',
        currency: 'EGP',
        timezone: 'Africa/Cairo',
        holdTtlSeconds: 600,
        cancellationCutoffMinutes: 60,
        apiKey: 'SHOULD_NEVER_BE_RETURNED',
        secret: 'TOP_SECRET',
      },
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AuditModule, SettingsModule],
      controllers: [TestSecurityController],
      providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const publicRes = await request(app.getHttpServer())
      .get('/api/v1/settings/public')
      .expect(200);

    expect(publicRes.body).toEqual({
      companyName: 'أسطول القاهرة الذكي',
      logoUrl: null,
      contactPhone: null,
      contactEmail: null,
      supportWhatsapp: null,
      currency: 'EGP',
      timezone: 'Africa/Cairo',
      defaultLocale: 'ar',
      holdTtlSeconds: 600,
      cancellationCutoffMinutes: 60,
    });
    expect(JSON.stringify(publicRes.body)).not.toContain('SHOULD_NEVER_BE_RETURNED');
    expect(JSON.stringify(publicRes.body)).not.toContain('TOP_SECRET');

    await request(app.getHttpServer())
      .patch('/api/v1/settings')
      .send({ companyName: 'Hacked' })
      .expect(404);
    await request(app.getHttpServer())
      .patch('/api/v1/settings/public')
      .send({ companyName: 'Hacked' })
      .expect(404);
  });

  it('AuditService recursively redacts password, passwordHash, token, secret, apiKey, and refreshToken as [REDACTED]', async () => {
    const { prisma, auditCreate } = createMockPrisma(null);
    const moduleRef = await Test.createTestingModule({
      imports: [AuditModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    const auditService = moduleRef.get(AuditService);
    await auditService.record({
      actorUserId: '33333333-3333-4333-8333-333333333333',
      actorRole: UserRole.ADMIN,
      action: 'AUTH_SESSION_ROTATED',
      entityType: 'User',
      entityId: '33333333-3333-4333-8333-333333333333',
      beforeState: {
        email: 'admin@smartfleet.eg',
        passwordHash: '$argon2id$v=19$secret',
        nested: {
          apiKey: 'itrack-live-key',
          refreshToken: 'rt-old-123',
        },
      },
      afterState: {
        password: 'PlainPassword123!',
        token: 'jwt-access-token',
        webhookSecret: 'whsec_12345',
        status: 'ACTIVE',
      },
      ipAddress: '41.45.10.1',
      userAgent: 'Vitest/4.1',
      traceId: 'trace-audit-1',
    });

    expect(auditCreate).toHaveBeenCalledTimes(1);
    const recorded = auditCreate.mock.calls[0]?.[0]?.data;
    expect(recorded.beforeState).toEqual({
      email: 'admin@smartfleet.eg',
      passwordHash: '[REDACTED]',
      nested: {
        apiKey: '[REDACTED]',
        refreshToken: '[REDACTED]',
      },
    });
    expect(recorded.afterState).toEqual({
      password: '[REDACTED]',
      token: '[REDACTED]',
      webhookSecret: '[REDACTED]',
      status: 'ACTIVE',
    });
  });

  it('redacts credentialed URLs, Basic/Bearer auth, cookies, quoted env vars, PAYMENT_* secrets, and query tokens inside strings', async () => {
    const { prisma, auditCreate } = createMockPrisma(null);
    const moduleRef = await Test.createTestingModule({
      imports: [AuditModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    const auditService = moduleRef.get(AuditService);
    await auditService.record({
      action: 'INTEGRATION_ERROR_CAPTURED',
      entityType: 'SystemSetting',
      entityId: 'company.brand_and_policy',
      afterState: {
        httpsCreds: 'https://ops:SuperSecretPass@api.itrack.example.com/v1',
        basicHeader: 'Basic dXNlcjpzZWNyZXQ=',
        authHeader: 'authorization: Bearer jwt.token.value',
        cookieLine: 'cookie: sid=secret_cookie_123; Path=/',
        quotedKey: 'ITRACK_API_KEY="my quoted secret"',
        paymentVar: 'PAYMENT_GATEWAY_SECRET=pay_live_98765',
        queryUrl: 'https://fleet.example.com/return?token=abc_secret&api_key=key99&page=1',
      },
    });

    const afterState = auditCreate.mock.calls[0]?.[0]?.data.afterState as Record<string, string>;
    expect(afterState.httpsCreds).not.toContain('SuperSecretPass');
    expect(afterState.basicHeader).toBe('Basic [REDACTED]');
    expect(afterState.authHeader).not.toContain('jwt.token.value');
    expect(afterState.cookieLine).not.toContain('secret_cookie_123');
    expect(afterState.quotedKey).not.toContain('my quoted secret');
    expect(afterState.paymentVar).not.toContain('pay_live_98765');
    expect(afterState.queryUrl).toBe(
      'https://fleet.example.com/return?token=[REDACTED]&api_key=[REDACTED]&page=1',
    );
  });

  it('preserves customized SettingsService fields when patch contains explicit undefined keys and on partial corrupted DB rows', async () => {
    const prevLocale = process.env.DEFAULT_LOCALE;
    process.env.DEFAULT_LOCALE = 'en';

    try {
      const { prisma } = createMockPrisma({
        key: COMPANY_BRAND_AND_POLICY_KEY,
        value: {
          companyName: 'شركة الدلتا المخصصة',
          currency: 'USD',
          timezone: 'Africa/Cairo',
          defaultLocale: 'ar',
          holdTtlSeconds: 1200,
          cancellationCutoffMinutes: 180,
          contactEmail: '', // invalid empty legacy string — must NOT reset valid fields!
        },
      });

      const moduleRef = await Test.createTestingModule({
        imports: [AuditModule, SettingsModule],
      })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .compile();

      const settingsService = moduleRef.get(SettingsService);
      const loaded = await settingsService.getCompanySettings();
      expect(loaded.companyName).toBe('شركة الدلتا المخصصة');
      expect(loaded.currency).toBe('USD');
      expect(loaded.holdTtlSeconds).toBe(1200);
      expect(loaded.cancellationCutoffMinutes).toBe(180);
      expect(loaded.defaultLocale).toBe('ar');
      expect(loaded.contactEmail).toBeNull();

      const updated = await settingsService.upsertCompanySettings({
        companyName: 'شركة الدلتا المحدثة',
        holdTtlSeconds: undefined,
        currency: undefined,
        timezone: undefined,
      });

      expect(updated.companyName).toBe('شركة الدلتا المحدثة');
      expect(updated.currency).toBe('USD');
      expect(updated.holdTtlSeconds).toBe(1200);
      expect(updated.cancellationCutoffMinutes).toBe(180);
      expect(updated.defaultLocale).toBe('ar');
    } finally {
      if (prevLocale === undefined) {
        delete process.env.DEFAULT_LOCALE;
      } else {
        process.env.DEFAULT_LOCALE = prevLocale;
      }
    }
  });

  it('AllExceptionsFilter redacts SQL, stack traces, query tokens, and credentials silently while ZodValidationPipe formats 400 validation errors', async () => {
    const errorLogSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const { prisma } = createMockPrisma(null);
      const moduleRef = await Test.createTestingModule({
        imports: [AuditModule, SettingsModule],
        controllers: [TestSecurityController],
        providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
      })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .compile();

      app = moduleRef.createNestApplication();
      configureApp(app);
      await app.init();

      const boomRes = await request(app.getHttpServer())
        .get('/api/v1/test-security/boom?token=query_secret_555&page=1')
        .set('x-request-id', 'trace-err-42')
        .expect(500);

      expect(boomRes.body).toMatchObject({
        statusCode: 500,
        errorCode: 'INTERNAL_SERVER_ERROR',
        traceId: 'trace-err-42',
      });
      expect(typeof boomRes.body.timestamp).toBe('string');
      const serialized = JSON.stringify(boomRes.body);
      expect(serialized).not.toContain('super_secret_pg_pass');
      expect(serialized).not.toContain('live_itrack_999');
      expect(serialized).not.toContain('ITRACK_API_KEY');
      expect(serialized).not.toContain('SELECT * FROM users');
      expect(serialized).not.toContain('postgresql://');

      expect(errorLogSpy).toHaveBeenCalledTimes(1);
      const logLine = String(errorLogSpy.mock.calls[0]?.[0] ?? '');
      const logStack = String(errorLogSpy.mock.calls[0]?.[1] ?? '');
      expect(logLine).toContain('[trace-err-42]');
      expect(logLine).not.toContain('query_secret_555');
      expect(logLine).not.toContain('super_secret_pg_pass');
      expect(logLine).not.toContain('live_itrack_999');
      expect(logStack).not.toContain('super_secret_pg_pass');

      const stringHttpRes = await request(app.getHttpServer())
        .get('/api/v1/test-security/http-string')
        .expect(400);
      expect(stringHttpRes.body.message).not.toContain('topsecret');
      expect(stringHttpRes.body.message).not.toContain('tok123');

      const nullHttpRes = await request(app.getHttpServer())
        .get('/api/v1/test-security/http-null')
        .expect(400);
      expect(nullHttpRes.body.statusCode).toBe(400);
      expect(nullHttpRes.body.errorCode).toBe('BAD_REQUEST');

      const badRes = await request(app.getHttpServer())
        .post('/api/v1/test-security/validate')
        .send({ companyName: 'A' })
        .expect(400);

      expect(badRes.body.statusCode).toBe(400);
      expect(badRes.body.errorCode).toBe('VALIDATION_ERROR');

      const ctxRes = await request(app.getHttpServer())
        .get('/api/v1/test-security/context')
        .set('x-forwarded-for', '197.55.10.20, 10.0.0.1')
        .set('user-agent', 'SmartFleetAgent/1.0')
        .set('x-request-id', 'trace-ctx-99')
        .expect(200);

      expect(ctxRes.body).toEqual({
        ipAddress: '197.55.10.20',
        userAgent: 'SmartFleetAgent/1.0',
        traceId: 'trace-ctx-99',
      });
    } finally {
      errorLogSpy.mockRestore();
    }
  });
});
