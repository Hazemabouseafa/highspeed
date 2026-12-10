import { randomUUID } from 'node:crypto';
import { ForbiddenException, Logger, type INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { UserRole } from '@smart-fleet/shared/enums';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { validateEnv } from '../src/config/env';
import { PasswordService } from '../src/modules/auth/password.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { OwnershipService } from '../src/modules/rbac/ownership.service';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLE_DEFINITIONS,
} from '../src/modules/rbac/rbac.constants';
import type { AuthenticatedUser } from '../src/modules/rbac/rbac.decorators';
import { RbacService } from '../src/modules/rbac/rbac.service';
import { RedisService } from '../src/modules/redis/redis.service';

interface MockUserRow {
  id: string;
  email: string | null;
  phone: string;
  passwordHash: string;
  fullName: string;
  primaryRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN';
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  preferredLocale: string;
  emailVerifiedAt: Date | null;
  phoneVerifiedAt: Date | null;
  lastLoginAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockDriverRow {
  id: string;
  userId: string;
  licenseNumber: string;
  licenseExpiryAt: Date;
  status: 'ACTIVE' | 'OFF_DUTY' | 'SUSPENDED' | 'ARCHIVED';
  isAvailableForFlexible: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockVehicleAssignmentRow {
  id: string;
  vehicleId: string;
  driverId: string;
  assignedAt: Date;
  unassignedAt: Date | null;
  isCurrent: boolean;
  notes: string | null;
  createdAt: Date;
}

interface MockSessionRow {
  id: string;
  userId: string;
  refreshTokenHash: string;
  tokenFamilyId: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBySessionId: string | null;
  createdAt: Date;
}

interface MockRoleRow {
  id: string;
  key: string;
  baseRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN';
  nameAr: string;
  nameEn: string;
  description: string | null;
  isSystem: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface MockPermissionRow {
  id: string;
  code: string;
  resource: string;
  action: string;
  description: string | null;
  createdAt: Date;
}

interface MockRolePermissionRow {
  id: string;
  roleId: string;
  permissionId: string;
  grantedAt: Date;
}

interface MockAuditLogRow {
  id: string;
  actorUserId: string | null;
  actorRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN' | null;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeState: unknown;
  afterState: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  traceId: string | null;
  createdAt: Date;
}

function extractCookieValue(setCookieHeaders: string[] | string | undefined, name: string): string | null {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  for (const header of list) {
    const [pair] = header.split(';');
    if (!pair) continue;
    const eqIndex = pair.indexOf('=');
    if (eqIndex === -1) continue;
    const cookieName = pair.slice(0, eqIndex).trim();
    if (cookieName === name) {
      return decodeURIComponent(pair.slice(eqIndex + 1));
    }
  }
  return null;
}

function extractRawCookieLine(setCookieHeaders: string[] | string | undefined, name: string): string | null {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  for (const header of list) {
    if (header.startsWith(`${name}=`)) {
      return header;
    }
  }
  return null;
}

function createInMemoryPrisma() {
  const users: MockUserRow[] = [];
  const drivers: MockDriverRow[] = [];
  const vehicleAssignments: MockVehicleAssignmentRow[] = [];
  const rowLocks: Array<{ table: string; id: string }> = [];
  const sessions: MockSessionRow[] = [];
  const roles: MockRoleRow[] = [];
  const permissions: MockPermissionRow[] = [];
  const rolePermissions: MockRolePermissionRow[] = [];
  const userRoleAssignments: Array<{ id: string; userId: string; roleId: string }> = [];
  const systemSettings: Array<{
    id: string;
    key: string;
    value: unknown;
    category: string;
    description: string | null;
    updatedByUserId: string | null;
    createdAt: Date;
    updatedAt: Date;
  }> = [];
  const auditLogs: MockAuditLogRow[] = [];

  for (const perm of PERMISSION_CATALOG) {
    permissions.push({
      id: randomUUID(),
      code: perm.code,
      resource: perm.resource,
      action: perm.action,
      description: perm.description,
      createdAt: new Date(),
    });
  }

  for (const roleDef of SYSTEM_ROLE_DEFINITIONS) {
    const roleId = randomUUID();
    roles.push({
      id: roleId,
      key: roleDef.key,
      baseRole: roleDef.baseRole,
      nameAr: roleDef.nameAr,
      nameEn: roleDef.nameEn,
      description: roleDef.description,
      isSystem: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    for (const permCode of DEFAULT_ROLE_PERMISSIONS[roleDef.baseRole]) {
      const perm = permissions.find((p) => p.code === permCode);
      if (perm) {
        rolePermissions.push({
          id: randomUUID(),
          roleId,
          permissionId: perm.id,
          grantedAt: new Date(),
        });
      }
    }
  }

  function hydrateUser(
    user: MockUserRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ) {
    const out: Record<string, unknown> = { ...user };
    const driverRelCfg = include?.driverProfile ?? select?.driverProfile;
    if (driverRelCfg) {
      const drv = drivers.find((d) => d.userId === user.id) ?? null;
      const dCfg =
        typeof driverRelCfg === 'object'
          ? (driverRelCfg as { select?: Record<string, unknown> })
          : undefined;
      out.driverProfile = drv
        ? dCfg?.select
          ? applySelect({ ...drv }, dCfg.select)
          : { id: drv.id, status: drv.status }
        : null;
    }
    return select ? applySelect(out, select) : out;
  }

  function applySelect<T extends Record<string, unknown>>(row: T, select?: Record<string, unknown>): T {
    if (!select) return { ...row };
    const picked: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(select)) {
      if (v === true) {
        picked[k] = row[k];
      } else if (v && typeof v === 'object' && row[k] && typeof row[k] === 'object') {
        picked[k] = applySelect(row[k] as Record<string, unknown>, (v as { select?: Record<string, unknown> }).select);
      } else if (v && typeof v === 'object') {
        picked[k] = row[k] ?? null;
      }
    }
    return picked as T;
  }

  function matchesWhereUser(u: MockUserRow, where: Record<string, unknown>): boolean {
    if (!where) return true;
    if (where.id && u.id !== where.id) return false;
    if (where.primaryRole && u.primaryRole !== where.primaryRole) return false;
    if (where.status && u.status !== where.status) return false;
    if (Array.isArray(where.OR)) {
      const anyMatch = where.OR.some((clause: Record<string, unknown>) => {
        for (const [field, cond] of Object.entries(clause)) {
          const val = String((u as unknown as Record<string, unknown>)[field] ?? '').toLowerCase();
          if (typeof cond === 'string' && val === cond.toLowerCase()) return true;
          if (cond && typeof cond === 'object' && 'contains' in cond) {
            const needle = String((cond as { contains: string }).contains).toLowerCase();
            if (val.includes(needle)) return true;
          }
        }
        return false;
      });
      if (!anyMatch) return false;
    }
    return true;
  }

  const prismaCore = {
    users,
    drivers,
    vehicleAssignments,
    rowLocks,
    sessions,
    roles,
    permissions,
    rolePermissions,
    auditLogs,
    $queryRaw: vi.fn().mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(' ? ');
      if (sql.includes('FOR UPDATE')) {
        const match = /FROM\s+"?(\w+)"?\s+WHERE/i.exec(sql);
        rowLocks.push({ table: match?.[1] ?? 'unknown', id: String(values[0]) });
      }
      return [];
    }),
    ping: vi.fn().mockResolvedValue({
      dbOk: true,
      postgisOk: true,
      postgisVersion: '3.4 USE_GEOS=1',
      latencyMs: 1,
    }),
    user: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const found = users.find((u) => {
          if (where.id) return u.id === where.id;
          if (where.phone) return u.phone === where.phone;
          if (where.email) return u.email?.toLowerCase() === String(where.email).toLowerCase();
          return false;
        });
        if (!found) return null;
        return hydrateUser(found, include, select);
      }),
      findFirst: vi.fn().mockImplementation(async ({ where }) => {
        return (
          users.find((u) => {
            if (Array.isArray(where?.OR)) {
              return where.OR.some(
                (clause: { phone?: string; email?: string }) =>
                  (clause.phone && u.phone === clause.phone) ||
                  (clause.email && u.email?.toLowerCase() === clause.email.toLowerCase()),
              );
            }
            return matchesWhereUser(u, where);
          }) ?? null
        );
      }),
      findMany: vi.fn().mockImplementation(async ({ where, skip = 0, take = 20, select } = {}) => {
        const filtered = users
          .filter((u) => matchesWhereUser(u, where))
          .slice(skip, skip + take)
          .map((u) => {
            const hydrated = hydrateUser(u, { driverProfile: true });
            return select ? applySelect(hydrated, select) : hydrated;
          });
        return filtered;
      }),
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return users.filter((u) => matchesWhereUser(u, where)).length;
      }),
      create: vi.fn().mockImplementation(async ({ data }) => {
        const now = new Date();
        const created: MockUserRow = {
          id: data.id ?? randomUUID(),
          email: data.email ?? null,
          phone: data.phone,
          passwordHash: data.passwordHash,
          fullName: data.fullName,
          primaryRole: data.primaryRole ?? 'CUSTOMER',
          status: data.status ?? 'ACTIVE',
          preferredLocale: data.preferredLocale ?? 'ar',
          emailVerifiedAt: data.emailVerifiedAt ?? null,
          phoneVerifiedAt: data.phoneVerifiedAt ?? null,
          lastLoginAt: data.lastLoginAt ?? null,
          archivedAt: data.archivedAt ?? null,
          createdAt: now,
          updatedAt: now,
        };
        users.push(created);
        return { ...created };
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const idx = users.findIndex((u) => u.id === where.id);
        if (idx === -1) throw new Error('Record not found');
        const target = users[idx]!;
        const updated: MockUserRow = {
          ...target,
          ...data,
          updatedAt: new Date(),
        };
        users[idx] = updated;
        return hydrateUser(updated, include ?? (select ? undefined : { driverProfile: true }), select);
      }),
    },
    driver: {
      findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
        const found = drivers.find((d) => {
          if (where.id) return d.id === where.id;
          if (where.userId) return d.userId === where.userId;
          return false;
        });
        if (!found) return null;
        return select ? applySelect({ ...found }, select) : { ...found };
      }),
      update: vi.fn().mockImplementation(async ({ where, data, select }) => {
        const idx = drivers.findIndex((d) => d.id === where.id);
        if (idx === -1) throw new Error('Driver not found');
        const updated: MockDriverRow = {
          ...drivers[idx]!,
          ...data,
          updatedAt: new Date(),
        };
        drivers[idx] = updated;
        return select ? applySelect({ ...updated }, select) : { ...updated };
      }),
    },
    vehicleAssignment: {
      findFirst: vi.fn().mockImplementation(async ({ where } = {}) => {
        const found = vehicleAssignments.find((va) => {
          if (where?.id && va.id !== where.id) return false;
          if (where?.vehicleId && va.vehicleId !== where.vehicleId) return false;
          if (where?.driverId && va.driverId !== where.driverId) return false;
          if (typeof where?.isCurrent === 'boolean' && va.isCurrent !== where.isCurrent) return false;
          return true;
        });
        return found ? { ...found } : null;
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (const va of vehicleAssignments) {
          if (where?.vehicleId && va.vehicleId !== where.vehicleId) continue;
          if (where?.driverId && va.driverId !== where.driverId) continue;
          if (typeof where?.isCurrent === 'boolean' && va.isCurrent !== where.isCurrent) continue;
          Object.assign(va, data);
          count += 1;
        }
        return { count };
      }),
    },
    userSession: {
      create: vi.fn().mockImplementation(async ({ data }) => {
        const created: MockSessionRow = {
          id: data.id ?? randomUUID(),
          userId: data.userId,
          refreshTokenHash: data.refreshTokenHash,
          tokenFamilyId: data.tokenFamilyId,
          userAgent: data.userAgent ?? null,
          ipAddress: data.ipAddress ?? null,
          expiresAt: data.expiresAt,
          revokedAt: data.revokedAt ?? null,
          replacedBySessionId: data.replacedBySessionId ?? null,
          createdAt: new Date(),
        };
        sessions.push(created);
        return { ...created };
      }),
      findUnique: vi.fn().mockImplementation(async ({ where, include }) => {
        const found = sessions.find(
          (s) =>
            (where.id && s.id === where.id) ||
            (where.refreshTokenHash && s.refreshTokenHash === where.refreshTokenHash),
        );
        if (!found) return null;
        if (include?.user) {
          const user = users.find((u) => u.id === found.userId) ?? null;
          return { ...found, user: user ? hydrateUser(user, { driverProfile: true }) : null };
        }
        return { ...found };
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (const s of sessions) {
          if (where.id && s.id !== where.id) continue;
          if (where.userId && s.userId !== where.userId) continue;
          if (where.tokenFamilyId && s.tokenFamilyId !== where.tokenFamilyId) continue;
          if (where.revokedAt === null && s.revokedAt !== null) continue;
          Object.assign(s, data);
          count += 1;
        }
        return { count };
      }),
    },
    role: {
      findUnique: vi.fn().mockImplementation(async ({ where, include }) => {
        const role = roles.find((r) => (where.id && r.id === where.id) || (where.key && r.key === where.key));
        if (!role) return null;
        if (include?.rolePermissions) {
          const rps = rolePermissions
            .filter((rp) => rp.roleId === role.id)
            .map((rp) => ({
              ...rp,
              permission: permissions.find((p) => p.id === rp.permissionId)!,
            }));
          return { ...role, rolePermissions: rps };
        }
        return { ...role };
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include } = {}) => {
        return roles
          .filter((r) => {
            if (where?.key && r.key !== where.key) return false;
            if (where?.baseRole && r.baseRole !== where.baseRole) return false;
            return true;
          })
          .map((role) => {
            if (include?.rolePermissions) {
              const rps = rolePermissions
                .filter((rp) => rp.roleId === role.id)
                .map((rp) => ({
                  ...rp,
                  permission: permissions.find((p) => p.id === rp.permissionId)!,
                }));
              return { ...role, rolePermissions: rps };
            }
            return { ...role };
          });
      }),
      upsert: vi.fn().mockImplementation(async ({ where, create }) => {
        const existing = roles.find((r) => r.key === where.key);
        if (existing) return { ...existing };
        const created: MockRoleRow = {
          id: randomUUID(),
          ...create,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        roles.push(created);
        return { ...created };
      }),
    },
    permission: {
      findMany: vi.fn().mockImplementation(async ({ where } = {}) => {
        if (where?.code?.in) {
          const allowed = new Set<string>(where.code.in);
          return permissions.filter((p) => allowed.has(p.code));
        }
        return [...permissions];
      }),
      upsert: vi.fn().mockImplementation(async ({ where, create, update }) => {
        const existing = permissions.find((p) => p.code === where.code);
        if (existing) {
          Object.assign(existing, update);
          return { ...existing };
        }
        const created: MockPermissionRow = {
          id: randomUUID(),
          ...create,
          createdAt: new Date(),
        };
        permissions.push(created);
        return { ...created };
      }),
    },
    rolePermission: {
      deleteMany: vi.fn().mockImplementation(async ({ where }) => {
        let removed = 0;
        for (let i = rolePermissions.length - 1; i >= 0; i -= 1) {
          if (where.roleId && rolePermissions[i]!.roleId !== where.roleId) continue;
          rolePermissions.splice(i, 1);
          removed += 1;
        }
        return { count: removed };
      }),
      createMany: vi.fn().mockImplementation(async ({ data }) => {
        let count = 0;
        for (const item of data as Array<{ roleId: string; permissionId: string }>) {
          const dup = rolePermissions.some(
            (rp) => rp.roleId === item.roleId && rp.permissionId === item.permissionId,
          );
          if (!dup) {
            rolePermissions.push({
              id: randomUUID(),
              roleId: item.roleId,
              permissionId: item.permissionId,
              grantedAt: new Date(),
            });
            count += 1;
          }
        }
        return { count };
      }),
    },
    userRoleAssignment: {
      findMany: vi.fn().mockImplementation(async ({ where } = {}) => {
        return userRoleAssignments
          .filter((ura) => !where?.userId || ura.userId === where.userId)
          .map((ura) => {
            const role = roles.find((r) => r.id === ura.roleId)!;
            const rps = rolePermissions
              .filter((rp) => rp.roleId === role.id)
              .map((rp) => ({
                ...rp,
                permission: permissions.find((p) => p.id === rp.permissionId)!,
              }));
            return { ...ura, role: { ...role, rolePermissions: rps } };
          });
      }),
    },
    systemSetting: {
      findUnique: vi.fn().mockImplementation(async ({ where }) => {
        return systemSettings.find((s) => s.key === where.key) ?? null;
      }),
      upsert: vi.fn().mockImplementation(async ({ where, create, update }) => {
        const existing = systemSettings.find((s) => s.key === where.key);
        if (existing) {
          if (Object.keys(update).length > 0) {
            Object.assign(existing, update, { updatedAt: new Date() });
          }
          return existing;
        }
        const created = {
          id: randomUUID(),
          key: create.key,
          value: create.value,
          category: create.category,
          description: create.description ?? null,
          updatedByUserId: create.updatedByUserId ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        systemSettings.push(created);
        return created;
      }),
    },
    auditLog: {
      create: vi.fn().mockImplementation(async ({ data }) => {
        const created: MockAuditLogRow = {
          id: randomUUID(),
          actorUserId: data.actorUserId ?? null,
          actorRole: data.actorRole ?? null,
          action: data.action,
          entityType: data.entityType,
          entityId: data.entityId ?? null,
          beforeState: data.beforeState ?? null,
          afterState: data.afterState ?? null,
          ipAddress: data.ipAddress ?? null,
          userAgent: data.userAgent ?? null,
          traceId: data.traceId ?? null,
          createdAt: new Date(),
        };
        auditLogs.push(created);
        return created;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, skip = 0, take = 20 } = {}) => {
        return [...auditLogs]
          .reverse()
          .filter((log) => {
            if (where?.action && log.action !== where.action) return false;
            if (where?.entityType && log.entityType !== where.entityType) return false;
            if (where?.actorUserId && log.actorUserId !== where.actorUserId) return false;
            if (where?.entityId && log.entityId !== where.entityId) return false;
            return true;
          })
          .slice(skip, skip + take);
      }),
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return auditLogs.filter((log) => {
          if (where?.action && log.action !== where.action) return false;
          if (where?.entityType && log.entityType !== where.entityType) return false;
          if (where?.actorUserId && log.actorUserId !== where.actorUserId) return false;
          if (where?.entityId && log.entityId !== where.entityId) return false;
          return true;
        }).length;
      }),
    },
  };

  return {
    ...prismaCore,
    $transaction: async <T>(fn: (tx: typeof prismaCore) => Promise<T>): Promise<T> => {
      const usersSnap = users.map((x) => ({ ...x }));
      const driversSnap = drivers.map((x) => ({ ...x }));
      const assignmentsSnap = vehicleAssignments.map((x) => ({ ...x }));
      const sessionsSnap = sessions.map((x) => ({ ...x }));
      const auditSnap = auditLogs.map((x) => ({ ...x }));
      try {
        return await fn(prismaCore);
      } catch (err) {
        users.splice(0, users.length, ...usersSnap);
        drivers.splice(0, drivers.length, ...driversSnap);
        vehicleAssignments.splice(0, vehicleAssignments.length, ...assignmentsSnap);
        sessions.splice(0, sessions.length, ...sessionsSnap);
        auditLogs.splice(0, auditLogs.length, ...auditSnap);
        throw err;
      }
    },
  };
}

