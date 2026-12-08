import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UserRole } from '@smart-fleet/shared/enums';
import type { AppEnv } from '../../config/env';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_CATALOG,
  PERMISSION_CODES_SET,
  SYSTEM_ROLE_DEFINITIONS,
} from './rbac.constants';

export interface RoleSummaryDto {
  id: string;
  key: string;
  baseRole: UserRole;
  nameAr: string;
  nameEn: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
}

export interface PermissionDto {
  id?: string;
  code: string;
  resource: string;
  action: string;
  description: string | null;
}

export interface RbacActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

interface RoleWithPermissionsRow {
  id: string;
  key: string;
  baseRole: UserRole;
  nameAr: string;
  nameEn: string;
  description: string | null;
  isSystem: boolean;
  rolePermissions?: Array<{
    permission: {
      code: string;
    };
  }>;
}

function mapRoleSummary(role: RoleWithPermissionsRow): RoleSummaryDto {
  const permissions = Array.from(
    new Set((role.rolePermissions ?? []).map((rp) => rp.permission.code)),
  ).sort();
  return {
    id: role.id,
    key: role.key,
    baseRole: role.baseRole,
    nameAr: role.nameAr,
    nameEn: role.nameEn,
    description: role.description,
    isSystem: role.isSystem,
    permissions,
  };
}

