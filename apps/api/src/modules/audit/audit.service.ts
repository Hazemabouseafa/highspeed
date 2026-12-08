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

  async record(input: RecordAuditInput): Promise<AuditLog> {
    const beforeState = toAuditJsonValue(input.beforeState);
    const afterState = toAuditJsonValue(input.afterState);

    return this.prisma.auditLog.create({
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
}