describe('AuthModule, RbacModule, Admin Endpoints & Ownership (TDD)', () => {
  let app: INestApplication | undefined;
  let prismaMock: ReturnType<typeof createInMemoryPrisma>;
  let passwordService: PasswordService;

  beforeEach(async () => {
    prismaMock = createInMemoryPrisma();
    passwordService = new PasswordService();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () =>
              validateEnv({
                NODE_ENV: 'test',
                PORT: '4000',
                DATABASE_URL: 'postgresql://fleet:test_pass@127.0.0.1:5432/smart_fleet',
                REDIS_URL: 'redis://:test_pass@127.0.0.1:6379',
                CORS_ORIGINS: 'http://localhost:3000,http://127.0.0.1:3000',
                GPS_PROVIDER: 'mock',
                JWT_ACCESS_SECRET: 'test_access_secret_key_at_least_32_characters_long',
                JWT_REFRESH_SECRET: 'test_refresh_secret_key_at_least_32_characters_long',
                COOKIE_SECURE: 'false',
                SKIP_DB_CONNECT_ON_BOOT: 'true',
              }),
          ],
        }),
        AppModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(RedisService)
      .useValue({
        ping: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }),
      })
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigins: ['http://localhost:3000', 'http://127.0.0.1:3000'] });
    await app.init();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  async function seedUser(opts: {
    phone: string;
    email?: string | null;
    password: string;
    fullName: string;
    primaryRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN';
    status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
    driverId?: string;
  }) {
    const id = randomUUID();
    const passwordHash = await passwordService.hashPassword(opts.password);
    prismaMock.users.push({
      id,
      email: opts.email ?? null,
      phone: opts.phone,
      passwordHash,
      fullName: opts.fullName,
      primaryRole: opts.primaryRole,
      status: opts.status ?? 'ACTIVE',
      preferredLocale: 'ar',
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      lastLoginAt: null,
      archivedAt: opts.status === 'ARCHIVED' ? new Date() : null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    if (opts.primaryRole === 'DRIVER') {
      prismaMock.drivers.push({
        id: opts.driverId ?? randomUUID(),
        userId: id,
        licenseNumber: `LIC-${id.slice(0, 8)}`,
        licenseExpiryAt: new Date('2029-12-31T00:00:00.000Z'),
        status: opts.status === 'ARCHIVED' ? 'ARCHIVED' : opts.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE',
        isAvailableForFlexible: opts.status !== 'ARCHIVED' && opts.status !== 'SUSPENDED',
        archivedAt: opts.status === 'ARCHIVED' ? new Date() : null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
    return { id, driverId: prismaMock.drivers.find((d) => d.userId === id)?.id ?? null };
  }

  it('keeps /health, /ready, and /settings/public public while rejecting unauthenticated /admin/* and /auth/me with 401', async () => {
    await request(app!.getHttpServer()).get('/api/v1/health').expect(200);
    await request(app!.getHttpServer()).get('/api/v1/ready').expect(200);
    await request(app!.getHttpServer()).get('/api/v1/settings/public').expect(200);

    await request(app!.getHttpServer()).get('/api/v1/auth/me').expect(401);
    await request(app!.getHttpServer()).get('/api/v1/admin/settings').expect(401);
    await request(app!.getHttpServer()).patch('/api/v1/admin/settings').send({}).expect(401);
    await request(app!.getHttpServer()).get('/api/v1/admin/users').expect(401);
    await request(app!.getHttpServer()).get('/api/v1/admin/roles').expect(401);
    await request(app!.getHttpServer()).get('/api/v1/admin/permissions').expect(401);
    await request(app!.getHttpServer()).get('/api/v1/admin/audit-logs').expect(401);
  });

  it('POST /api/v1/auth/register enforces least-privilege CUSTOMER role even when client injects ADMIN', async () => {
    const res = await request(app!.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'أحمد محمود',
        phone: '01012345678',
        email: 'ahmed@smartfleet.eg',
        password: 'CustomerPass#2026',
        role: 'ADMIN',
        primaryRole: 'ADMIN',
        status: 'SUSPENDED',
      })
      .expect(201);

    expect(res.body.user.primaryRole).toBe(UserRole.CUSTOMER);
    expect(res.body.user.status).toBe('ACTIVE');
    expect(res.body.user.phone).toBe('+201012345678');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('scrypt$');
    expect(typeof res.body.accessToken).toBe('string');

    const refreshCookie = extractRawCookieLine(res.headers['set-cookie'], 'sf_refresh_token');
    const csrfCookie = extractRawCookieLine(res.headers['set-cookie'], 'sf_csrf_token');
    expect(refreshCookie).toContain('HttpOnly');
    expect(refreshCookie).toContain('SameSite=Lax');
    expect(refreshCookie).toContain('Path=/api/v1/auth');
    expect(csrfCookie).not.toContain('HttpOnly');
    expect(csrfCookie).toContain('Path=/');

    // Duplicate phone registration must be rejected with 409
    await request(app!.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'أحمد ثاني',
        phone: '+201012345678',
        password: 'CustomerPass#2026',
      })
      .expect(409);
  });

  it('POST /api/v1/auth/login supports Egypt phone or email, blocks SUSPENDED/ARCHIVED users, and never leaks passwordHash', async () => {
    await seedUser({
      phone: '+201122334455',
      email: 'customer.one@smartfleet.eg',
      password: 'ValidUser#123',
      fullName: 'سارة علي',
      primaryRole: 'CUSTOMER',
      status: 'ACTIVE',
    });
    await seedUser({
      phone: '+201233445566',
      email: 'suspended@smartfleet.eg',
      password: 'ValidUser#123',
      fullName: 'حساب موقوف',
      primaryRole: 'CUSTOMER',
      status: 'SUSPENDED',
    });
    await seedUser({
      phone: '+201533445566',
      email: 'archived@smartfleet.eg',
      password: 'ValidUser#123',
      fullName: 'حساب مؤرشف',
      primaryRole: 'DRIVER',
      status: 'ARCHIVED',
    });

    const phoneLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01122334455', password: 'ValidUser#123' })
      .expect(200);
    expect(phoneLogin.body.user.phone).toBe('+201122334455');
    expect(phoneLogin.body.user.passwordHash).toBeUndefined();
    expect(typeof phoneLogin.body.accessToken).toBe('string');

    const emailLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'CUSTOMER.ONE@SMARTFLEET.EG', password: 'ValidUser#123' })
      .expect(200);
    expect(emailLogin.body.user.email).toBe('customer.one@smartfleet.eg');
    expect(emailLogin.body.user.passwordHash).toBeUndefined();

    await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01122334455', password: 'WrongPassword!' })
      .expect(401);

    const suspendedRes = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01233445566', password: 'ValidUser#123' });
    expect([401, 403]).toContain(suspendedRes.status);
    expect(extractCookieValue(suspendedRes.headers['set-cookie'], 'sf_refresh_token')).toBeNull();

    const archivedRes = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'archived@smartfleet.eg', password: 'ValidUser#123' });
    expect([401, 403]).toContain(archivedRes.status);
    expect(extractCookieValue(archivedRes.headers['set-cookie'], 'sf_refresh_token')).toBeNull();
  });

  it('enforces CSRF double-submit + Origin validation and refresh token rotation with reuse family revocation', async () => {
    await seedUser({
      phone: '+201099887766',
      email: 'rotate@smartfleet.eg',
      password: 'RotatePass#2026',
      fullName: 'محمد حسن',
      primaryRole: 'CUSTOMER',
    });

    const loginRes = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', 'http://localhost:3000')
      .send({ identifier: '01099887766', password: 'RotatePass#2026' })
      .expect(200);

    const refreshToken1 = extractCookieValue(loginRes.headers['set-cookie'], 'sf_refresh_token')!;
    const csrfToken1 = extractCookieValue(loginRes.headers['set-cookie'], 'sf_csrf_token')!;
    expect(refreshToken1).toBeTruthy();
    expect(csrfToken1).toBeTruthy();

    // Missing CSRF header -> 403
    await request(app!.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', [`sf_refresh_token=${refreshToken1}`, `sf_csrf_token=${csrfToken1}`])
      .expect(403);

    // Mismatched CSRF header -> 403
    await request(app!.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', 'wrong_csrf_token')
      .set('Cookie', [`sf_refresh_token=${refreshToken1}`, `sf_csrf_token=${csrfToken1}`])
      .expect(403);

    // Disallowed Origin -> 403
    await request(app!.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://evil-attacker.example.com')
      .set('x-csrf-token', csrfToken1)
      .set('Cookie', [`sf_refresh_token=${refreshToken1}`, `sf_csrf_token=${csrfToken1}`])
      .expect(403);

    // Valid refresh rotates cookie and returns new accessToken
    const refreshRes = await request(app!.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrfToken1)
      .set('Cookie', [`sf_refresh_token=${refreshToken1}`, `sf_csrf_token=${csrfToken1}`])
      .expect(200);

    const refreshToken2 = extractCookieValue(refreshRes.headers['set-cookie'], 'sf_refresh_token')!;
    const csrfToken2 = extractCookieValue(refreshRes.headers['set-cookie'], 'sf_csrf_token')!;
    expect(refreshToken2).toBeTruthy();
    expect(refreshToken2).not.toBe(refreshToken1);
    expect(typeof refreshRes.body.accessToken).toBe('string');

    // Reuse detection: replaying refreshToken1 triggers family-wide revocation + AuditLog!
    await request(app!.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrfToken1)
      .set('Cookie', [`sf_refresh_token=${refreshToken1}`, `sf_csrf_token=${csrfToken1}`])
      .expect(401);

    const reuseAudit = prismaMock.auditLogs.find((a) => a.action === 'AUTH_REFRESH_REUSE_DETECTED');
    expect(reuseAudit).toBeDefined();

    // Even the previously legitimate rotated token refreshToken2 MUST now be rejected (family revoked)!
    await request(app!.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrfToken2)
      .set('Cookie', [`sf_refresh_token=${refreshToken2}`, `sf_csrf_token=${csrfToken2}`])
      .expect(401);
  });

  it('POST /api/v1/auth/logout enforces CSRF and revokes current session cleanly', async () => {
    await seedUser({
      phone: '+201055667788',
      password: 'LogoutPass#2026',
      fullName: 'عمر طارق',
      primaryRole: 'CUSTOMER',
    });

    const loginRes = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01055667788', password: 'LogoutPass#2026' })
      .expect(200);

    const rt = extractCookieValue(loginRes.headers['set-cookie'], 'sf_refresh_token')!;
    const csrf = extractCookieValue(loginRes.headers['set-cookie'], 'sf_csrf_token')!;

    await request(app!.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', [`sf_refresh_token=${rt}`, `sf_csrf_token=${csrf}`])
      .expect(403);

    await request(app!.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .set('Cookie', [`sf_refresh_token=${rt}`, `sf_csrf_token=${csrf}`])
      .expect(200);

    await request(app!.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .set('Cookie', [`sf_refresh_token=${rt}`, `sf_csrf_token=${csrf}`])
      .expect(401);
  });

  it('strictly scopes DRIVER and CUSTOMER permissions and denies non-ADMIN access to /admin/* with 403', async () => {
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).not.toContain(PERMISSIONS.SETTINGS_MANAGE);
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).not.toContain(PERMISSIONS.USERS_MANAGE);
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).not.toContain(PERMISSIONS.ROUTES_MANAGE);
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).not.toContain(PERMISSIONS.PRICING_MANAGE);
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).not.toContain(PERMISSIONS.GPS_MANAGE);
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).not.toContain(PERMISSIONS.ROLES_MANAGE);
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).not.toContain(PERMISSIONS.AUDIT_READ);

    await seedUser({
      phone: '+201011111111',
      password: 'RoleTest#2026',
      fullName: 'عميل تجريبي',
      primaryRole: 'CUSTOMER',
    });
    await seedUser({
      phone: '+201022222222',
      password: 'RoleTest#2026',
      fullName: 'سائق تجريبي',
      primaryRole: 'DRIVER',
    });

    const customerLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01011111111', password: 'RoleTest#2026' })
      .expect(200);
    const driverLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01022222222', password: 'RoleTest#2026' })
      .expect(200);

    for (const token of [customerLogin.body.accessToken, driverLogin.body.accessToken]) {
      await request(app!.getHttpServer())
        .get('/api/v1/admin/settings')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      await request(app!.getHttpServer())
        .patch('/api/v1/admin/settings')
        .set('Authorization', `Bearer ${token}`)
        .send({ companyName: 'اختراق' })
        .expect(403);
      await request(app!.getHttpServer())
        .get('/api/v1/admin/users')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      await request(app!.getHttpServer())
        .get('/api/v1/admin/roles')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      await request(app!.getHttpServer())
        .get('/api/v1/admin/permissions')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      await request(app!.getHttpServer())
        .get('/api/v1/admin/audit-logs')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    }
  });

  it('allows ADMIN to manage settings, users (revoking sessions on suspension), roles/permissions, and read audit logs', async () => {
    const admin = await seedUser({
      phone: '+201000000001',
      email: 'admin@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير النظام',
      primaryRole: 'ADMIN',
    });
    const customer = await seedUser({
      phone: '+201000000002',
      email: 'target@smartfleet.eg',
      password: 'TargetPass#2026',
      fullName: 'عميل مستهدف',
      primaryRole: 'CUSTOMER',
    });

    const customerLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01000000002', password: 'TargetPass#2026' })
      .expect(200);

    const adminLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'admin@smartfleet.eg', password: 'AdminPass#2026' })
      .expect(200);
    const adminToken = adminLogin.body.accessToken as string;

    const meRes = await request(app!.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(meRes.body.user.id).toBe(admin.id);
    expect(meRes.body.user.permissions).toContain(PERMISSIONS.SETTINGS_MANAGE);

    // Admin settings GET & PATCH
    const getSettingsRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(getSettingsRes.body.currency).toBe('EGP');

    const patchSettingsRes = await request(app!.getHttpServer())
      .patch('/api/v1/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ companyName: 'الأسطول الملكي المصري', holdTtlSeconds: 900 })
      .expect(200);
    expect(patchSettingsRes.body.companyName).toBe('الأسطول الملكي المصري');
    expect(patchSettingsRes.body.holdTtlSeconds).toBe(900);

    // Admin users list with search & role filter (never leaks passwordHash)
    const usersRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/users?role=CUSTOMER&search=target')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(usersRes.body.items).toHaveLength(1);
    expect(usersRes.body.items[0].passwordHash).toBeUndefined();
    expect(JSON.stringify(usersRes.body)).not.toContain('scrypt$');

    // Admin cannot self-suspend
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/users/${admin.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(400);

    // Admin suspends customer -> revokes active sessions & blocks existing JWT on /auth/me!
    const suspendRes = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/users/${customer.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED', reason: 'مخالفة السياسة' })
      .expect(200);
    expect(suspendRes.body.status).toBe('SUSPENDED');
    expect(suspendRes.body.passwordHash).toBeUndefined();

    // Suspended customer's previously issued accessToken is immediately rejected!
    await request(app!.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${customerLogin.body.accessToken}`)
      .expect(401);

    // Customer sessions are revoked
    const activeCustomerSessions = prismaMock.sessions.filter(
      (s) => s.userId === customer.id && s.revokedAt === null,
    );
    expect(activeCustomerSessions).toHaveLength(0);

    // Admin roles & permissions
    const rolesRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(Array.isArray(rolesRes.body)).toBe(true);
    const driverRole = rolesRes.body.find((r: { key: string }) => r.key === 'DRIVER');
    const adminRole = rolesRes.body.find((r: { key: string }) => r.key === 'ADMIN');
    expect(driverRole).toBeDefined();
    expect(adminRole).toBeDefined();

    // Prevent admin lockout (stripping roles:manage from system ADMIN role)
    await request(app!.getHttpServer())
      .put(`/api/v1/admin/roles/${adminRole.id}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions: [PERMISSIONS.PROFILE_READ] })
      .expect(400);

    const permsRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/permissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(permsRes.body.some((p: { code: string }) => p.code === PERMISSIONS.SETTINGS_MANAGE)).toBe(
      true,
    );

    const updatedRoleRes = await request(app!.getHttpServer())
      .put(`/api/v1/admin/roles/${driverRole.id}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        permissions: [PERMISSIONS.PROFILE_READ, PERMISSIONS.TRIPS_READ, PERMISSIONS.TRIPS_EXECUTE],
      })
      .expect(200);
    expect(updatedRoleRes.body.permissions).toEqual(
      expect.arrayContaining([PERMISSIONS.PROFILE_READ, PERMISSIONS.TRIPS_READ, PERMISSIONS.TRIPS_EXECUTE]),
    );

    // Reject unknown permission code
    await request(app!.getHttpServer())
      .put(`/api/v1/admin/roles/${driverRole.id}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions: ['nonexistent:hack'] })
      .expect(400);

    // Admin audit logs filterable by action & actorUserId
    const auditRes = await request(app!.getHttpServer())
      .get(`/api/v1/admin/audit-logs?action=SYSTEM_SETTINGS_UPDATED&actorUserId=${admin.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(auditRes.body.items.length).toBeGreaterThanOrEqual(1);
    expect(auditRes.body.items[0].action).toBe('SYSTEM_SETTINGS_UPDATED');
  });

  it('OwnershipService enforces customer and driver ownership and logs AUTH_FORBIDDEN on violations', async () => {
    const ownershipService = app!.get(OwnershipService);

    const customerA: AuthenticatedUser = {
      id: randomUUID(),
      email: 'a@smartfleet.eg',
      phone: '+201011111112',
      fullName: 'عميل أ',
      primaryRole: UserRole.CUSTOMER,
      status: 'ACTIVE',
      preferredLocale: 'ar',
      driverId: null,
      roleKeys: ['CUSTOMER'],
      permissions: [...DEFAULT_ROLE_PERMISSIONS.CUSTOMER],
    };
    const customerBId = randomUUID();
    const driverAId = randomUUID();
    const driverBId = randomUUID();
    const driverA: AuthenticatedUser = {
      id: randomUUID(),
      email: 'drv@smartfleet.eg',
      phone: '+201022222223',
      fullName: 'سائق أ',
      primaryRole: UserRole.DRIVER,
      status: 'ACTIVE',
      preferredLocale: 'ar',
      driverId: driverAId,
      roleKeys: ['DRIVER'],
      permissions: [...DEFAULT_ROLE_PERMISSIONS.DRIVER],
    };
    const adminUser: AuthenticatedUser = {
      id: randomUUID(),
      email: 'adm@smartfleet.eg',
      phone: '+201099999999',
      fullName: 'مدير',
      primaryRole: UserRole.ADMIN,
      status: 'ACTIVE',
      preferredLocale: 'ar',
      driverId: null,
      roleKeys: ['ADMIN'],
      permissions: [...DEFAULT_ROLE_PERMISSIONS.ADMIN],
    };

    await expect(ownershipService.assertCustomerOwns(customerA, customerA.id)).resolves.toBeUndefined();
    await expect(ownershipService.assertCustomerOwns(customerA, customerBId)).rejects.toThrow(
      ForbiddenException,
    );

    await expect(ownershipService.assertDriverOwns(driverA, driverAId)).resolves.toBeUndefined();
    await expect(ownershipService.assertDriverOwns(driverA, driverBId)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(ownershipService.assertDriverOwns(customerA, driverAId)).rejects.toThrow(
      ForbiddenException,
    );

    await expect(ownershipService.assertCustomerOwns(adminUser, customerBId)).resolves.toBeUndefined();
    await expect(ownershipService.assertDriverOwns(adminUser, driverAId)).resolves.toBeUndefined();
    await expect(
      ownershipService.assertCustomerOwns(adminUser, customerBId, { allowAdmin: false }),
    ).rejects.toThrow(ForbiddenException);

    const forbiddenAudits = prismaMock.auditLogs.filter((l) => l.action === 'AUTH_FORBIDDEN');
    expect(forbiddenAudits).toHaveLength(4);
  });

  it('RbacService.getUserAuthorization fails closed when DB queries throw instead of falling back to DEFAULT_ROLE_PERMISSIONS', async () => {
    const rbacService = app!.get(RbacService);
    const { id } = await seedUser({
      phone: '+201077777777',
      email: 'failclosed@smartfleet.eg',
      password: 'FailClosed#2026',
      fullName: 'اختبار فشل آمن',
      primaryRole: 'CUSTOMER',
    });

    const loginRes = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01077777777', password: 'FailClosed#2026' })
      .expect(200);

    prismaMock.role.findUnique.mockRejectedValueOnce(new Error('DB connection lost'));
    await expect(rbacService.getUserAuthorization(id, UserRole.CUSTOMER)).rejects.toThrow(
      'DB connection lost',
    );

    const errorLogSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      prismaMock.role.findUnique.mockRejectedValueOnce(new Error('DB connection lost'));
      await request(app!.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
        .expect(500);
      expect(errorLogSpy).toHaveBeenCalledTimes(1);
    } finally {
      errorLogSpy.mockRestore();
    }

    prismaMock.userRoleAssignment.findMany.mockRejectedValueOnce(
      new Error('Assignment lookup failed'),
    );
    await expect(rbacService.getUserAuthorization(id, UserRole.CUSTOMER)).rejects.toThrow(
      'Assignment lookup failed',
    );
  });

  it('rejects extreme pagination bounds (limit > 100, page > 100000) with 400 and rejects /auth/refresh after user suspension', async () => {
    await seedUser({
      phone: '+201088888881',
      email: 'admin2@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير ثاني',
      primaryRole: 'ADMIN',
    });
    const userToSuspend = await seedUser({
      phone: '+201088888882',
      email: 'refresh.suspend@smartfleet.eg',
      password: 'UserPass#2026',
      fullName: 'عميل للتعطيل',
      primaryRole: 'CUSTOMER',
    });

    const adminLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'admin2@smartfleet.eg', password: 'AdminPass#2026' })
      .expect(200);
    const adminToken = adminLogin.body.accessToken as string;

    const userLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01088888882', password: 'UserPass#2026' })
      .expect(200);
    const userRt = extractCookieValue(userLogin.headers['set-cookie'], 'sf_refresh_token')!;
    const userCsrf = extractCookieValue(userLogin.headers['set-cookie'], 'sf_csrf_token')!;

    await request(app!.getHttpServer())
      .get('/api/v1/admin/users?limit=101')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/users?page=100001')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/audit-logs?limit=101')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/audit-logs?page=100001')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);

    // Suspend user -> refresh token MUST fail with 401
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/users/${userToSuspend.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED', reason: 'تعليق التجربة' })
      .expect(200);

    await request(app!.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', userCsrf)
      .set('Cookie', [`sf_refresh_token=${userRt}`, `sf_csrf_token=${userCsrf}`])
      .expect(401);
  });

  it('emits Secure cookie flags when COOKIE_SECURE=true and accepts Origin matching normalized CORS_ORIGINS with trailing slash', async () => {
    const securePrisma = createInMemoryPrisma();
    const securePasswordHash = await passwordService.hashPassword('SecureCookie#2026');
    securePrisma.users.push({
      id: randomUUID(),
      email: 'secure@smartfleet.eg',
      phone: '+201099001122',
      passwordHash: securePasswordHash,
      fullName: 'مستخدم آمن',
      primaryRole: 'CUSTOMER',
      status: 'ACTIVE',
      preferredLocale: 'ar',
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      lastLoginAt: null,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const secureEnv = validateEnv({
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: 'postgresql://fleet:test_pass@127.0.0.1:5432/smart_fleet',
      REDIS_URL: 'redis://:test_pass@127.0.0.1:6379',
      CORS_ORIGINS: 'https://fleet.example.com/',
      GPS_PROVIDER: 'mock',
      JWT_ACCESS_SECRET: 'test_access_secret_key_at_least_32_characters_long',
      JWT_REFRESH_SECRET: 'test_refresh_secret_key_at_least_32_characters_long',
      COOKIE_SECURE: 'true',
      SKIP_DB_CONNECT_ON_BOOT: 'true',
    });

    const secureModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ConfigService)
      .useValue({
        get: (key: keyof ReturnType<typeof validateEnv>) => secureEnv[key],
      })
      .overrideProvider(PrismaService)
      .useValue(securePrisma)
      .overrideProvider(RedisService)
      .useValue({ ping: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }) })
      .compile();

    const secureApp = secureModule.createNestApplication();
    configureApp(secureApp, { corsOrigins: secureEnv.corsOrigins });
    await secureApp.init();

    try {
      const loginRes = await request(secureApp.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Origin', 'https://fleet.example.com')
        .send({ identifier: '01099001122', password: 'SecureCookie#2026' })
        .expect(200);

      const refreshLine = extractRawCookieLine(loginRes.headers['set-cookie'], 'sf_refresh_token');
      const csrfLine = extractRawCookieLine(loginRes.headers['set-cookie'], 'sf_csrf_token');
      expect(refreshLine).toContain('; Secure');
      expect(csrfLine).toContain('; Secure');

      const rt = extractCookieValue(loginRes.headers['set-cookie'], 'sf_refresh_token')!;
      const csrf = extractCookieValue(loginRes.headers['set-cookie'], 'sf_csrf_token')!;

      await request(secureApp.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('Origin', 'https://fleet.example.com')
        .set('x-csrf-token', csrf)
        .set('Cookie', [`sf_refresh_token=${rt}`, `sf_csrf_token=${csrf}`])
        .expect(200);
    } finally {
      await secureApp.close();
    }
  });

  it('atomically syncs driver status, archivedAt preservation, flexible availability, assignment closure, and audit log on PATCH /admin/users/:id/status', async () => {
    await seedUser({
      phone: '+201000000201',
      email: 'admin.usersync@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير مزامنة المستخدمين',
      primaryRole: 'ADMIN',
    });
    const driver1 = await seedUser({
      phone: '+201000000202',
      email: 'driver1.sync@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق مزامنة أول',
      primaryRole: 'DRIVER',
    });
    const driver2 = await seedUser({
      phone: '+201000000203',
      email: 'driver2.sync@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق مزامنة ثان',
      primaryRole: 'DRIVER',
    });

    const vehicle1Id = randomUUID();
    const vehicle2Id = randomUUID();
    const assignedAt = new Date('2026-01-01T08:00:00.000Z');
    prismaMock.vehicleAssignments.push(
      {
        id: randomUUID(),
        vehicleId: vehicle1Id,
        driverId: driver1.driverId!,
        assignedAt,
        unassignedAt: null,
        isCurrent: true,
        notes: 'تعيين نشط 1',
        createdAt: assignedAt,
      },
      {
        id: randomUUID(),
        vehicleId: vehicle2Id,
        driverId: driver2.driverId!,
        assignedAt,
        unassignedAt: null,
        isCurrent: true,
        notes: 'تعيين نشط 2',
        createdAt: assignedAt,
      },
    );

    const adminLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'admin.usersync@smartfleet.eg', password: 'AdminPass#2026' })
      .expect(200);
    const adminToken = adminLogin.body.accessToken as string;

    await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01000000202', password: 'DriverPass#2026' })
      .expect(200);
    await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '01000000203', password: 'DriverPass#2026' })
      .expect(200);

    // 1) Atomic rollback when auditLog.create fails inside transaction
    prismaMock.auditLog.create.mockRejectedValueOnce(new Error('Simulated audit failure'));
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/users/${driver1.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED', reason: 'فشل معاملة' })
      .expect(500);

    expect(prismaMock.users.find((u) => u.id === driver1.id)?.status).toBe('ACTIVE');
    expect(prismaMock.drivers.find((d) => d.id === driver1.driverId)?.status).toBe('ACTIVE');
    expect(
      prismaMock.drivers.find((d) => d.id === driver1.driverId)?.isAvailableForFlexible,
    ).toBe(true);
    expect(
      prismaMock.vehicleAssignments.find((va) => va.driverId === driver1.driverId)?.isCurrent,
    ).toBe(true);
    expect(
      prismaMock.sessions.filter((s) => s.userId === driver1.id && s.revokedAt === null),
    ).toHaveLength(1);

    // 2) Suspend driver1 user -> locks driver row, closes active assignment, syncs driver, revokes sessions, logs inside tx
    prismaMock.rowLocks.length = 0;
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/users/${driver1.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED', reason: 'إيقاف تشغيلي' })
      .expect(200);

    expect(prismaMock.rowLocks).toContainEqual({ table: 'drivers', id: driver1.driverId });
    const d1Row = prismaMock.drivers.find((d) => d.id === driver1.driverId)!;
    expect(d1Row.status).toBe('SUSPENDED');
    expect(d1Row.isAvailableForFlexible).toBe(false);
    expect(d1Row.archivedAt).toBeNull();
    expect(
      prismaMock.vehicleAssignments.filter((va) => va.driverId === driver1.driverId && va.isCurrent),
    ).toHaveLength(0);
    expect(
      prismaMock.sessions.filter((s) => s.userId === driver1.id && s.revokedAt === null),
    ).toHaveLength(0);
    expect(
      prismaMock.auditLogs.some(
        (a) =>
          a.action === 'VEHICLE_DRIVER_UNASSIGNED' &&
          (a.afterState as { reason?: string } | null)?.reason === 'إيقاف تشغيلي',
      ),
    ).toBe(true);
    const suspendUserAudit = [...prismaMock.auditLogs]
      .reverse()
      .find((a) => a.action === 'USER_STATUS_UPDATED' && a.entityId === driver1.id);
    expect(suspendUserAudit?.afterState).toMatchObject({
      status: 'SUSPENDED',
      syncedDriver: {
        id: driver1.driverId,
        status: 'SUSPENDED',
        isAvailableForFlexible: false,
      },
    });

    // 3) Reactivating user back to ACTIVE does NOT silently re-enable suspended driver eligibility
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/users/${driver1.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ACTIVE', reason: 'إعادة تفعيل الحساب' })
      .expect(200);

    expect(prismaMock.users.find((u) => u.id === driver1.id)?.status).toBe('ACTIVE');
    expect(prismaMock.drivers.find((d) => d.id === driver1.driverId)?.status).toBe('SUSPENDED');
    expect(
      prismaMock.drivers.find((d) => d.id === driver1.driverId)?.isAvailableForFlexible,
    ).toBe(false);

    // 4) Archive driver2 user -> archives driver, closes assignment, preserves archivedAt on re-archive & subsequent suspend
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/users/${driver2.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ARCHIVED', reason: 'أرشفة كاملة' })
      .expect(200);

    const u2Archived = prismaMock.users.find((u) => u.id === driver2.id)!;
    const d2Archived = prismaMock.drivers.find((d) => d.id === driver2.driverId)!;
    expect(u2Archived.status).toBe('ARCHIVED');
    expect(u2Archived.archivedAt).toBeInstanceOf(Date);
    expect(d2Archived.status).toBe('ARCHIVED');
    expect(d2Archived.archivedAt).toBeInstanceOf(Date);
    expect(d2Archived.isAvailableForFlexible).toBe(false);
    expect(
      prismaMock.vehicleAssignments.filter((va) => va.driverId === driver2.driverId && va.isCurrent),
    ).toHaveLength(0);

    const originalUserArchivedAt = u2Archived.archivedAt!.getTime();
    const originalDriverArchivedAt = d2Archived.archivedAt!.getTime();

    await new Promise((resolve) => setTimeout(resolve, 15));

    // Re-archiving preserves original archivedAt timestamps
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/users/${driver2.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ARCHIVED' })
      .expect(200);
    expect(prismaMock.users.find((u) => u.id === driver2.id)?.archivedAt?.getTime()).toBe(
      originalUserArchivedAt,
    );
    expect(prismaMock.drivers.find((d) => d.id === driver2.driverId)?.archivedAt?.getTime()).toBe(
      originalDriverArchivedAt,
    );

    // Suspending user of an already-ARCHIVED driver keeps driver.status = ARCHIVED & archivedAt intact
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/users/${driver2.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);
    expect(prismaMock.drivers.find((d) => d.id === driver2.driverId)?.status).toBe('ARCHIVED');
    expect(prismaMock.drivers.find((d) => d.id === driver2.driverId)?.archivedAt?.getTime()).toBe(
      originalDriverArchivedAt,
    );
  });

  it('enforces @Roles and @RequirePermissions(profile:read) on GET /api/v1/auth/me', async () => {
    await seedUser({
      phone: '+201000000210',
      email: 'admin.me@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير',
      primaryRole: 'ADMIN',
    });
    await seedUser({
      phone: '+201000000211',
      email: 'driver.me@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق',
      primaryRole: 'DRIVER',
    });
    await seedUser({
      phone: '+201000000212',
      email: 'cust.me@smartfleet.eg',
      password: 'CustPass#2026',
      fullName: 'عميل',
      primaryRole: 'CUSTOMER',
    });

    const adminLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'admin.me@smartfleet.eg', password: 'AdminPass#2026' })
      .expect(200);
    const driverLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'driver.me@smartfleet.eg', password: 'DriverPass#2026' })
      .expect(200);
    const custLogin = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'cust.me@smartfleet.eg', password: 'CustPass#2026' })
      .expect(200);

    await request(app!.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${driverLogin.body.accessToken}`)
      .expect(200);
    await request(app!.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${custLogin.body.accessToken}`)
      .expect(200);

    const driverRole = prismaMock.roles.find((r) => r.key === 'DRIVER')!;
    await request(app!.getHttpServer())
      .put(`/api/v1/admin/roles/${driverRole.id}/permissions`)
      .set('Authorization', `Bearer ${adminLogin.body.accessToken}`)
      .send({ permissions: [PERMISSIONS.TRIPS_READ] })
      .expect(200);

    await request(app!.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${driverLogin.body.accessToken}`)
      .expect(403);
  });

  it('supports Same-Origin X-Forwarded-Proto/Host CSRF verification and COOKIE_SECURE=auto behind Coolify proxy', async () => {
    const autoPrisma = createInMemoryPrisma();
    const hash = await passwordService.hashPassword('ProxyAutoPass#2026');
    autoPrisma.users.push({
      id: randomUUID(),
      email: 'proxy@smartfleet.eg',
      phone: '+201099007766',
      passwordHash: hash,
      fullName: 'مستخدم بروكسي',
      primaryRole: 'CUSTOMER',
      status: 'ACTIVE',
      preferredLocale: 'ar',
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      lastLoginAt: null,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const autoEnv = validateEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      DATABASE_URL: 'postgresql://fleet_prod:StrongRandomPass_98765@postgres:5432/smart_fleet_prod',
      REDIS_URL: 'redis://:StrongRandomRedisPass_98765@redis:6379',
      CORS_ORIGINS: 'http://localhost:3000',
      GPS_PROVIDER: 'itrack',
      JWT_ACCESS_SECRET: 'prod_access_secret_at_least_32_characters_long_001',
      JWT_REFRESH_SECRET: 'prod_refresh_secret_at_least_32_characters_long_002',
      COOKIE_SECURE: 'auto',
      SKIP_DB_CONNECT_ON_BOOT: 'true',
    });

    const autoModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ConfigService)
      .useValue({
        get: (key: keyof ReturnType<typeof validateEnv>) => autoEnv[key],
      })
      .overrideProvider(PrismaService)
      .useValue(autoPrisma)
      .overrideProvider(RedisService)
      .useValue({ ping: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }) })
      .compile();

    const autoApp = autoModule.createNestApplication();
    configureApp(autoApp, { corsOrigins: autoEnv.corsOrigins });
    await autoApp.init();

    try {
      // 1. Plain HTTP preview URL (e.g., sslip.io before SSL) omits Secure flag so login persists
      const httpLogin = await request(autoApp.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Host', 'preview.1.2.3.4.sslip.io')
        .set('X-Forwarded-Proto', 'http')
        .send({ identifier: '01099007766', password: 'ProxyAutoPass#2026' })
        .expect(200);
      expect(extractRawCookieLine(httpLogin.headers['set-cookie'], 'sf_refresh_token')).not.toContain(
        '; Secure',
      );

      // 2. HTTPS reverse proxy adds Secure flag AND allows exact Same-Origin refresh even if dynamic domain is not pre-listed in CORS_ORIGINS
      const httpsLogin = await request(autoApp.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Host', 'highspeed.example.com')
        .set('X-Forwarded-Proto', 'https')
        .send({ identifier: '01099007766', password: 'ProxyAutoPass#2026' })
        .expect(200);
      expect(extractRawCookieLine(httpsLogin.headers['set-cookie'], 'sf_refresh_token')).toContain(
        '; Secure',
      );

      const rt = extractCookieValue(httpsLogin.headers['set-cookie'], 'sf_refresh_token')!;
      const csrf = extractCookieValue(httpsLogin.headers['set-cookie'], 'sf_csrf_token')!;

      await request(autoApp.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('Host', 'highspeed.example.com')
        .set('X-Forwarded-Proto', 'https')
        .set('Origin', 'https://highspeed.example.com')
        .set('x-csrf-token', csrf)
        .set('Cookie', [`sf_refresh_token=${rt}`, `sf_csrf_token=${csrf}`])
        .expect(200);

      // 3. Cross-site Origin mismatch is STILL blocked with 403 CSRF_ORIGIN_MISMATCH
      await request(autoApp.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('Host', 'highspeed.example.com')
        .set('X-Forwarded-Proto', 'https')
        .set('Origin', 'https://evil-attacker.example.com')
        .set('x-csrf-token', csrf)
        .set('Cookie', [`sf_refresh_token=${rt}`, `sf_csrf_token=${csrf}`])
        .expect(403);
    } finally {
      await autoApp.close();
    }
  });
});
