import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { UserAccountStatus } from '@prisma/client';
import { UserRole } from '@smart-fleet/shared/enums';
import { normalizeEgyptPhone } from '@smart-fleet/shared/schemas/booking';
import type { RequestContextData } from '../../common/decorators/request-context.decorator';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import {
  toPublicUser,
  type LoginInput,
  type PublicUserDto,
  type RegisterInput,
  type UserRowForDto,
} from './auth.schemas';
import { JwtTokenService } from './jwt.service';
import { PasswordService } from './password.service';

export interface AuthSessionResult {
  user: PublicUserDto;
  accessToken: string;
  expiresInSeconds: number;
  refreshToken: string;
  csrfToken: string;
  permissions: string[];
}

interface AuthUserRecord extends UserRowForDto {
  passwordHash: string;
}

interface SessionWithUserRecord {
  id: string;
  userId: string;
  refreshTokenHash: string;
  tokenFamilyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  user: AuthUserRecord | null;
}

const CONCURRENT_ROTATION_RACE = 'AUTH_CONCURRENT_REFRESH_RACE';

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

@Injectable()
export class AuthService {
  private dummyPasswordHashPromise: Promise<string> | null = null;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(JwtTokenService) private readonly jwtTokenService: JwtTokenService,
    @Inject(RbacService) private readonly rbacService: RbacService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  private getDummyPasswordHash(): Promise<string> {
    if (!this.dummyPasswordHashPromise) {
      this.dummyPasswordHashPromise = this.passwordService.hashPassword(
        'SmartFleetDummyTimingGuard_2026!',
      );
    }
    return this.dummyPasswordHashPromise;
  }

  private async createSessionTokens(
    user: UserRowForDto,
    tokenFamilyId: string,
    ctx: RequestContextData,
  ): Promise<AuthSessionResult> {
    const refreshToken = this.passwordService.generateOpaqueToken(48);
    const refreshTokenHash = this.passwordService.sha256Hex(refreshToken);
    const csrfToken = this.passwordService.generateOpaqueToken(32);
    const refreshTtlMs = this.jwtTokenService.getRefreshTtlMs();
    const expiresAt = new Date(Date.now() + refreshTtlMs);

    await this.prisma.userSession.create({
      data: {
        userId: user.id,
        refreshTokenHash,
        tokenFamilyId,
        userAgent: ctx.userAgent,
        ipAddress: ctx.ipAddress,
        expiresAt,
      },
    });

    const accessToken = this.jwtTokenService.signAccessToken({
      id: user.id,
      primaryRole: user.primaryRole,
    });
    const expiresInSeconds = this.jwtTokenService.getAccessTtlSeconds();
    const { permissions } = await this.rbacService.getUserAuthorization(user.id, user.primaryRole);

    return {
      user: toPublicUser(user),
      accessToken,
      expiresInSeconds,
      refreshToken,
      csrfToken,
      permissions,
    };
  }

  async register(input: RegisterInput, ctx: RequestContextData): Promise<AuthSessionResult> {
    const normalizedEmail = input.email ?? null;
    const duplicate = await this.prisma.user.findFirst({
      where: {
        OR: [
          { phone: input.phone },
          ...(normalizedEmail ? [{ email: normalizedEmail }] : []),
        ],
      },
    });

    if (duplicate) {
      throw new ConflictException({
        errorCode: 'AUTH_ACCOUNT_EXISTS',
        message: 'رقم الهاتف أو البريد الإلكتروني مسجل بالفعل',
      });
    }

    const passwordHash = await this.passwordService.hashPassword(input.password);
    let createdUser: UserRowForDto;
    try {
      createdUser = (await this.prisma.user.create({
        data: {
          email: normalizedEmail,
          phone: input.phone,
          passwordHash,
          fullName: input.fullName,
          primaryRole: UserRole.CUSTOMER,
          status: 'ACTIVE' as UserAccountStatus,
          preferredLocale: input.preferredLocale,
        },
      })) as UserRowForDto;
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException({
          errorCode: 'AUTH_ACCOUNT_EXISTS',
          message: 'رقم الهاتف أو البريد الإلكتروني مسجل بالفعل',
        });
      }
      throw err;
    }

    const tokenFamilyId = randomUUID();
    const sessionResult = await this.createSessionTokens(createdUser, tokenFamilyId, ctx);

