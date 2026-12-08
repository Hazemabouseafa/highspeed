import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isUniqueConstraintError } from '../../common/utils/prisma-errors';
import { PrismaService } from '../prisma/prisma.service';
import { idempotencyKeyHeaderSchema } from './bookings.schemas';

const DEFAULT_IDEMPOTENCY_TTL_SECONDS = 86_400; // 24 hours

export class IdempotencyConcurrentInsertError extends Error {
  constructor() {
    super('Concurrent idempotency key insertion detected');
    this.name = 'IdempotencyConcurrentInsertError';
  }
}

export interface IdempotencyExecuteParams<T> {
  userId: string;
  endpoint: string;
  idempotencyKey: string;
  payload: unknown;
  ttlSeconds?: number;
  nowUtc?: Date;
  runInTx: (tx: Prisma.TransactionClient) => Promise<{
    statusCode: number;
    body: T;
  }>;
}

export interface IdempotencyExecuteResult<T> {
  statusCode: number;
  body: T;
  replayed: boolean;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function computeCanonicalPayloadHash(payload: unknown): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(payload));
  return createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
}

@Injectable()
export class IdempotencyService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  validateIdempotencyKey(rawKey: string | string[] | undefined): string {
    const candidate = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    const parsed = idempotencyKeyHeaderSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new BadRequestException({
        errorCode: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'مفتاح عدم التكرار Idempotency-Key مطلوب ويجب أن يكون بين 1 و 128 حرفاً',
        details: parsed.error.issues.map((issue) => ({
          path: 'Idempotency-Key',
          message: issue.message,
          code: issue.code,
        })),
      });
    }
    return parsed.data;
  }

  async execute<T>(params: IdempotencyExecuteParams<T>): Promise<IdempotencyExecuteResult<T>> {
    const key = this.validateIdempotencyKey(params.idempotencyKey);
    const nowUtc = params.nowUtc ?? new Date();
    const ttlMs = Math.max(60, params.ttlSeconds ?? DEFAULT_IDEMPOTENCY_TTL_SECONDS) * 1000;
    const nextExpiresAt = new Date(nowUtc.getTime() + ttlMs);
    const requestHash = computeCanonicalPayloadHash(params.payload);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.idempotencyRecord.findUnique({
          where: {
            userId_endpoint_idempotencyKey: {
              userId: params.userId,
              endpoint: params.endpoint,
              idempotencyKey: key,
            },
          },
        });

        let placeholderId: string | null = null;

        if (existing) {
          if (existing.expiresAt.getTime() > nowUtc.getTime()) {
            if (existing.requestHash !== requestHash) {
              throw new ConflictException({
                errorCode: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
                message: 'تم استخدام مفتاح عدم التكرار مسبقاً مع بيانات طلب مختلفة',
              });
            }
            if (existing.responseStatus !== null && existing.responseBody !== null) {
              return {
                statusCode: existing.responseStatus,
                body: existing.responseBody as T,
                replayed: true,
              };
            }
            throw new ConflictException({
              errorCode: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
              message: 'يوجد طلب مماثل قيد التنفيذ بالفعل لهذا المفتاح',
            });
          }

          const refreshed = await tx.idempotencyRecord.updateMany({
            where: {
              id: existing.id,
              expiresAt: { lte: nowUtc },
            },
            data: {
              requestHash,
              responseStatus: null,
              responseBody: Prisma.JsonNull,
              expiresAt: nextExpiresAt,
            },
          });
          if (refreshed.count === 0) {
            throw new IdempotencyConcurrentInsertError();
          }
          placeholderId = existing.id;
        } else {
          try {
            const created = await tx.idempotencyRecord.create({
              data: {
                userId: params.userId,
                endpoint: params.endpoint,
                idempotencyKey: key,
                requestHash,
                responseStatus: null,
                responseBody: Prisma.DbNull,
                expiresAt: nextExpiresAt,
              },
            });
            placeholderId = created.id;
          } catch (err) {
            if (isUniqueConstraintError(err)) {
              throw new IdempotencyConcurrentInsertError();
            }
            throw err;
          }
        }

        const outcome = await params.runInTx(tx);
        const serializedBody = JSON.parse(JSON.stringify(outcome.body)) as T;

        await tx.idempotencyRecord.update({
          where: { id: placeholderId },
          data: {
            responseStatus: outcome.statusCode,
            responseBody: serializedBody as Prisma.InputJsonValue,
          },
        });

        return {
          statusCode: outcome.statusCode,
          body: serializedBody,
          replayed: false,
        };
      });
    } catch (error) {
      if (error instanceof IdempotencyConcurrentInsertError) {
        const committed = await this.prisma.idempotencyRecord.findUnique({
          where: {
            userId_endpoint_idempotencyKey: {
              userId: params.userId,
              endpoint: params.endpoint,
              idempotencyKey: key,
            },
          },
        });
        if (!committed) {
          throw new ConflictException({
            errorCode: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
            message: 'تعذر إتمام الطلب المتكرر، يرجى إعادة المحاولة',
          });
        }
        if (committed.requestHash !== requestHash) {
          throw new ConflictException({
            errorCode: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
            message: 'تم استخدام مفتاح عدم التكرار مسبقاً مع بيانات طلب مختلفة',
          });
        }
        if (committed.responseStatus !== null && committed.responseBody !== null) {
          return {
            statusCode: committed.responseStatus,
            body: committed.responseBody as T,
            replayed: true,
          };
        }
        throw new ConflictException({
          errorCode: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
          message: 'يوجد طلب مماثل قيد التنفيذ بالفعل لهذا المفتاح',
        });
      }
      throw error;
    }
  }
}
