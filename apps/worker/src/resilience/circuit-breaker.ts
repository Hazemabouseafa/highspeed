import { GpsErrorCode } from '@smart-fleet/shared/enums';
import { redactSensitiveText } from '../common/redact';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  baseCooldownMs?: number;
  maxCooldownMs?: number;
  jitterRatio?: number;
  now?: () => number;
  random?: () => number;
  extraSecrets?: readonly (string | null | undefined)[];
}

export interface CircuitCanExecuteResult {
  allowed: boolean;
  state: CircuitState;
  retryAfterMs: number;
}

export interface CircuitBreakerSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorAt: Date | null;
  lastSuccessAt: Date | null;
  nextAttemptAt: Date | null;
}

function extractErrorCode(error: unknown, explicitCode?: string): string {
  if (explicitCode && explicitCode.trim().length > 0) {
    return explicitCode.trim().slice(0, 64);
  }
  if (error && typeof error === 'object') {
    const record = error as { errorCode?: unknown; code?: unknown };
    if (typeof record.errorCode === 'string' && record.errorCode.trim().length > 0) {
      return record.errorCode.trim().slice(0, 64);
    }
    if (typeof record.code === 'string' && record.code.trim().length > 0) {
      return record.code.trim().slice(0, 64);
    }
  }
  return GpsErrorCode.GPS_PROVIDER_UNAVAILABLE;
}

export class CircuitBreaker {
  private readonly failureThreshold: number;
  private readonly baseCooldownMs: number;
  private readonly maxCooldownMs: number;
  private readonly jitterRatio: number;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly extraSecrets: readonly (string | null | undefined)[];

  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private openCycles = 0;
  private halfOpenInFlight = false;
  private nextAttemptAtMs: number | null = null;
  private lastErrorCode: string | null = null;
  private lastErrorMessage: string | null = null;
  private lastErrorAtMs: number | null = null;
  private lastSuccessAtMs: number | null = null;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 5);
    this.baseCooldownMs = Math.max(100, options.baseCooldownMs ?? 15_000);
    this.maxCooldownMs = Math.max(this.baseCooldownMs, options.maxCooldownMs ?? 300_000);
    this.jitterRatio = Math.min(1, Math.max(0, options.jitterRatio ?? 0.2));
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.extraSecrets = options.extraSecrets ?? [];
  }

  canExecute(): CircuitCanExecuteResult {
    const nowMs = this.now();

    if (this.state === 'CLOSED') {
      return { allowed: true, state: 'CLOSED', retryAfterMs: 0 };
    }

    if (this.state === 'OPEN') {
      if (this.nextAttemptAtMs !== null && nowMs >= this.nextAttemptAtMs) {
        this.state = 'HALF_OPEN';
        this.halfOpenInFlight = true;
        return { allowed: true, state: 'HALF_OPEN', retryAfterMs: 0 };
      }
      const retryAfterMs = this.nextAttemptAtMs !== null ? Math.max(1, this.nextAttemptAtMs - nowMs) : this.baseCooldownMs;
      return { allowed: false, state: 'OPEN', retryAfterMs };
    }

    // HALF_OPEN permits one probe request at a time
    if (!this.halfOpenInFlight) {
      this.halfOpenInFlight = true;
      return { allowed: true, state: 'HALF_OPEN', retryAfterMs: 0 };
    }
    return { allowed: false, state: 'HALF_OPEN', retryAfterMs: 1_000 };
  }

  /**
   * Releases the HALF_OPEN in-flight probe lock when execution is aborted before
   * issuing a provider request (e.g. rate-limiter denial or pre-probe error),
   * without modifying failure counters or cooldown state.
   */
  releaseHalfOpenProbe(): void {
    if (this.state === 'HALF_OPEN') {
      this.halfOpenInFlight = false;
    }
  }

  recordSuccess(): CircuitBreakerSnapshot {
    const nowMs = this.now();
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openCycles = 0;
    this.halfOpenInFlight = false;
    this.nextAttemptAtMs = null;
    this.lastErrorCode = null;
    this.lastErrorMessage = null;
    this.lastSuccessAtMs = nowMs;
    return this.getSnapshot();
  }

  recordFailure(error: unknown, explicitErrorCode?: string): CircuitBreakerSnapshot {
    const nowMs = this.now();
    const rawMsg = error instanceof Error ? error.message : 'GPS provider failure';
    this.lastErrorMessage = redactSensitiveText(rawMsg, this.extraSecrets).slice(0, 500);
    this.lastErrorCode = extractErrorCode(error, explicitErrorCode);
    this.lastErrorAtMs = nowMs;
    this.consecutiveFailures += 1;

    if (this.state === 'HALF_OPEN' || this.consecutiveFailures >= this.failureThreshold) {
      const rawDelay = Math.min(this.maxCooldownMs, this.baseCooldownMs * 2 ** this.openCycles);
      const jitterFactor = Math.min(1, Math.max(0, this.random())) * this.jitterRatio;
      const cooldownMs = Math.max(
        1,
        Math.min(this.maxCooldownMs, Math.round(rawDelay * (1 + jitterFactor))),
      );

      this.state = 'OPEN';
      this.halfOpenInFlight = false;
      this.nextAttemptAtMs = nowMs + cooldownMs;
      this.openCycles = Math.min(this.openCycles + 1, 10);
    }

    return this.getSnapshot();
  }

  getSnapshot(): CircuitBreakerSnapshot {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      lastErrorCode: this.lastErrorCode,
      lastErrorMessage: this.lastErrorMessage,
      lastErrorAt: this.lastErrorAtMs !== null ? new Date(this.lastErrorAtMs) : null,
      lastSuccessAt: this.lastSuccessAtMs !== null ? new Date(this.lastSuccessAtMs) : null,
      nextAttemptAt: this.nextAttemptAtMs !== null ? new Date(this.nextAttemptAtMs) : null,
    };
  }
}
