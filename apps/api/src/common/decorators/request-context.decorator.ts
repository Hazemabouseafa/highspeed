import { randomUUID } from 'node:crypto';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

export interface RequestContextData {
  ipAddress: string | null;
  userAgent: string | null;
  traceId: string;
}

interface RequestWithTrace extends Request {
  __traceId?: string;
}

const TRACE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function sanitizeHeaderValue(raw: string | string[] | undefined, maxLength: number): string | null {
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (typeof first !== 'string') return null;

  let cleaned = '';
  for (let i = 0; i < first.length; i += 1) {
    const code = first.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += first[i] ?? '';
    }
  }
  const trimmed = cleaned.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

export function extractTraceId(req: Request): string {
  const typedReq = req as RequestWithTrace;
  if (typedReq.__traceId) {
    return typedReq.__traceId;
  }

  const headerTrace = sanitizeHeaderValue(req.headers['x-request-id'], 128);
  const traceId = headerTrace && TRACE_ID_PATTERN.test(headerTrace) ? headerTrace : randomUUID();
  typedReq.__traceId = traceId;
  return traceId;
}

export function extractRequestContext(req: Request): RequestContextData {
  const forwardedFor = sanitizeHeaderValue(req.headers['x-forwarded-for'], 256);
  const firstForwardedIp = forwardedFor ? forwardedFor.split(',')[0]?.trim() : undefined;
  const rawIp = firstForwardedIp || req.ip || req.socket?.remoteAddress || undefined;
  const ipAddress = rawIp ? sanitizeHeaderValue(rawIp, 64) : null;
  const userAgent = sanitizeHeaderValue(req.headers['user-agent'], 512);
  const traceId = extractTraceId(req);

  return {
    ipAddress,
    userAgent,
    traceId,
  };
}

export const RequestContext = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestContextData => {
    const req = ctx.switchToHttp().getRequest<Request>();
    return extractRequestContext(req);
  },
);
