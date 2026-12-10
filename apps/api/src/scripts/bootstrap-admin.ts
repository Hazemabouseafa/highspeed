import { randomBytes } from 'node:crypto';
import { PrismaClient, UserAccountStatus, type Prisma } from '@prisma/client';
import { UserRole } from '@smart-fleet/shared/enums';
import { egyptPhoneSchema } from '@smart-fleet/shared/schemas/booking';
import { z } from 'zod';
import { AuditService } from '../modules/audit/audit.service';
import { PasswordService } from '../modules/auth/password.service';
import type { PrismaService } from '../modules/prisma/prisma.service';
import { RbacService } from '../modules/rbac/rbac.service';
import { SettingsService } from '../modules/settings/settings.service';

export type AdminBootstrapPrismaTx = Pick<
  PrismaClient,
  'role' | 'user' | 'userRoleAssignment' | 'auditLog'
>;

export interface AdminBootstrapPrismaClient extends AdminBootstrapPrismaTx {
  $transaction<T>(fn: (tx: AdminBootstrapPrismaTx) => Promise<T>): Promise<T>;
}

export interface BootstrapAdminOptions {
  phone?: string;
  email?: string;
  fullName?: string;
  password?: string;
  generatePassword: boolean;
  allowAdditional?: boolean;
  help?: boolean;
  nodeEnv?: string;
}

export interface AdminBootstrapResult {
  status: 'created' | 'skipped_existing_admin';
  userId: string;
  phone: string;
  email: string | null;
  fullName: string;
  generatedPassword: string | null;
}

export interface AdminBootstrapDeps {
  prisma: AdminBootstrapPrismaClient;
  passwordService: PasswordService;
  ensureRbacSeeded: () => Promise<void>;
  ensureSettingsSeeded: () => Promise<void>;
}

const PASSWORD_CHARSET =
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*';

/**
 * Generates a 24-character cryptographic random password for initial operator setup.
 */
export function generateSecureBootstrapPassword(length = 24): string {
  const safeLength = Math.max(16, length);
  const bytes = randomBytes(safeLength * 2);
  let output = '';
  for (let i = 0; i < bytes.length && output.length < safeLength; i += 1) {
    const byte = bytes[i];
    if (byte === undefined) continue;
    output += PASSWORD_CHARSET[byte % PASSWORD_CHARSET.length];
  }
  return output;
}

export function parseBootstrapAdminArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): BootstrapAdminOptions {
  let phone = env.ADMIN_BOOTSTRAP_PHONE?.trim() || undefined;
  let email = env.ADMIN_BOOTSTRAP_EMAIL?.trim() || undefined;
  let fullName = env.ADMIN_BOOTSTRAP_FULL_NAME?.trim() || 'مدير النظام';
  let password = env.ADMIN_BOOTSTRAP_PASSWORD || undefined;
  let generatePassword = false;
  let allowAdditional = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;

    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--generate-password') {
      generatePassword = true;
    } else if (arg === '--allow-additional') {
      allowAdditional = true;
    } else if (arg === '--phone' && argv[i + 1]) {
      phone = argv[++i]?.trim();
    } else if (arg.startsWith('--phone=')) {
      phone = arg.slice('--phone='.length).trim();
    } else if (arg === '--email' && argv[i + 1]) {
      email = argv[++i]?.trim();
    } else if (arg.startsWith('--email=')) {
      email = arg.slice('--email='.length).trim();
    } else if (arg === '--name' && argv[i + 1]) {
      fullName = argv[++i]?.trim() || fullName;
    } else if (arg.startsWith('--name=')) {
      fullName = arg.slice('--name='.length).trim() || fullName;
    } else if (arg === '--password' && argv[i + 1]) {
      password = argv[++i];
    } else if (arg.startsWith('--password=')) {
      password = arg.slice('--password='.length);
    }
  }

  return {
    phone,
    email,
    fullName,
    password,
    generatePassword,
    allowAdditional,
    help,
    nodeEnv: env.NODE_ENV,
  };
}

