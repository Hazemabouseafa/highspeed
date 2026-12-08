import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type AuditLog } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import { redactSensitiveData } from '../../common/utils/redact';
import { PrismaService } from '../prisma/prisma.service';

export interface RecordAuditInput {
  actorUserId?: string | null;
  actorRole?: UserRole | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

export interface QueryAuditLogsInput {
  action?: string;
  entityType?: string;
  actorUserId?: string;
  entityId?: string;
  page: number;
  limit: number;
}

export interface PaginatedAuditLogsResponse {
  items: AuditLog[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

function toAuditJsonValue(
  value: unknown,
): Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return redactSensitiveData(value) as Prisma.InputJsonValue;
}

function clampNullable(value: string | null | undefined, maxLength: number): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLength) : null;
}

@Injectable()
export class AuditService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async record(input: RecordAuditInput, tx?: Prisma.TransactionClient): Promise<AuditLog> {
    const beforeState = toAuditJsonValue(input.beforeState);
    const afterState = toAuditJsonValue(input.afterState);
    const client = tx ?? this.prisma;

    return client.auditLog.create({
      data: {
        actorUserId: input.actorUserId ?? null,
        actorRole: input.actorRole ?? null,
        action: input.action.trim().slice(0, 120),
        entityType: input.entityType.trim().slice(0, 80),
        entityId: clampNullable(input.entityId, 120),
        ...(beforeState !== undefined ? { beforeState } : {}),
        ...(afterState !== undefined ? { afterState } : {}),
        ipAddress: clampNullable(input.ipAddress, 64),
        userAgent: clampNullable(input.userAgent, 512),
        traceId: clampNullable(input.traceId, 128),
      },
    });
  }

  async queryLogs(query: QueryAuditLogsInput): Promise<PaginatedAuditLogsResponse> {
    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: query.action } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      items,
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }
}
