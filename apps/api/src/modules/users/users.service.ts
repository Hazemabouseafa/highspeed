import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, UserAccountStatus } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import { AuditService } from '../audit/audit.service';
import { toPublicUser, type PublicUserDto, type UserRowForDto } from '../auth/auth.schemas';
import { PrismaService } from '../prisma/prisma.service';
import type { ListUsersQuery, UpdateUserStatusInput } from './users.schemas';

export interface PaginatedUsersResponse {
  items: PublicUserDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface UsersActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

const SAFE_USER_SELECT = {
  id: true,
  email: true,
  phone: true,
  fullName: true,
  primaryRole: true,
  status: true,
  preferredLocale: true,
  emailVerifiedAt: true,
  phoneVerifiedAt: true,
  lastLoginAt: true,
  createdAt: true,
  driverProfile: {
    select: { id: true },
  },
} as const;

@Injectable()
export class UsersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listUsers(query: ListUsersQuery): Promise<PaginatedUsersResponse> {
    const where: Prisma.UserWhereInput = {
      ...(query.role ? { primaryRole: query.role } : {}),
      ...(query.status ? { status: query.status as UserAccountStatus } : {}),
      ...(query.search
        ? {
            OR: [
              { fullName: { contains: query.search, mode: 'insensitive' } },
              { phone: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: SAFE_USER_SELECT,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items: (rows as unknown as UserRowForDto[]).map((row) => toPublicUser(row)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async updateUserStatus(
    userId: string,
    input: UpdateUserStatusInput,
    actor: UsersActorContext,
  ): Promise<PublicUserDto> {
    if (actor.userId && actor.userId === userId && input.status !== 'ACTIVE') {
      throw new BadRequestException({
        errorCode: 'USER_SELF_DEACTIVATION_FORBIDDEN',
        message: 'لا يمكنك إيقاف أو أرشفة حسابك الشخصي',
      });
    }

    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: SAFE_USER_SELECT,
    });

    if (!existing) {
      throw new NotFoundException({
        errorCode: 'USER_NOT_FOUND',
        message: 'المستخدم غير موجود',
      });
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const nextUser = await tx.user.update({
        where: { id: userId },
        data: {
          status: input.status as UserAccountStatus,
          archivedAt: input.status === 'ARCHIVED' ? now : null,
        },
        select: SAFE_USER_SELECT,
      });

      if (input.status === 'SUSPENDED' || input.status === 'ARCHIVED') {
        await tx.userSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });
      }

      return nextUser;
    });

    await this.auditService.record({
      actorUserId: actor.userId ?? null,
      actorRole: actor.actorRole ?? null,
      action: 'USER_STATUS_UPDATED',
      entityType: 'User',
      entityId: userId,
      beforeState: { status: existing.status },
      afterState: {
        status: updated.status,
        ...(input.reason ? { reason: input.reason } : {}),
      },
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      traceId: actor.traceId ?? null,
    });

    return toPublicUser(updated as unknown as UserRowForDto);
  }
}
