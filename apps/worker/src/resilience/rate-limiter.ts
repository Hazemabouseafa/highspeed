export interface TokenBucketRateLimiterOptions {
  maxRequestsPerMinute: number;
  burstCapacity?: number;
  now?: () => number;
}

export interface RateLimitConsumeResult {
  allowed: boolean;
  remainingTokens: number;
  retryAfterMs: number;
}

export interface RateLimiterState {
  availableTokens: number;
  capacity: number;
  cooldownRemainingMs: number;
}

const MAX_RETRY_AFTER_MS = 3_600_000;

export function parseRetryAfterMs(
  retryAfter: number | string | Date,
  nowMs: number,
): number {
  if (typeof retryAfter === 'number') {
    if (!Number.isFinite(retryAfter) || retryAfter <= 0) return 0;
    return Math.min(MAX_RETRY_AFTER_MS, Math.ceil(retryAfter * 1_000));
  }
  if (retryAfter instanceof Date) {
    const delta = retryAfter.getTime() - nowMs;
    return delta > 0 ? Math.min(MAX_RETRY_AFTER_MS, delta) : 0;
  }
  const trimmed = retryAfter.trim();
  if (!trimmed) return 0;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds > 0
      ? Math.min(MAX_RETRY_AFTER_MS, Math.ceil(seconds * 1_000))
      : 0;
  }
  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs) && parsedDateMs > nowMs) {
    return Math.min(MAX_RETRY_AFTER_MS, parsedDateMs - nowMs);
  }
  return 0;
}

export class TokenBucketRateLimiter {
  private readonly capacity: number;
  private readonly refillRatePerMs: number;
  private readonly now: () => number;
  private availableTokens: number;
  private lastRefillMs: number;
  private cooldownUntilMs = 0;

  constructor(options: TokenBucketRateLimiterOptions) {
    if (!Number.isFinite(options.maxRequestsPerMinute) || options.maxRequestsPerMinute < 1) {
      throw new RangeError('maxRequestsPerMinute must be >= 1');
    }
    const burst = options.burstCapacity ?? options.maxRequestsPerMinute;
    if (!Number.isFinite(burst) || burst < 1) {
      throw new RangeError('burstCapacity must be >= 1');
    }

    this.capacity = burst;
    this.refillRatePerMs = options.maxRequestsPerMinute / 60_000;
    this.now = options.now ?? Date.now;
    this.availableTokens = this.capacity;
    this.lastRefillMs = this.now();
  }

  tryConsume(tokens = 1): RateLimitConsumeResult {
    if (!Number.isFinite(tokens) || tokens <= 0) {
      throw new RangeError('tokens must be a positive number');
    }

    const nowMs = this.now();
    this.refill(nowMs);

    if (nowMs < this.cooldownUntilMs) {
      return {
        allowed: false,
        remainingTokens: this.availableTokens,
        retryAfterMs: this.cooldownUntilMs - nowMs,
      };
    }

    if (this.availableTokens >= tokens) {
      this.availableTokens -= tokens;
      return {
        allowed: true,
        remainingTokens: this.availableTokens,
        retryAfterMs: 0,
      };
    }

    const deficit = tokens - this.availableTokens;
    const retryAfterMs = Math.max(1, Math.ceil(deficit / this.refillRatePerMs));
    return {
      allowed: false,
      remainingTokens: this.availableTokens,
      retryAfterMs,
    };
  }

  applyRetryAfter(retryAfter: number | string | Date): number {
    const nowMs = this.now();
    this.refill(nowMs);
    const delayMs = parseRetryAfterMs(retryAfter, nowMs);
    if (delayMs > 0) {
      this.cooldownUntilMs = Math.max(this.cooldownUntilMs, nowMs + delayMs);
    }
    return delayMs;
  }

  getState(): RateLimiterState {
    const nowMs = this.now();
    this.refill(nowMs);
    return {
      availableTokens: this.availableTokens,
      capacity: this.capacity,
      cooldownRemainingMs: Math.max(0, this.cooldownUntilMs - nowMs),
    };
  }

  private refill(nowMs: number): void {
    if (nowMs <= this.lastRefillMs) {
      return;
    }
    const elapsedMs = nowMs - this.lastRefillMs;
    this.availableTokens = Math.min(
      this.capacity,
      this.availableTokens + elapsedMs * this.refillRatePerMs,
    );
    this.lastRefillMs = nowMs;
  }
}
