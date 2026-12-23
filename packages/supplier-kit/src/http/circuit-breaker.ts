export type SupplierCircuitState = "closed" | "open" | "half_open";

export type SupplierCircuitBreakerSnapshot = {
  readonly state: SupplierCircuitState;
  readonly consecutiveFailures: number;
  readonly openedAt?: number;
  readonly halfOpenInFlight: number;
  readonly updatedAt: number;
};

export type SupplierCircuitBreakerConfig = {
  /** Consecutive counted failures required to open a closed circuit. */
  readonly failureThreshold: number;
  /** How long an open circuit waits before allowing a half-open probe. */
  readonly cooldownMs: number;
  /** Maximum concurrent probe calls allowed while half-open. Defaults to 1. */
  readonly halfOpenMaxCalls?: number;
};

export type SupplierCircuitAcquireResult =
  | { readonly allowed: true; readonly state: "closed" | "half_open" }
  | {
      readonly allowed: false;
      readonly state: SupplierCircuitState;
      readonly retryAfterMs?: number;
    };

export type SupplierCircuitTransition = {
  readonly from: SupplierCircuitState;
  readonly to: SupplierCircuitState;
  readonly at: number;
  readonly consecutiveFailures: number;
};

/**
 * Persistence boundary for breaker state. The default implementation is in-process memory;
 * a shared store (Redis in #79) can be supplied later for multi-instance coordination.
 */
export interface SupplierCircuitBreakerStore {
  get(
    key: string,
  ):
    | SupplierCircuitBreakerSnapshot
    | undefined
    | Promise<SupplierCircuitBreakerSnapshot | undefined>;
  set(key: string, snapshot: SupplierCircuitBreakerSnapshot): void | Promise<void>;
}

export class InMemorySupplierCircuitBreakerStore implements SupplierCircuitBreakerStore {
  private readonly states = new Map<string, SupplierCircuitBreakerSnapshot>();

  get(key: string): SupplierCircuitBreakerSnapshot | undefined {
    const snapshot = this.states.get(key);
    return snapshot ? { ...snapshot } : undefined;
  }

  set(key: string, snapshot: SupplierCircuitBreakerSnapshot): void {
    this.states.set(key, { ...snapshot });
  }

  delete(key: string): void {
    this.states.delete(key);
  }

  clear(): void {
    this.states.clear();
  }
}

/**
 * Circuit breaker with closed -> open -> half_open transitions. Operations within one instance
 * are serialized; callers sharing a store across processes still need an atomic store
 * implementation, which is evaluated only if Redis is adopted in #79.
 */