export async function runAdminBootstrap(
  options: BootstrapAdminOptions,
  deps: AdminBootstrapDeps,
): Promise<AdminBootstrapResult> {
  const normalizedPhone = egyptPhoneSchema.parse(options.phone ?? '');
  const normalizedEmail = options.email
    ? z.string().trim().toLowerCase().email('يرجى إدخال بريد إلكتروني صحيح').max(255).parse(options.email)
    : null;
  const fullName = z.string().trim().min(2, 'اسم المدير يجب ألا يقل عن حرفين').max(160).parse(options.fullName ?? 'مدير النظام');

  let plainPassword: string;
  let generatedPassword: string | null = null;

  if (options.password && options.password.length > 0) {
    plainPassword = options.password;
  } else if (options.generatePassword) {
    plainPassword = generateSecureBootstrapPassword(24);
    generatedPassword = plainPassword;
  } else {
    throw new Error(
      'Missing admin password: set ADMIN_BOOTSTRAP_PASSWORD / --password or pass --generate-password',
    );
  }

  const minPasswordLen = options.nodeEnv === 'production' ? 12 : 8;
  if (plainPassword.length < minPasswordLen || plainPassword.length > 128) {
    throw new Error(
      `Admin password length must be between ${minPasswordLen} and 128 characters`,
    );
  }

  await deps.ensureRbacSeeded();
  await deps.ensureSettingsSeeded();

  const passwordHash = await deps.passwordService.hashPassword(plainPassword);

  return deps.prisma.$transaction(async (tx) => {

    const existingDuplicate = await tx.user.findFirst({
      where: {
        OR: [
          { phone: normalizedPhone },
          ...(normalizedEmail ? [{ email: normalizedEmail }] : []),
        ],
      },
      select: { id: true, phone: true, email: true, primaryRole: true },
    });

    if (existingDuplicate) {
      if (existingDuplicate.primaryRole === UserRole.ADMIN && !options.allowAdditional) {
        return {
          status: 'skipped_existing_admin',
          userId: existingDuplicate.id,
          phone: existingDuplicate.phone,
          email: existingDuplicate.email,
          fullName,
          generatedPassword: null,
        };
      }
      throw new Error(
        `A user already exists with matching phone or email (${existingDuplicate.phone}); refusing destructive overwrite`,
      );
    }

    if (!options.allowAdditional) {
      const existingAdmin = await tx.user.findFirst({
        where: { primaryRole: UserRole.ADMIN },
        select: { id: true, phone: true, email: true, fullName: true },
      });
      if (existingAdmin) {
        return {
          status: 'skipped_existing_admin',
          userId: existingAdmin.id,
          phone: existingAdmin.phone,
          email: existingAdmin.email,
          fullName: existingAdmin.fullName,
          generatedPassword: null,
        };
      }
    }

    const adminRole = await tx.role.findUnique({
      where: { key: UserRole.ADMIN },
      select: { id: true },
    });
    if (!adminRole) {
      throw new Error('System ADMIN role was not seeded');
    }

    const nowUtc = new Date();
    const createdUser = await tx.user.create({
      data: {
        phone: normalizedPhone,
        email: normalizedEmail,
        passwordHash,
        fullName,
        primaryRole: UserRole.ADMIN,
        status: UserAccountStatus.ACTIVE,
        preferredLocale: 'ar',
        phoneVerifiedAt: nowUtc,
        emailVerifiedAt: normalizedEmail ? nowUtc : null,
      },
    });

    await tx.userRoleAssignment.create({
      data: {
        userId: createdUser.id,
        roleId: adminRole.id,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: createdUser.id,
        actorRole: UserRole.ADMIN,
        action: 'ADMIN_USER_BOOTSTRAPPED',
        entityType: 'User',
        entityId: createdUser.id,
        afterState: {
          phone: createdUser.phone,
          email: createdUser.email,
          fullName: createdUser.fullName,
          primaryRole: createdUser.primaryRole,
          status: createdUser.status,
        } satisfies Prisma.InputJsonObject,
      },
    });

    return {
      status: 'created',
      userId: createdUser.id,
      phone: createdUser.phone,
      email: createdUser.email,
      fullName: createdUser.fullName,
      generatedPassword,
    };
  });
}

function printUsage(): void {
  process.stdout.write(
    `${[
      'High Speed Transportation — Safe Initial Admin Bootstrap',
      '',
      'Usage:',
      '  node dist/scripts/bootstrap-admin.js --phone +2010XXXXXXXX [--email admin@domain.com] [--name "مدير النظام"] (--password <secret> | --generate-password) [--allow-additional]',
      '',
      'Environment variables (optional alternative to flags):',
      '  ADMIN_BOOTSTRAP_PHONE      Egyptian mobile (+201XXXXXXXXX or 01XXXXXXXXX)',
      '  ADMIN_BOOTSTRAP_EMAIL      Optional administrator email',
      '  ADMIN_BOOTSTRAP_FULL_NAME  Optional display name (default: مدير النظام)',
      '  ADMIN_BOOTSTRAP_PASSWORD   Password (>= 12 chars in production, >= 8 in dev)',
    ].join('\n')}\n`,
  );
}

async function main(): Promise<void> {
  const options = parseBootstrapAdminArgs(process.argv.slice(2), process.env);
  if (options.help) {
    printUsage();
    return;
  }

  const prisma = new PrismaClient();
  const prismaAsService = prisma as unknown as PrismaService;
  const passwordService = new PasswordService();
  const auditService = new AuditService(prismaAsService);
  const rbacService = new RbacService(prismaAsService, auditService);
  const settingsService = new SettingsService(prismaAsService, auditService);

  try {
    await prisma.$connect();
    const result = await runAdminBootstrap(options, {
      prisma: prisma as unknown as AdminBootstrapPrismaClient,
      passwordService,
      ensureRbacSeeded: () => rbacService.ensureCatalogSeeded(),
      ensureSettingsSeeded: () => settingsService.ensureDefaultsIfMissing(),
    });

    if (result.status === 'skipped_existing_admin') {
      process.stdout.write(
        `${JSON.stringify({
          status: 'skipped_existing_admin',
          message: 'An ADMIN account already exists; no existing data was modified.',
          userId: result.userId,
          phone: result.phone,
          email: result.email,
        })}\n`,
      );
      return;
    }

    process.stdout.write(
      `${JSON.stringify({
        status: 'created',
        userId: result.userId,
        phone: result.phone,
        email: result.email,
        fullName: result.fullName,
        ...(result.generatedPassword ? { oneTimeGeneratedPassword: result.generatedPassword } : {}),
      })}\n`,
    );
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}

const isDirectExecution =
  typeof require !== 'undefined' &&
  typeof module !== 'undefined' &&
  require.main === module;

if (isDirectExecution) {
  void main().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[admin-bootstrap] Failed: ${message}`);
    process.exit(1);
  });
}
