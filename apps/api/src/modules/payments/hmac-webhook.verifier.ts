import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PaymentDomainError } from './payments.types';

function parseValidDate(input: Date | string | number): Date | null {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    const date = new Date(input);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof input === 'string') {
    if (input.trim() === '') return null;
    const date = new Date(input);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (input instanceof Date) {
    const date = new Date(input.getTime());
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

export interface VerifyHmacSignatureInput {
  rawBody: Buffer;
  signatureHeader: string | string[] | undefined;
  secret: string;
  encoding?: 'hex' | 'base64';
}

export interface ValidateWebhookTimestampOptions {
  nowUtc?: Date;
  maxAgeSeconds?: number;
  maxFutureSeconds?: number;
}

const DEFAULT_MAX_AGE_SECONDS = 300;
const DEFAULT_MAX_FUTURE_SECONDS = 120;
const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/i;

/**
 * Constant-time HMAC-SHA256 raw-body webhook verifier with replay timestamp window guards.
 */
@Injectable()
export class HmacWebhookVerifier {
  extractHeader(
    headers: Record<string, string | string[] | undefined>,
    candidateNames: readonly string[],
  ): string | undefined {
    const lowerLookup = new Map<string, string | string[] | undefined>();
    for (const [key, value] of Object.entries(headers)) {
      lowerLookup.set(key.toLowerCase(), value);
    }

    for (const name of candidateNames) {
      const value = lowerLookup.get(name.toLowerCase());
      if (Array.isArray(value)) {
        const first = value[0]?.trim();
        if (first) return first;
      } else if (typeof value === 'string' && value.trim().length > 0) {
        return value.trim();
      }
    }
    return undefined;
  }

  verifySignature(input: VerifyHmacSignatureInput): boolean {
    if (!Buffer.isBuffer(input.rawBody) || input.rawBody.length === 0) {
      return false;
    }
    if (!input.secret || input.secret.trim().length === 0) {
      return false;
    }

    const rawHeader = Array.isArray(input.signatureHeader)
      ? input.signatureHeader[0]
      : input.signatureHeader;
    if (typeof rawHeader !== 'string') {
      return false;
    }

    let normalizedSig = rawHeader.trim();
    if (normalizedSig.toLowerCase().startsWith('sha256=')) {
      normalizedSig = normalizedSig.slice('sha256='.length).trim();
    }
    if (!normalizedSig) {
      return false;
    }

    const encoding = input.encoding ?? 'hex';
    let receivedBuf: Buffer;
    if (encoding === 'hex') {
      if (!HEX_SHA256_PATTERN.test(normalizedSig)) {
        return false;
      }
      receivedBuf = Buffer.from(normalizedSig, 'hex');
    } else {
      receivedBuf = Buffer.from(normalizedSig, 'base64');
    }

    const expectedBuf = createHmac('sha256', input.secret).update(input.rawBody).digest();
    if (receivedBuf.length !== expectedBuf.length) {
      return false;
    }

    return timingSafeEqual(expectedBuf, receivedBuf);
  }

  validateEventTimestamp(
    timestampInput: Date | string | number,
    options?: ValidateWebhookTimestampOptions,
  ): Date {
    const parsed = parseValidDate(timestampInput);
    if (!parsed) {
      throw new PaymentDomainError(
        'PAYMENT_WEBHOOK_INVALID',
        401,
        'طابع وقت Webhook غير صالح',
      );
    }

    const nowMs = (options?.nowUtc ?? new Date()).getTime();
    const maxAgeMs = (options?.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS) * 1_000;
    const maxFutureMs = (options?.maxFutureSeconds ?? DEFAULT_MAX_FUTURE_SECONDS) * 1_000;

    if (parsed.getTime() < nowMs - maxAgeMs || parsed.getTime() > nowMs + maxFutureMs) {
      throw new PaymentDomainError(
        'PAYMENT_WEBHOOK_INVALID',
        401,
        'انتهت نافذة صلاحية طابع وقت Webhook',
      );
    }

    return parsed;
  }
}
