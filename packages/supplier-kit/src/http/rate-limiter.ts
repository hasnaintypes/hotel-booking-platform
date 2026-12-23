export type SupplierRateLimiterConfig = {
  /** Maximum burst tokens in the bucket. */
  readonly capacity: number;
  /** Tokens replenished per second. */
  readonly refillPerSecond: number;
};

export type SupplierRateLimiterSnapshot = {
  readonly tokens: number;
  readonly updatedAt: number;
};

export type SupplierRateLimitDecision =
  | { readonly allowed: true; readonly remainingTokens: number; readonly retryAfterMs: 0 }
  | { readonly allowed: false; readonly remainingTokens: number; readonly retryAfterMs: number };

/**
 * Persistence boundary for token-bucket state. In-memory by default; a shared store can be
 * supplied if #79 justifies multi-instance rate limiting.
 */
export interface SupplierRateLimiterStore {
  get(
    key: string,
  ): SupplierRateLimiterSnapshot | undefined | Promise<SupplierRateLimiterSnapshot | undefined>;
  set(key: string, snapshot: SupplierRateLimiterSnapshot): void | Promise<void>;
}

export class InMemorySupplierRateLimiterStore implements SupplierRateLimiterStore {
  private readonly buckets = new Map<string, SupplierRateLimiterSnapshot>();

  get(key: string): SupplierRateLimiterSnapshot | undefined {
    const snapshot = this.buckets.get(key);
    return snapshot ? { ...snapshot } : undefined;
  }

  set(key: string, snapshot: SupplierRateLimiterSnapshot): void {
    this.buckets.set(key, { ...snapshot });
  }

  delete(key: string): void {
    this.buckets.delete(key);
  }

  clear(): void {
    this.buckets.clear();
  }
}

/** Token bucket that reports how long a caller must wait when no token is available. */
export class SupplierTokenBucket {
  private readonly capacity: number;
  private readonly refillPerSecond: number;
  private readonly store: SupplierRateLimiterStore;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly key: string,
    config: SupplierRateLimiterConfig,
    store: SupplierRateLimiterStore = new InMemorySupplierRateLimiterStore(),
  ) {
    if (!key.trim()) throw new Error("Rate limiter key is required");
    if (!Number.isFinite(config.capacity) || config.capacity <= 0) {
      throw new Error("Rate limiter capacity must be a positive finite number");
    }
    if (!Number.isFinite(config.refillPerSecond) || config.refillPerSecond <= 0) {
      throw new Error("Rate limiter refillPerSecond must be a positive finite number");
    }
    this.capacity = config.capacity;
    this.refillPerSecond = config.refillPerSecond;
    this.store = store;
  }

  /**
   * Attempt to consume one token at `now` (milliseconds). When denied, `retryAfterMs` is the
   * time until one token is available. State is serialized within the instance.
   */
  async tryAcquire(now: number): Promise<SupplierRateLimitDecision> {
    return this.enqueue(async () => {
      const stored = await this.store.get(this.key);
      const storedTokens = stored?.tokens ?? this.capacity;
      const storedUpdatedAt = stored?.updatedAt ?? now;
      const elapsedMs = Math.max(0, now - storedUpdatedAt);
      const refilled = storedTokens + (elapsedMs / 1000) * this.refillPerSecond;
      const tokens = Math.min(this.capacity, refilled);

      if (tokens >= 1) {
        const remainingTokens = tokens - 1;
        await this.write(remainingTokens, now);
        return { allowed: true, remainingTokens, retryAfterMs: 0 };
      }

      await this.write(tokens, now);
      const retryAfterMs = Math.max(1, Math.ceil(((1 - tokens) / this.refillPerSecond) * 1000));
      return { allowed: false, remainingTokens: tokens, retryAfterMs };
    });
  }

  async getSnapshot(now: number): Promise<SupplierRateLimiterSnapshot> {
    return this.enqueue(async () => {
      const stored = await this.store.get(this.key);
      if (!stored) return { tokens: this.capacity, updatedAt: now };
      const elapsedMs = Math.max(0, now - stored.updatedAt);
      return {
        tokens: Math.min(this.capacity, stored.tokens + (elapsedMs / 1000) * this.refillPerSecond),
        updatedAt: now,
      };
    });
  }

  private async write(tokens: number, updatedAt: number): Promise<void> {
    await this.store.set(this.key, { tokens, updatedAt });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
