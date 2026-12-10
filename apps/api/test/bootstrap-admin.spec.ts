import { UserAccountStatus } from '@prisma/client';
import { UserRole } from '@smart-fleet/shared/enums';
import { describe, expect, it, vi } from 'vitest';
import { validateEnv } from '../src/config/env';
import { AdminBootstrapStartupService } from '../src/modules/auth/admin-bootstrap.service';
import { PasswordService } from '../src/modules/auth/password.service';
import type { PrismaService } from '../src/modules/prisma/prisma.service';
import type { RbacService } from '../src/modules/rbac/rbac.service';
import type { SettingsService } from '../src/modules/settings/settings.service';
import {
  generateSecureBootstrapPassword,
  parseBootstrapAdminArgs,
  runAdminBootstrap,
  type AdminBootstrapDeps,
} from '../src/scripts/bootstrap-admin';

interface StoredUser {
  id: string;
  phone: string;
  email: string | null;
  passwordHash: string;
  fullName: string;
  primaryRole: UserRole;
  status: UserAccountStatus;
  preferredLocale: string;
  phoneVerifiedAt: Date | null;
  emailVerifiedAt: Date | null;
}

function createInMemoryBootstrapDeps(initialUsers: StoredUser[] = []): {
  deps: AdminBootstrapDeps;
  users: StoredUser[];
  roleAssignments: Array<{ userId: string; roleId: string }>;
  auditEntries: Array<Record<string, unknown>>;
} {
  const users = [...initialUsers];
  const roleAssignments: Array<{ userId: string; roleId: string }> = [];
  const auditEntries: Array<Record<string, unknown>> = [];
  const passwordService = new PasswordService();

  const prismaMock = {
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      return fn(prismaMock);
    },
    role: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
        where.key === UserRole.ADMIN
          ? { id: 'role-admin-uuid', key: UserRole.ADMIN, baseRole: UserRole.ADMIN }
          : null,
      ),
    },
    user: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        if ('OR' in where && Array.isArray(where.OR)) {
          for (const cond of where.OR as Array<{ phone?: string; email?: string }>) {
            const match = users.find(
              (u) =>
                (cond.phone !== undefined && u.phone === cond.phone) ||
                (cond.email !== undefined && u.email === cond.email),
            );
            if (match) return match;
          }
          return null;
        }
        if (where.primaryRole === UserRole.ADMIN) {
          return users.find((u) => u.primaryRole === UserRole.ADMIN) ?? null;
        }
        return null;
      }),
      create: vi.fn(async ({ data }: { data: Omit<StoredUser, 'id'> }) => {
        const created: StoredUser = {
          id: `user-${users.length + 1}`,
          phone: data.phone,
          email: data.email,
          passwordHash: data.passwordHash,
          fullName: data.fullName,
          primaryRole: data.primaryRole,
          status: data.status,
          preferredLocale: data.preferredLocale,
          phoneVerifiedAt: data.phoneVerifiedAt,
          emailVerifiedAt: data.emailVerifiedAt,
        };
        users.push(created);
        return created;
      }),
    },
    userRoleAssignment: {
      create: vi.fn(async ({ data }: { data: { userId: string; roleId: string } }) => {
        roleAssignments.push({ userId: data.userId, roleId: data.roleId });
        return data;
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        auditEntries.push(data);
        return data;
      }),
    },
  };

  return {
    deps: {
      prisma: prismaMock as unknown as AdminBootstrapDeps['prisma'],
      passwordService,
      ensureRbacSeeded: vi.fn(async () => undefined),
      ensureSettingsSeeded: vi.fn(async () => undefined),
    },
    users,
    roleAssignments,
    auditEntries,
  };
}

