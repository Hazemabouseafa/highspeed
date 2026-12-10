import type { IncomingHttpHeaders } from 'node:http';
import { normalizeCorsOriginEntry } from '../../config/env';

const SAFE_HOST_HEADER = /^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(:\d{1,5})?$/;

export function readFirstHttpHeader(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const first = value.split(',')[0]?.trim();
  return first && first.length > 0 ? first : null;
}

export function resolveRequestProto(
  headers: IncomingHttpHeaders,
  socketEncrypted?: boolean,
): 'http' | 'https' {
  const forwarded = readFirstHttpHeader(headers['x-forwarded-proto'])?.toLowerCase();
  if (forwarded === 'https' || forwarded === 'http') {
    return forwarded;
  }
  return socketEncrypted ? 'https' : 'http';
}

export function resolveExpectedSelfOrigin(
  headers: IncomingHttpHeaders,
  socketEncrypted?: boolean,
): string | null {
  const rawHost = readFirstHttpHeader(headers['x-forwarded-host']) ?? readFirstHttpHeader(headers.host);
  if (!rawHost || !SAFE_HOST_HEADER.test(rawHost)) {
    return null;
  }
  const proto = resolveRequestProto(headers, socketEncrypted);
  try {
    return normalizeCorsOriginEntry(`${proto}://${rawHost}`);
  } catch {
    return null;
  }
}

export function isSameOriginHttpRequest(
  origin: string | undefined,
  headers: IncomingHttpHeaders,
  socketEncrypted?: boolean,
): boolean {
  if (!origin) return false;
  let normalizedOrigin: string;
  try {
    normalizedOrigin = normalizeCorsOriginEntry(origin);
  } catch {
    return false;
  }
  if (normalizedOrigin === '*') return false;
  const expectedSelf = resolveExpectedSelfOrigin(headers, socketEncrypted);
  return expectedSelf !== null && normalizedOrigin === expectedSelf;
}