    await this.auditService.record({
      actorUserId: createdUser.id,
      actorRole: UserRole.CUSTOMER,
      action: 'AUTH_REGISTERED',
      entityType: 'User',
      entityId: createdUser.id,
      afterState: {
        phone: createdUser.phone,
        email: createdUser.email,
        primaryRole: UserRole.CUSTOMER,
      },
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
      traceId: ctx.traceId,
    });

    return sessionResult;
  }

  private async findUserByIdentifier(identifier: string): Promise<AuthUserRecord | null> {
    const trimmed = identifier.trim();
    if (trimmed.includes('@')) {
      return (await this.prisma.user.findUnique({
        where: { email: trimmed.toLowerCase() },
        include: { driverProfile: { select: { id: true } } },
      })) as AuthUserRecord | null;
    }

    let normalizedPhone: string;
    try {
      normalizedPhone = normalizeEgyptPhone(trimmed);
    } catch {
      return null;
    }

    return (await this.prisma.user.findUnique({
      where: { phone: normalizedPhone },
      include: { driverProfile: { select: { id: true } } },
    })) as AuthUserRecord | null;
  }

  async login(input: LoginInput, ctx: RequestContextData): Promise<AuthSessionResult> {
    const user = await this.findUserByIdentifier(input.identifier);
    const hashToCheck = user?.passwordHash ?? (await this.getDummyPasswordHash());
    const passwordMatches = await this.passwordService.verifyPassword(input.password, hashToCheck);

    if (!user || !passwordMatches) {
      throw new UnauthorizedException({
        errorCode: 'AUTH_INVALID_CREDENTIALS',
        message: 'بيانات الدخول غير صحيحة',
      });
    }

    if (user.status !== 'ACTIVE') {
      await this.auditService.record({
        actorUserId: user.id,
        actorRole: user.primaryRole,
        action: 'AUTH_LOGIN_BLOCKED_INACTIVE',
        entityType: 'User',
        entityId: user.id,
        afterState: { status: user.status },
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
        traceId: ctx.traceId,
      });

      throw new ForbiddenException({
        errorCode: 'AUTH_ACCOUNT_INACTIVE',
        message: 'الحساب موقوف أو غير نشط حالياً',
      });
    }

    const updatedUser = (await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
      include: { driverProfile: { select: { id: true } } },
    })) as UserRowForDto;

    const tokenFamilyId = randomUUID();
    const sessionResult = await this.createSessionTokens(updatedUser, tokenFamilyId, ctx);

    await this.auditService.record({
      actorUserId: updatedUser.id,
      actorRole: updatedUser.primaryRole,
      action: 'AUTH_LOGIN_SUCCEEDED',
      entityType: 'User',
      entityId: updatedUser.id,
      afterState: { tokenFamilyId },
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
      traceId: ctx.traceId,
    });

    return sessionResult;
  }

  private async revokeSessionFamily(tokenFamilyId: string, now: Date): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: {
        tokenFamilyId,
        revokedAt: null,
      },
      data: {
        revokedAt: now,
      },
    });
  }

  async refresh(rawRefreshToken: string, ctx: RequestContextData): Promise<AuthSessionResult> {
    if (!rawRefreshToken || rawRefreshToken.trim().length === 0) {
      throw new UnauthorizedException({
        errorCode: 'AUTH_REFRESH_MISSING',
        message: 'جلسة الدخول غير موجودة',
      });
    }

    const tokenHash = this.passwordService.sha256Hex(rawRefreshToken);
    const session = (await this.prisma.userSession.findUnique({
      where: { refreshTokenHash: tokenHash },
      include: {
        user: {
          include: { driverProfile: { select: { id: true } } },
        },
      },
    })) as SessionWithUserRecord | null;

    if (!session || !session.user) {
      throw new UnauthorizedException({
        errorCode: 'AUTH_REFRESH_INVALID',
        message: 'جلسة الدخول غير صالحة',
      });
    }

    const now = new Date();
    if (session.revokedAt !== null) {
      await this.revokeSessionFamily(session.tokenFamilyId, now);
      await this.auditService.record({
        actorUserId: session.userId,
        actorRole: session.user.primaryRole,
        action: 'AUTH_REFRESH_REUSE_DETECTED',
        entityType: 'UserSession',
        entityId: session.tokenFamilyId,
        afterState: {
          compromisedSessionId: session.id,
          tokenFamilyId: session.tokenFamilyId,
        },
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
        traceId: ctx.traceId,
      });

      throw new UnauthorizedException({
        errorCode: 'AUTH_REFRESH_REUSE_DETECTED',
        message: 'تم اكتشاف إعادة استخدام رمز الجلسة؛ تم إنهاء الجلسة بالكامل',
      });
    }

    if (session.expiresAt.getTime() <= now.getTime()) {
      await this.prisma.userSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new UnauthorizedException({
        errorCode: 'AUTH_REFRESH_EXPIRED',
        message: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً',
      });
    }

    if (session.user.status !== 'ACTIVE') {
      await this.prisma.userSession.updateMany({
        where: { userId: session.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new UnauthorizedException({
        errorCode: 'AUTH_ACCOUNT_INACTIVE',
        message: 'الحساب موقوف أو غير نشط',
      });
    }

    const newRefreshToken = this.passwordService.generateOpaqueToken(48);
    const newRefreshTokenHash = this.passwordService.sha256Hex(newRefreshToken);
    const newCsrfToken = this.passwordService.generateOpaqueToken(32);
    const refreshTtlMs = this.jwtTokenService.getRefreshTtlMs();
    const newExpiresAt = new Date(now.getTime() + refreshTtlMs);

    try {
      await this.prisma.$transaction(async (tx) => {
        const nextSession = await tx.userSession.create({
          data: {
            userId: session.userId,
            refreshTokenHash: newRefreshTokenHash,
            tokenFamilyId: session.tokenFamilyId,
            userAgent: ctx.userAgent,
            ipAddress: ctx.ipAddress,
            expiresAt: newExpiresAt,
          },
        });

        const revokedOld = await tx.userSession.updateMany({
          where: {
            id: session.id,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
            replacedBySessionId: nextSession.id,
          },
        });

        if (revokedOld.count === 0) {
          throw new Error(CONCURRENT_ROTATION_RACE);
        }
      });
    } catch (error) {
      if (error instanceof Error && error.message === CONCURRENT_ROTATION_RACE) {
        await this.revokeSessionFamily(session.tokenFamilyId, now);
        await this.auditService.record({
          actorUserId: session.userId,
          actorRole: session.user.primaryRole,
          action: 'AUTH_REFRESH_REUSE_DETECTED',
          entityType: 'UserSession',
          entityId: session.tokenFamilyId,
          afterState: {
            compromisedSessionId: session.id,
            reason: 'CONCURRENT_REFRESH_RACE',
          },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
          traceId: ctx.traceId,
        });
        throw new UnauthorizedException({
          errorCode: 'AUTH_REFRESH_REUSE_DETECTED',
          message: 'تم اكتشاف تعارض في تجديد الجلسة؛ تم إنهاء الجلسة',
        });
      }
      throw error;
    }

    const accessToken = this.jwtTokenService.signAccessToken({
      id: session.user.id,
      primaryRole: session.user.primaryRole,
    });
    const expiresInSeconds = this.jwtTokenService.getAccessTtlSeconds();
    const { permissions } = await this.rbacService.getUserAuthorization(
      session.user.id,
      session.user.primaryRole,
    );

    await this.auditService.record({
      actorUserId: session.user.id,
      actorRole: session.user.primaryRole,
      action: 'AUTH_SESSION_ROTATED',
      entityType: 'UserSession',
      entityId: session.tokenFamilyId,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
      traceId: ctx.traceId,
    });

    return {
      user: toPublicUser(session.user),
      accessToken,
      expiresInSeconds,
      refreshToken: newRefreshToken,
      csrfToken: newCsrfToken,
      permissions,
    };
  }

  async logout(
    rawRefreshToken: string | undefined,
    ctx: RequestContextData,
  ): Promise<{ loggedOut: true }> {
    if (!rawRefreshToken) {
      return { loggedOut: true };
    }

    const tokenHash = this.passwordService.sha256Hex(rawRefreshToken);
    const session = (await this.prisma.userSession.findUnique({
      where: { refreshTokenHash: tokenHash },
      include: { user: true },
    })) as SessionWithUserRecord | null;

    if (session && session.revokedAt === null) {
      await this.prisma.userSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await this.auditService.record({
        actorUserId: session.userId,
        actorRole: session.user?.primaryRole ?? null,
        action: 'AUTH_LOGOUT',
        entityType: 'UserSession',
        entityId: session.id,
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
        traceId: ctx.traceId,
      });
    }

    return { loggedOut: true };
  }
}