@Injectable()
export class RbacService implements OnModuleInit {
  private readonly logger = new Logger(RbacService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  async onModuleInit(): Promise<void> {
    const skipConnect =
      this.configService?.get('skipDbConnectOnBoot', { infer: true }) ??
      process.env.SKIP_DB_CONNECT_ON_BOOT === 'true';
    const nodeEnv = this.configService?.get('nodeEnv', { infer: true }) ?? process.env.NODE_ENV;

    if (skipConnect || nodeEnv === 'test') {
      return;
    }

    try {
      await this.ensureCatalogSeeded();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown RBAC bootstrap failure';
      this.logger.warn(`Deferred RBAC catalog bootstrap check: ${message}`);
    }
  }

  /**
   * Idempotently seeds canonical permissions and the three core system roles (`CUSTOMER`, `DRIVER`, `ADMIN`).
   * Never overwrites existing `RolePermission` grants on an already-created role.
   */
  async ensureCatalogSeeded(): Promise<void> {
    const permissionIdsByCode = new Map<string, string>();
    for (const entry of PERMISSION_CATALOG) {
      const perm = await this.prisma.permission.upsert({
        where: { code: entry.code },
        create: {
          code: entry.code,
          resource: entry.resource,
          action: entry.action,
          description: entry.description,
        },
        update: {
          resource: entry.resource,
          action: entry.action,
          description: entry.description,
        },
      });
      permissionIdsByCode.set(perm.code, perm.id);
    }

    for (const roleDef of SYSTEM_ROLE_DEFINITIONS) {
      const existingRole = await this.prisma.role.findUnique({
        where: { key: roleDef.key },
      });
      if (existingRole) {
        continue;
      }

      const createdRole = await this.prisma.role.upsert({
        where: { key: roleDef.key },
        create: {
          key: roleDef.key,
          baseRole: roleDef.baseRole,
          nameAr: roleDef.nameAr,
          nameEn: roleDef.nameEn,
          description: roleDef.description,
          isSystem: true,
        },
        update: {},
      });

      const defaultCodes = DEFAULT_ROLE_PERMISSIONS[roleDef.baseRole];
      const grants = defaultCodes
        .map((code) => permissionIdsByCode.get(code))
        .filter((permissionId): permissionId is string => Boolean(permissionId))
        .map((permissionId) => ({
          roleId: createdRole.id,
          permissionId,
        }));

      if (grants.length > 0) {
        await this.prisma.rolePermission.createMany({
          data: grants,
          skipDuplicates: true,
        });
      }
    }
  }

  async getUserAuthorization(
    userId: string,
    primaryRole: UserRole,
  ): Promise<{ roleKeys: string[]; permissions: string[] }> {
    const roleKeys = new Set<string>([primaryRole]);
    const effectivePermissions = new Set<string>();

    let resolvedFromSystemRole = false;
    if (typeof this.prisma.role?.findUnique === 'function') {
      try {
        const systemRole = (await this.prisma.role.findUnique({
          where: { key: primaryRole },
          include: {
            rolePermissions: {
              include: { permission: true },
            },
          },
        })) as RoleWithPermissionsRow | null;

        if (systemRole) {
          resolvedFromSystemRole = true;
          for (const rp of systemRole.rolePermissions ?? []) {
            effectivePermissions.add(rp.permission.code);
          }
        }
      } catch {
        // Fallback cleanly to canonical default mapping if DB role rows are unavailable
      }
    }

    if (!resolvedFromSystemRole) {
      for (const perm of DEFAULT_ROLE_PERMISSIONS[primaryRole]) {
        effectivePermissions.add(perm);
      }
    }

    if (typeof this.prisma.userRoleAssignment?.findMany === 'function') {
      try {
        const assignments = (await this.prisma.userRoleAssignment.findMany({
          where: { userId },
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        })) as Array<{ role: RoleWithPermissionsRow }>;

        for (const assignment of assignments) {
          if (!assignment.role) continue;
          roleKeys.add(assignment.role.key);
          for (const rp of assignment.role.rolePermissions ?? []) {
            effectivePermissions.add(rp.permission.code);
          }
        }
      } catch {
        // Ignore optional assignment lookup errors in minimal mocks
      }
    }

    return {
      roleKeys: Array.from(roleKeys),
      permissions: Array.from(effectivePermissions).sort(),
    };
  }

  async listRoles(): Promise<RoleSummaryDto[]> {
    const roles = (await this.prisma.role.findMany({
      include: {
        rolePermissions: {
          include: { permission: true },
        },
      },
      orderBy: [{ isSystem: 'desc' }, { key: 'asc' }],
    })) as RoleWithPermissionsRow[];

    if (roles.length === 0) {
      await this.ensureCatalogSeeded();
      const seeded = (await this.prisma.role.findMany({
        include: {
          rolePermissions: {
            include: { permission: true },
          },
        },
        orderBy: [{ isSystem: 'desc' }, { key: 'asc' }],
      })) as RoleWithPermissionsRow[];
      return seeded.map(mapRoleSummary);
    }

    return roles.map(mapRoleSummary);
  }

  async listPermissions(): Promise<PermissionDto[]> {
    const rows = await this.prisma.permission.findMany({
      orderBy: [{ resource: 'asc' }, { action: 'asc' }],
    });
    if (rows.length > 0) {
      return rows.map((row) => ({
        id: row.id,
        code: row.code,
        resource: row.resource,
        action: row.action,
        description: row.description,
      }));
    }
    return PERMISSION_CATALOG.map((entry) => ({
      code: entry.code,
      resource: entry.resource,
      action: entry.action,
      description: entry.description,
    }));
  }

  async updateRolePermissions(
    roleId: string,
    permissionCodes: string[],
    actor?: RbacActorContext,
  ): Promise<RoleSummaryDto> {
    const dedupedCodes = Array.from(new Set(permissionCodes.map((code) => code.trim()))).sort();
    const unknownCodes = dedupedCodes.filter((code) => !PERMISSION_CODES_SET.has(code));
    if (unknownCodes.length > 0) {
      throw new BadRequestException({
        errorCode: 'RBAC_UNKNOWN_PERMISSION',
        message: 'توجد صلاحيات غير معروفة في الطلب',
        details: { unknownCodes },
      });
    }

    const existingRole = (await this.prisma.role.findUnique({
      where: { id: roleId },
      include: {
        rolePermissions: {
          include: { permission: true },
        },
      },
    })) as RoleWithPermissionsRow | null;

    if (!existingRole) {
      throw new NotFoundException({
        errorCode: 'RBAC_ROLE_NOT_FOUND',
        message: 'الدور الوظيفي غير موجود',
      });
    }

    if (
      existingRole.isSystem &&
      existingRole.baseRole === 'ADMIN' &&
      !dedupedCodes.includes(PERMISSIONS.ROLES_MANAGE)
    ) {
      throw new BadRequestException({
        errorCode: 'RBAC_ADMIN_LOCKOUT_PREVENTED',
        message: 'لا يمكن إزالة صلاحية إدارة الأدوار من دور مدير النظام الرئيسي',
      });
    }

    const beforeCodes = Array.from(
      new Set((existingRole.rolePermissions ?? []).map((rp) => rp.permission.code)),
    ).sort();

    let targetPermissions =
      dedupedCodes.length > 0
        ? await this.prisma.permission.findMany({
            where: { code: { in: dedupedCodes } },
          })
        : [];

    const existingPermCodes = new Set(targetPermissions.map((p) => p.code));
    const missingCodes = dedupedCodes.filter((code) => !existingPermCodes.has(code));
    if (missingCodes.length > 0) {
      for (const code of missingCodes) {
        const catalogEntry = PERMISSION_CATALOG.find((item) => item.code === code);
        if (!catalogEntry) continue;
        await this.prisma.permission.upsert({
          where: { code: catalogEntry.code },
          create: {
            code: catalogEntry.code,
            resource: catalogEntry.resource,
            action: catalogEntry.action,
            description: catalogEntry.description,
          },
          update: {},
        });
      }
      targetPermissions = await this.prisma.permission.findMany({
        where: { code: { in: dedupedCodes } },
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({
        where: { roleId },
      });

      if (targetPermissions.length > 0) {
        await tx.rolePermission.createMany({
          data: targetPermissions.map((perm) => ({
            roleId,
            permissionId: perm.id,
          })),
          skipDuplicates: true,
        });
      }
    });

    await this.auditService.record({
      actorUserId: actor?.userId ?? null,
      actorRole: actor?.actorRole ?? null,
      action: 'ROLE_PERMISSIONS_UPDATED',
      entityType: 'Role',
      entityId: roleId,
      beforeState: {
        roleKey: existingRole.key,
        permissions: beforeCodes,
      },
      afterState: {
        roleKey: existingRole.key,
        permissions: dedupedCodes,
      },
      ipAddress: actor?.ipAddress ?? null,
      userAgent: actor?.userAgent ?? null,
      traceId: actor?.traceId ?? null,
    });

    const refreshed = (await this.prisma.role.findUnique({
      where: { id: roleId },
      include: {
        rolePermissions: {
          include: { permission: true },
        },
      },
    })) as RoleWithPermissionsRow | null;

    if (!refreshed) {
      throw new NotFoundException({
        errorCode: 'RBAC_ROLE_NOT_FOUND',
        message: 'الدور الوظيفي غير موجود',
      });
    }

    return mapRoleSummary(refreshed);
  }
}