describe('bootstrap-admin CLI & service', () => {
  it('parses CLI flags without exposing or hardcoding default passwords', () => {
    const parsed = parseBootstrapAdminArgs(
      ['--phone', '01012345678', '--email', 'Admin@HighSpeed.EG', '--name', 'مدير التشغيل', '--generate-password'],
      {},
    );
    expect(parsed.phone).toBe('01012345678');
    expect(parsed.email).toBe('Admin@HighSpeed.EG');
    expect(parsed.fullName).toBe('مدير التشغيل');
    expect(parsed.generatePassword).toBe(true);
    expect(parsed.password).toBeUndefined();
    expect(parsed.allowAdditional).toBe(false);
  });

  it('rejects missing password unless --generate-password is explicitly set', async () => {
    const { deps } = createInMemoryBootstrapDeps();
    await expect(
      runAdminBootstrap(
        {
          phone: '01012345678',
          email: 'admin@highspeed.eg',
          fullName: 'مدير النظام',
          generatePassword: false,
        },
        deps,
      ),
    ).rejects.toThrow(/ADMIN_BOOTSTRAP_PASSWORD|--generate-password/);
  });

  it('creates an active ADMIN user with normalized Egyptian phone, scrypt password hash, role assignment, and redacted audit log', async () => {
    const { deps, users, roleAssignments, auditEntries } = createInMemoryBootstrapDeps();

    const result = await runAdminBootstrap(
      {
        phone: '01012345678',
        email: 'OpsAdmin@HighSpeed.EG',
        fullName: 'مدير العمليات',
        password: 'StrongAdminPassword_2026!',
        generatePassword: false,
      },
      deps,
    );

    expect(result.status).toBe('created');
    expect(result.phone).toBe('+201012345678');
    expect(result.email).toBe('opsadmin@highspeed.eg');
    expect(result.generatedPassword).toBeNull();
    expect(users).toHaveLength(1);
    expect(users[0]?.primaryRole).toBe(UserRole.ADMIN);
    expect(users[0]?.status).toBe(UserAccountStatus.ACTIVE);
    expect(users[0]?.passwordHash).toMatch(/^scrypt\$v=1\$/);

    const verifies = await deps.passwordService.verifyPassword(
      'StrongAdminPassword_2026!',
      users[0]!.passwordHash,
    );
    expect(verifies).toBe(true);
    expect(roleAssignments).toEqual([{ userId: users[0]!.id, roleId: 'role-admin-uuid' }]);
    expect(auditEntries).toHaveLength(1);
    expect(JSON.stringify(auditEntries[0])).not.toContain('StrongAdminPassword_2026!');
  });

  it('generates a strong cryptographic one-time password when --generate-password is used', async () => {
    const { deps, users } = createInMemoryBootstrapDeps();
    const p1 = generateSecureBootstrapPassword();
    const p2 = generateSecureBootstrapPassword();
    expect(p1).not.toBe(p2);
    expect(p1.length).toBeGreaterThanOrEqual(20);

    const result = await runAdminBootstrap(
      {
        phone: '01122334455',
        fullName: 'المدير الأول',
        generatePassword: true,
      },
      deps,
    );

    expect(result.status).toBe('created');
    expect(result.generatedPassword).toBeTruthy();
    expect(result.generatedPassword!.length).toBeGreaterThanOrEqual(20);
    const ok = await deps.passwordService.verifyPassword(
      result.generatedPassword!,
      users[0]!.passwordHash,
    );
    expect(ok).toBe(true);
  });

  it('refuses to overwrite existing users on duplicate phone/email and safely skips when an ADMIN exists unless --allow-additional', async () => {
    const { deps, users } = createInMemoryBootstrapDeps([
      {
        id: 'existing-admin-1',
        phone: '+201000000001',
        email: 'admin@highspeed.eg',
        passwordHash: 'scrypt$v=1$N=16384$r=8$p=1$aaa$bbb',
        fullName: 'مدير حالي',
        primaryRole: UserRole.ADMIN,
        status: UserAccountStatus.ACTIVE,
        preferredLocale: 'ar',
        phoneVerifiedAt: new Date(),
        emailVerifiedAt: new Date(),
      },
    ]);

    // 1. Default idempotent skip when any ADMIN already exists
    const skipped = await runAdminBootstrap(
      {
        phone: '01099999999',
        fullName: 'مدير ثان',
        password: 'AnotherStrongPassword_2026!',
        generatePassword: false,
      },
      deps,
    );
    expect(skipped.status).toBe('skipped_existing_admin');
    expect(users).toHaveLength(1);

    // 2. Duplicate phone/email rejected even with --allow-additional
    await expect(
      runAdminBootstrap(
        {
          phone: '01000000001',
          fullName: 'مكرر',
          password: 'AnotherStrongPassword_2026!',
          generatePassword: false,
          allowAdditional: true,
        },
        deps,
      ),
    ).rejects.toThrow(/already exists/i);

    // 3. Explicit --allow-additional creates a second unique ADMIN safely
    const second = await runAdminBootstrap(
      {
        phone: '01099999999',
        email: 'ops2@highspeed.eg',
        fullName: 'مدير ثان',
        password: 'AnotherStrongPassword_2026!',
        generatePassword: false,
        allowAdditional: true,
      },
      deps,
    );
    expect(second.status).toBe('created');
    expect(users).toHaveLength(2);
  });

  it('enforces stricter >= 12 character password length in production mode', async () => {
    const { deps } = createInMemoryBootstrapDeps();
    await expect(
      runAdminBootstrap(
        {
          phone: '01012345678',
          fullName: 'مدير',
          password: 'ShortPass1',
          generatePassword: false,
          nodeEnv: 'production',
        },
        deps,
      ),
    ).rejects.toThrow(/12/);
  });

  it('auto-provisions initial ADMIN on startup once when ADMIN_BOOTSTRAP_* env vars are configured and skips on subsequent boots', async () => {
    const { deps, users } = createInMemoryBootstrapDeps();
    const configServiceMock = {
      get: vi.fn((key: string) => {
        const values: Record<string, unknown> = {
          nodeEnv: 'production',
          skipDbConnectOnBoot: false,
          adminBootstrapPhone: '01012345678',
          adminBootstrapEmail: 'admin@highspeed.eg',
          adminBootstrapFullName: 'مدير النظام',
          adminBootstrapPassword: 'CoolifyProdPassword_2026!',
        };
        return values[key];
      }),
    };

    const startupService = new AdminBootstrapStartupService(
      deps.prisma as unknown as PrismaService,
      deps.passwordService,
      { ensureCatalogSeeded: deps.ensureRbacSeeded } as unknown as RbacService,
      { ensureDefaultsIfMissing: deps.ensureSettingsSeeded } as unknown as SettingsService,
      configServiceMock as never,
    );

    await startupService.onModuleInit();
    expect(users).toHaveLength(1);
    expect(users[0]?.primaryRole).toBe(UserRole.ADMIN);
    expect(users[0]?.phone).toBe('+201012345678');

    // Subsequent Coolify redeploy/restart skips cleanly without overwriting or duplicating
    await startupService.onModuleInit();
    expect(users).toHaveLength(1);
  });

  it('validates ADMIN_BOOTSTRAP_* pairs and rejects weak or placeholder passwords in production env validation', () => {
    const validProdBase = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://prod_u:strong_pass_12345@postgres:5432/smart_fleet_prod',
      REDIS_URL: 'redis://:strong_redis_pass_12345@redis:6379',
      CORS_ORIGINS: 'https://fleet.example.com',
      GPS_PROVIDER: 'itrack',
      JWT_ACCESS_SECRET: 'a_very_strong_32_byte_plus_access_secret_key_01',
      JWT_REFRESH_SECRET: 'a_very_strong_32_byte_plus_refresh_secret_key_02',
    };

    expect(() =>
      validateEnv({
        ...validProdBase,
        ADMIN_BOOTSTRAP_PHONE: '01012345678',
        ADMIN_BOOTSTRAP_PASSWORD: 'CHANGE_ME_ADMIN_PASS',
      }),
    ).toThrow(/ADMIN_BOOTSTRAP_PASSWORD/);

    expect(() =>
      validateEnv({
        ...validProdBase,
        ADMIN_BOOTSTRAP_PHONE: '01012345678',
        ADMIN_BOOTSTRAP_PASSWORD: 'short123',
      }),
    ).toThrow(/12/);

    expect(() =>
      validateEnv({
        ...validProdBase,
        ADMIN_BOOTSTRAP_PHONE: '01012345678',
      }),
    ).toThrow(/ADMIN_BOOTSTRAP_PASSWORD/);

    const parsedValid = validateEnv({
      ...validProdBase,
      ADMIN_BOOTSTRAP_PHONE: '+201012345678',
      ADMIN_BOOTSTRAP_EMAIL: 'ops@highspeed.eg',
      ADMIN_BOOTSTRAP_PASSWORD: 'CoolifyStrongPassword_987!',
    });
    expect(parsedValid.adminBootstrapPhone).toBe('+201012345678');
    expect(parsedValid.adminBootstrapEmail).toBe('ops@highspeed.eg');
  });
});
