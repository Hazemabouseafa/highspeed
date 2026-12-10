import type { UserRole } from '@smart-fleet/shared';

export const CSRF_COOKIE_NAME = 'sf_csrf_token';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const AUTH_NON_REFRESHABLE_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
]);

export interface ApiErrorEnvelope {
  statusCode?: number;
  errorCode?: string;
  message?: string;
  traceId?: string;
  timestamp?: string;
  details?: unknown;
}

export class ApiRequestError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;
  readonly traceId?: string;
  readonly timestamp?: string;
  readonly details?: unknown;

  constructor(params: {
    statusCode: number;
    errorCode: string;
    message: string;
    traceId?: string;
    timestamp?: string;
    details?: unknown;
  }) {
    super(params.message);
    this.name = 'ApiRequestError';
    this.statusCode = params.statusCode;
    this.errorCode = params.errorCode;
    this.traceId = params.traceId;
    this.timestamp = params.timestamp;
    this.details = params.details;
  }
}

export interface ApiUserDto {
  id: string;
  email: string | null;
  phone: string;
  fullName: string;
  primaryRole: UserRole;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  preferredLocale: string;
  driverId: string | null;
  roleKeys?: string[];
  permissions?: string[];
  emailVerifiedAt?: string | null;
  phoneVerifiedAt?: string | null;
  lastLoginAt?: string | null;
  createdAt?: string;
}

export interface AuthSessionResponse {
  user: ApiUserDto;
  accessToken: string;
  expiresInSeconds: number;
  permissions: string[];
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  body?: unknown;
  headers?: HeadersInit;
  query?: Record<string, string | number | boolean | undefined | null>;
  idempotencyKey?: string;
  signal?: AbortSignal;
  skipAuth?: boolean;
  skipAuthRefresh?: boolean;
}

type SessionRefreshListener = (session: AuthSessionResponse | null) => void;

// Access JWT stays exclusively in JS memory; refresh token lives in an HttpOnly cookie.
let inMemoryAccessToken: string | null = null;
let inFlightRefreshPromise: Promise<AuthSessionResponse | null> | null = null;
const sessionRefreshListeners = new Set<SessionRefreshListener>();

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token && token.trim().length > 0 ? token.trim() : null;
}

export function clearAccessToken(): void {
  inMemoryAccessToken = null;
}

export function subscribeSessionRefresh(listener: SessionRefreshListener): () => void {
  sessionRefreshListeners.add(listener);
  return () => {
    sessionRefreshListeners.delete(listener);
  };
}

function notifySessionRefresh(session: AuthSessionResponse | null): void {
  for (const listener of sessionRefreshListeners) {
    listener(session);
  }
}

export function resolveApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured && configured.length > 0) {
    const normalized = configured.replace(/\/+$/, '');
    if (normalized.startsWith('/') && typeof window === 'undefined') {
      const internalOrigin = (process.env.INTERNAL_API_ORIGIN ?? 'http://api:4000').replace(/\/+$/, '');
      return `${internalOrigin}${normalized}`;
    }
    return normalized;
  }
  return 'http://localhost:4000/api/v1';
}

