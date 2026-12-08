export const REDACTED_VALUE = '[REDACTED]';

const SENSITIVE_KEY_PATTERN =
  /pass(word)?|secret|token|api[-_]?key|private[-_]?key|authorization|cookie|credential/i;

const DB_OR_REDIS_URI_PATTERN = /\b(?:postgres(?:ql)?|rediss?):\/\/[^\s'"`]+/gi;
const CREDENTIALED_URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@'"`]+:[^\s/@'"`]+@[^\s'"`]+/gi;
const QUERY_SECRET_PATTERN =
  /([?&](?:access_token|refresh_token|id_token|token|secret|api[_-]?key|password|pass|signature|sig|auth|cookie|session|credential|key)=)([^&#\s'"`]+)/gi;
const COOKIE_ASSIGNMENT_PATTERN =
  /\b((?:set-)?cookie)\s*[:=]\s*(?:"[^"]*"|'[^']*'|`[^`]*`|[^\r\n,;]+)/gi;
const SENSITIVE_ASSIGNMENT_PATTERN =
  /\b(ITRACK_[A-Z0-9_]+|JWT_[A-Z0-9_]+|PAYMENT_[A-Z0-9_]+|GOOGLE_MAPS_[A-Z0-9_]+|x-goog-api-key|DATABASE_URL|REDIS_URL|passwordHash|password_hash|password|refreshToken|refresh_token|accessToken|access_token|privateKey|private_key|apiKey|api_key|webhookSecret|webhook_secret|authorization|secret|token)\s*[:=]\s*(?:"[^"]*"|'[^']*'|`[^`]*`|(?:(?:Bearer|Basic)\s+)?[^\s,;'"`&#]+)/gi;
const AUTH_SCHEME_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi;
const SQL_SNIPPET_PATTERN =
  /\b(?:SELECT\s+.+?\s+FROM\s+\S+|INSERT\s+INTO\s+\S+|UPDATE\s+\S+\s+SET\s+|DELETE\s+FROM\s+\S+)/gi;

function sanitizeCredentialsInText(text: string): string {
  return text
    .replace(DB_OR_REDIS_URI_PATTERN, '[REDACTED_URI]')
    .replace(CREDENTIALED_URL_PATTERN, '[REDACTED_URI]')
    .replace(QUERY_SECRET_PATTERN, '$1[REDACTED]')
    .replace(COOKIE_ASSIGNMENT_PATTERN, '$1=[REDACTED]')
    .replace(SENSITIVE_ASSIGNMENT_PATTERN, '$1=[REDACTED]')
    .replace(AUTH_SCHEME_PATTERN, '$1 [REDACTED]');
}

function sanitizeStringValue(value: string): string {
  return sanitizeCredentialsInText(value);
}

export function sanitizeErrorMessage(message: string): string {
  return sanitizeCredentialsInText(message).replace(SQL_SNIPPET_PATTERN, '[REDACTED_SQL]');
}

/**
 * Redacts credentials, URLs, SQL snippets, and optional known literal secret strings from text.
 */
export function redactSensitiveText(
  text: string,
  extraSecrets?: readonly (string | null | undefined)[],
): string {
  let sanitized = sanitizeErrorMessage(text);
  if (extraSecrets && extraSecrets.length > 0) {
    const distinctSecrets = Array.from(
      new Set(
        extraSecrets
          .filter((secret): secret is string => typeof secret === 'string' && secret.trim().length >= 3)
          .map((secret) => secret.trim()),
      ),
    ).sort((a, b) => b.length - a.length);

    for (const secret of distinctSecrets) {
      if (sanitized.includes(secret)) {
        sanitized = sanitized.split(secret).join(REDACTED_VALUE);
      }
    }
  }
  return sanitized;
}

function isPlainOrRecordObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return false;
  if (value instanceof Date || value instanceof RegExp) return false;
  return true;
}

/**
 * Recursively redacts sensitive keys (passwords, secrets, tokens, API keys)
 * and credentialed strings/URIs so audit logs and error details never persist raw credentials.
 */
export function redactSensitiveData(
  value: unknown,
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return sanitizeStringValue(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    return value.map((item) => redactSensitiveData(item, seen));
  }
  if (isPlainOrRecordObject(value)) {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);

    const withToJson = value as { toJSON?: () => unknown };
    if (typeof withToJson.toJSON === 'function') {
      const serialized = withToJson.toJSON();
      if (serialized !== value) {
        return redactSensitiveData(serialized, seen);
      }
    }

    const result: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        result[key] = REDACTED_VALUE;
      } else {
        result[key] = redactSensitiveData(entryValue, seen);
      }
    }
    return result;
  }

  return String(value);
}