export class SupplierCircuitBreaker {
  private readonly store: SupplierCircuitBreakerStore;
  private readonly cooldownMs: number;
  private readonly failureThreshold: number;
  private readonly halfOpenMaxCalls: number;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly key: string,
    config: SupplierCircuitBreakerConfig,
    store: SupplierCircuitBreakerStore = new InMemorySupplierCircuitBreakerStore(),
    private readonly onTransition?: (transition: SupplierCircuitTransition) => void,
  ) {
    if (!key.trim()) throw new Error("Circuit breaker key is required");
    if (!Number.isInteger(config.failureThreshold) || config.failureThreshold < 1) {
      throw new Error("Circuit breaker failureThreshold must be a positive integer");
    }
    if (!Number.isFinite(config.cooldownMs) || config.cooldownMs < 0) {
      throw new Error("Circuit breaker cooldownMs must be a non-negative finite number");
    }
    const halfOpenMaxCalls = config.halfOpenMaxCalls ?? 1;
    if (!Number.isInteger(halfOpenMaxCalls) || halfOpenMaxCalls < 1) {
      throw new Error("Circuit breaker halfOpenMaxCalls must be a positive integer");
    }
    this.failureThreshold = config.failureThreshold;
    this.cooldownMs = config.cooldownMs;
    this.halfOpenMaxCalls = halfOpenMaxCalls;
    this.store = store;
  }

  /**
   * Decide whether a call may proceed. When an open circuit's cooldown has elapsed this moves
   * it to half_open and admits at most `halfOpenMaxCalls` probes.
   */
  async acquire(now: number): Promise<SupplierCircuitAcquireResult> {
    return this.enqueue(async () => {
      let snapshot = await this.read(now);
      if (snapshot.state === "open") {
        const openedAt = snapshot.openedAt ?? now;
        const retryAfterMs = openedAt + this.cooldownMs - now;
        if (retryAfterMs > 0) {
          return {
            allowed: false,
            state: "open",
            retryAfterMs: Math.max(1, Math.ceil(retryAfterMs)),
          };
        }
        const previous = snapshot.state;
        snapshot = {
          state: "half_open",
          consecutiveFailures: snapshot.consecutiveFailures,
          halfOpenInFlight: 0,
          updatedAt: now,
        };
        this.emitTransition(previous, "half_open", now, snapshot.consecutiveFailures);
      }

      if (snapshot.state === "closed") {
        return { allowed: true, state: "closed" };
      }

      if (snapshot.halfOpenInFlight >= this.halfOpenMaxCalls) {
        await this.write(snapshot);
        return { allowed: false, state: "half_open" };
      }

      await this.write({
        ...snapshot,
        halfOpenInFlight: snapshot.halfOpenInFlight + 1,
        updatedAt: now,
      });
      return { allowed: true, state: "half_open" };
    });
  }

  /** Record a successful call. A half-open success closes the circuit. */
  async recordSuccess(now: number): Promise<void> {
    return this.enqueue(async () => {
      const snapshot = await this.read(now);
      if (snapshot.state === "half_open") {
        await this.write({
          state: "closed",
          consecutiveFailures: 0,
          halfOpenInFlight: 0,
          updatedAt: now,
        });
        this.emitTransition("half_open", "closed", now, 0);
        return;
      }
      if (snapshot.state === "closed" && snapshot.consecutiveFailures !== 0) {
        await this.write({
          ...snapshot,
          consecutiveFailures: 0,
          halfOpenInFlight: 0,
          updatedAt: now,
        });
      }
    });
  }

  /** Record a counted failure, opening the circuit at the threshold or reopening a half-open one. */
  async recordFailure(now: number): Promise<void> {
    return this.enqueue(async () => {
      const snapshot = await this.read(now);
      if (snapshot.state === "open") return;

      if (snapshot.state === "half_open") {
        const consecutiveFailures = snapshot.consecutiveFailures + 1;
        await this.write({
          state: "open",
          consecutiveFailures,
          openedAt: now,
          halfOpenInFlight: 0,
          updatedAt: now,
        });
        this.emitTransition("half_open", "open", now, consecutiveFailures);
        return;
      }

      const consecutiveFailures = snapshot.consecutiveFailures + 1;
      if (consecutiveFailures >= this.failureThreshold) {
        await this.write({
          state: "open",
          consecutiveFailures,
          openedAt: now,
          halfOpenInFlight: 0,
          updatedAt: now,
        });
        this.emitTransition("closed", "open", now, consecutiveFailures);
        return;
      }
      await this.write({ ...snapshot, consecutiveFailures, updatedAt: now });
    });
  }

  /** Release a half-open probe slot without counting a success or failure (for caller aborts). */
  async release(now: number): Promise<void> {
    return this.enqueue(async () => {
      const snapshot = await this.read(now);
      if (snapshot.state !== "half_open" || snapshot.halfOpenInFlight === 0) return;
      await this.write({
        ...snapshot,
        halfOpenInFlight: snapshot.halfOpenInFlight - 1,
        updatedAt: now,
      });
    });
  }

  /** Snapshot for observability; an expired open state is reported as half_open. */
  async getSnapshot(now: number): Promise<SupplierCircuitBreakerSnapshot> {
    return this.enqueue(async () => {
      const snapshot = await this.read(now);
      if (snapshot.state === "open" && now >= (snapshot.openedAt ?? now) + this.cooldownMs) {
        return { ...snapshot, state: "half_open", halfOpenInFlight: 0 };
      }
      return snapshot;
    });
  }

  private async read(now: number): Promise<SupplierCircuitBreakerSnapshot> {
    const stored = await this.store.get(this.key);
    if (!stored) {
      return {
        state: "closed",
        consecutiveFailures: 0,
        halfOpenInFlight: 0,
        updatedAt: now,
      };
    }
    return {
      ...stored,
      consecutiveFailures: stored.consecutiveFailures ?? 0,
      halfOpenInFlight: stored.halfOpenInFlight ?? 0,
      updatedAt: stored.updatedAt ?? now,
    };
  }

  private async write(snapshot: SupplierCircuitBreakerSnapshot): Promise<void> {
    await this.store.set(this.key, snapshot);
  }

  private emitTransition(
    from: SupplierCircuitState,
    to: SupplierCircuitState,
    at: number,
    consecutiveFailures: number,
  ): void {
    this.onTransition?.({ from, to, at, consecutiveFailures });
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