export function readCookieValue(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) {
    return null;
  }

  const pairs = document.cookie.split(';');
  for (const rawPair of pairs) {
    const eqIndex = rawPair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = rawPair.slice(0, eqIndex).trim();
    if (key !== name) continue;
    const rawValue = rawPair.slice(eqIndex + 1).trim();
    if (!rawValue) return null;
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

export function getCsrfTokenFromCookie(): string | null {
  return readCookieValue(CSRF_COOKIE_NAME);
}

function normalizePath(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  return path.startsWith('/') ? path : `/${path}`;
}

function buildRequestUrl(
  path: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  const normalized = normalizePath(path);
  const rawUrl = /^https?:\/\//i.test(normalized)
    ? normalized
    : `${resolveApiBaseUrl()}${normalized}`;

  if (!query) {
    return rawUrl;
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  if (!qs) {
    return rawUrl;
  }
  return `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}${qs}`;
}

async function parseJsonSafely(res: Response): Promise<unknown> {
  if (res.status === 204) {
    return undefined;
  }
  const text = await res.text();
  if (!text) {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { message: text };
  }
}

function buildApiError(statusCode: number, payload: unknown): ApiRequestError {
  if (typeof payload === 'object' && payload !== null) {
    const envelope = payload as ApiErrorEnvelope;
    const errorCode =
      typeof envelope.errorCode === 'string' && envelope.errorCode.trim().length > 0
        ? envelope.errorCode.trim()
        : statusCode >= 500
          ? 'INTERNAL_SERVER_ERROR'
          : 'HTTP_ERROR';
    const message =
      typeof envelope.message === 'string' && envelope.message.trim().length > 0
        ? envelope.message.trim()
        : statusCode >= 500
          ? 'حدث خطأ في الخادم، يرجى المحاولة مجدداً'
          : 'تعذر إتمام الطلب';
    return new ApiRequestError({
      statusCode: typeof envelope.statusCode === 'number' ? envelope.statusCode : statusCode,
      errorCode,
      message,
      traceId: envelope.traceId,
      timestamp: envelope.timestamp,
      details: envelope.details,
    });
  }

  return new ApiRequestError({
    statusCode,
    errorCode: statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'HTTP_ERROR',
    message: statusCode >= 500 ? 'حدث خطأ في الخادم، يرجى المحاولة مجدداً' : 'تعذر إتمام الطلب',
  });
}

function isNonRefreshableAuthPath(path: string): boolean {
  const normalized = normalizePath(path).split('?')[0] ?? '';
  return AUTH_NON_REFRESHABLE_PATHS.has(normalized);
}

/**
 * Refreshes the short-lived access token via HttpOnly sf_refresh_token cookie + X-CSRF-Token.
 */
export async function refreshAccessSession(): Promise<AuthSessionResponse | null> {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  const csrfToken = getCsrfTokenFromCookie();
  if (!csrfToken) {
    clearAccessToken();
    notifySessionRefresh(null);
    return null;
  }

  inFlightRefreshPromise = (async () => {
    try {
      const headers = new Headers();
      headers.set('Accept', 'application/json');
      headers.set('X-CSRF-Token', csrfToken);

      const response = await fetch(`${resolveApiBaseUrl()}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers,
      });

      const payload = await parseJsonSafely(response);
      if (!response.ok) {
        clearAccessToken();
        notifySessionRefresh(null);
        return null;
      }

      const session = payload as AuthSessionResponse;
      if (session?.accessToken) {
        setAccessToken(session.accessToken);
        notifySessionRefresh(session);
        return session;
      }
      clearAccessToken();
      notifySessionRefresh(null);
      return null;
    } catch {
      return null;
    } finally {
      inFlightRefreshPromise = null;
    }
  })();

  return inFlightRefreshPromise;
}

async function executeRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
  hasRetried = false,
): Promise<T> {
  const method = options.method ?? 'GET';
  const url = buildRequestUrl(path, options.query);
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');

  if (!options.skipAuth && inMemoryAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  if (MUTATING_METHODS.has(method)) {
    const csrfToken = getCsrfTokenFromCookie();
    if (csrfToken && !headers.has('X-CSRF-Token')) {
      headers.set('X-CSRF-Token', csrfToken);
    }
  }

  if (options.idempotencyKey) {
    headers.set('Idempotency-Key', options.idempotencyKey);
  }

  let serializedBody: BodyInit | undefined;
  if (options.body !== undefined) {
    if (typeof FormData !== 'undefined' && options.body instanceof FormData) {
      serializedBody = options.body;
    } else if (typeof options.body === 'string') {
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      serializedBody = options.body;
    } else {
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      serializedBody = JSON.stringify(options.body);
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      credentials: 'include',
      headers,
      ...(serializedBody !== undefined ? { body: serializedBody } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (err) {
    if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      const msg = err instanceof Error && err.message ? err.message : 'The operation was aborted.';
      throw new DOMException(msg, 'AbortError');
    }
    throw new ApiRequestError({
      statusCode: 0,
      errorCode: 'NETWORK_ERROR',
      message: 'تعذر الاتصال بالخادم، تحقق من اتصال الشبكة',
    });
  }

  const payload = await parseJsonSafely(response);

  if (
    response.status === 401 &&
    !hasRetried &&
    !options.skipAuth &&
    !options.skipAuthRefresh &&
    !isNonRefreshableAuthPath(path)
  ) {
    const refreshed = await refreshAccessSession();
    if (refreshed?.accessToken) {
      return executeRequest<T>(path, options, true);
    }
  }

  if (!response.ok) {
    throw buildApiError(response.status, payload);
  }

  return payload as T;
}

export const apiClient = {
  request<T>(path: string, options?: ApiRequestOptions): Promise<T> {
    return executeRequest<T>(path, options, false);
  },
  get<T>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'body'>): Promise<T> {
    return executeRequest<T>(path, { ...options, method: 'GET' }, false);
  },
  post<T>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return executeRequest<T>(path, { ...options, method: 'POST', body }, false);
  },
  put<T>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return executeRequest<T>(path, { ...options, method: 'PUT', body }, false);
  },
  patch<T>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return executeRequest<T>(path, { ...options, method: 'PATCH', body }, false);
  },
  delete<T>(path: string, options?: Omit<ApiRequestOptions, 'method'>): Promise<T> {
    return executeRequest<T>(path, { ...options, method: 'DELETE' }, false);
  },
};
