import { describe, expect, it } from "vitest";
import {
  InMemorySupplierCircuitBreakerStore,
  SupplierCircuitBreaker,
  type SupplierCircuitBreakerSnapshot,
  type SupplierCircuitBreakerStore,
  type SupplierCircuitTransition,
} from "../src/index.js";

describe("supplier circuit breaker", () => {
  it("opens after consecutive failures and rejects calls until the cooldown elapses", async () => {
    const transitions: SupplierCircuitTransition[] = [];
    const breaker = new SupplierCircuitBreaker(
      "supplier:mock:circuit",
      { failureThreshold: 3, cooldownMs: 1_000 },
      new InMemorySupplierCircuitBreakerStore(),
      (transition) => transitions.push(transition),
    );

    expect(await breaker.acquire(0)).toEqual({ allowed: true, state: "closed" });
    await breaker.recordFailure(100);
    await breaker.recordFailure(200);
    expect(await breaker.getSnapshot(200)).toMatchObject({
      state: "closed",
      consecutiveFailures: 2,
    });
    await breaker.recordFailure(300);

    expect(await breaker.getSnapshot(300)).toMatchObject({
      state: "open",
      consecutiveFailures: 3,
      openedAt: 300,
      halfOpenInFlight: 0,
    });
    expect(transitions).toContainEqual({
      from: "closed",
      to: "open",
      at: 300,
      consecutiveFailures: 3,
    });

    expect(await breaker.acquire(500)).toEqual({
      allowed: false,
      state: "open",
      retryAfterMs: 800,
    });

    const probe = await breaker.acquire(1_300);
    expect(probe).toEqual({ allowed: true, state: "half_open" });
    expect(transitions).toContainEqual({
      from: "open",
      to: "half_open",
      at: 1_300,
      consecutiveFailures: 3,
    });

    await breaker.recordSuccess(1_301);
    expect(await breaker.getSnapshot(1_301)).toMatchObject({
      state: "closed",
      consecutiveFailures: 0,
      halfOpenInFlight: 0,
    });
    expect(transitions).toContainEqual({
      from: "half_open",
      to: "closed",
      at: 1_301,
      consecutiveFailures: 0,
    });
  });

  it("limits half-open probes, reopens on probe failure and releases aborted probes", async () => {
    const breaker = new SupplierCircuitBreaker("supplier:mock:circuit", {
      failureThreshold: 2,
      cooldownMs: 100,
      halfOpenMaxCalls: 1,
    });

    await breaker.recordFailure(10);
    await breaker.recordFailure(20);
    expect((await breaker.getSnapshot(20)).state).toBe("open");

    // Serialized concurrent acquires admit only one half-open probe.
    const results = await Promise.all([breaker.acquire(120), breaker.acquire(120)]);
    expect(results).toEqual([
      { allowed: true, state: "half_open" },
      { allowed: false, state: "half_open" },
    ]);
    expect(await breaker.getSnapshot(120)).toMatchObject({
      state: "half_open",
      halfOpenInFlight: 1,
    });

    await breaker.release(121);
    expect((await breaker.getSnapshot(121)).halfOpenInFlight).toBe(0);
    expect((await breaker.acquire(122)).allowed).toBe(true);

    await breaker.recordFailure(123);
    expect(await breaker.getSnapshot(123)).toMatchObject({
      state: "open",
      openedAt: 123,
      halfOpenInFlight: 0,
    });

    // A stale success while open must not close the circuit.
    await breaker.recordSuccess(124);
    expect((await breaker.getSnapshot(124)).state).toBe("open");

    expect((await breaker.acquire(223)).allowed).toBe(true);
    await breaker.recordSuccess(224);
    expect((await breaker.getSnapshot(224)).state).toBe("closed");
  });

  it("reports an expired open circuit as half_open without changing stored state", async () => {
    const store = new InMemorySupplierCircuitBreakerStore();
    const breaker = new SupplierCircuitBreaker(
      "supplier:mock:circuit",
      { failureThreshold: 1, cooldownMs: 500 },
      store,
    );
    await breaker.recordFailure(1_000);
    expect((await breaker.getSnapshot(1_200)).state).toBe("open");
    expect((await breaker.getSnapshot(1_500)).state).toBe("half_open");
    expect(store.get("supplier:mock:circuit")?.state).toBe("open");
  });

  it("uses a pluggable store for state persistence", async () => {
    const written: Array<{ key: string; snapshot: SupplierCircuitBreakerSnapshot }> = [];
    const inner = new InMemorySupplierCircuitBreakerStore();
    const store: SupplierCircuitBreakerStore = {
      get: (key) => inner.get(key),
      set: (key, snapshot) => {
        written.push({ key, snapshot });
        inner.set(key, snapshot);
      },
    };
    const breaker = new SupplierCircuitBreaker(
      "supplier:remote:circuit",
      { failureThreshold: 2, cooldownMs: 1_000 },
      store,
    );

    await breaker.recordFailure(100);
    await breaker.recordFailure(200);
    expect(written.map((entry) => entry.key)).toEqual([
      "supplier:remote:circuit",
      "supplier:remote:circuit",
    ]);
    expect(written.at(-1)?.snapshot.state).toBe("open");
    expect(inner.get("supplier:remote:circuit")?.openedAt).toBe(200);
  });

  it("validates configuration", () => {
    expect(
      () =>
        new SupplierCircuitBreaker("", {
          failureThreshold: 1,
          cooldownMs: 100,
        }),
    ).toThrow(/key/);
    expect(
      () =>
        new SupplierCircuitBreaker("key", {
          failureThreshold: 0,
          cooldownMs: 100,
        }),
    ).toThrow(/failureThreshold/);
    expect(
      () =>
        new SupplierCircuitBreaker("key", {
          failureThreshold: 1,
          cooldownMs: -1,
        }),
    ).toThrow(/cooldownMs/);
    expect(
      () =>
        new SupplierCircuitBreaker("key", {
          failureThreshold: 1,
          cooldownMs: 100,
          halfOpenMaxCalls: 0,
        }),
    ).toThrow(/halfOpenMaxCalls/);
  });
});
