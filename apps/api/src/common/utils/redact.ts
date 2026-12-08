export const REDACTED_VALUE = '[REDACTED]';

const SENSITIVE_KEY_PATTERN =
  /pass(word)?|secret|token|api[-_]?key|private[-_]?key|authorization|cookie|credential/i;

const SENSITIVE_URI_PATTERN = /\b(postgres(?:ql)?|rediss?):\/\/[^\s'"`]+/gi;
const SENSITIVE_ASSIGNMENT_PATTERN =
  /\b(ITRACK_[A-Z0-9_]+|JWT_[A-Z0-9_]+|DATABASE_URL|REDIS_URL|PAYMENT_WEBHOOK_SECRET|password|secret|token|api[_-]?key)\s*[:=]\s*[^\s,;'"`]+/gi;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const SQL_SNIPPET_PATTERN =
  /\b(?:SELECT\s+.+?\s+FROM\s+\S+|INSERT\s+INTO\s+\S+|UPDATE\s+\S+\s+SET\s+|DELETE\s+FROM\s+\S+)/gi;

function sanitizeStringValue(value: string): string {
  return value.replace(SENSITIVE_URI_PATTERN, '[REDACTED_URI]');
}

export function sanitizeErrorMessage(message: string): string {
  return message
    .replace(SENSITIVE_URI_PATTERN, '[REDACTED_URI]')
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(SENSITIVE_ASSIGNMENT_PATTERN, '$1=[REDACTED]')
    .replace(SQL_SNIPPET_PATTERN, '[REDACTED_SQL]');
}

function isPlainOrRecordObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return false;
  if (value instanceof Date || value instanceof RegExp) return false;
  return true;
}

/**
 * Recursively redacts sensitive keys (passwords, secrets, tokens, API keys)
 * and connection-string URIs so audit logs never persist raw credentials.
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
