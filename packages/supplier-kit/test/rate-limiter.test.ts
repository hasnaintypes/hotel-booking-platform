import { describe, expect, it } from "vitest";
import {
  InMemorySupplierRateLimiterStore,
  SupplierTokenBucket,
  type SupplierRateLimiterSnapshot,
  type SupplierRateLimiterStore,
} from "../src/index.js";

describe("supplier token bucket rate limiter", () => {
  it("allows a burst up to capacity and reports the wait until the next token", async () => {
    const limiter = new SupplierTokenBucket("supplier:mock:rate-limit", {
      capacity: 2,
      refillPerSecond: 10,
    });

    expect(await limiter.tryAcquire(0)).toEqual({
      allowed: true,
      remainingTokens: 1,
      retryAfterMs: 0,
    });
    expect(await limiter.tryAcquire(0)).toEqual({
      allowed: true,
      remainingTokens: 0,
      retryAfterMs: 0,
    });
    expect(await limiter.tryAcquire(0)).toEqual({
      allowed: false,
      remainingTokens: 0,
      retryAfterMs: 100,
    });

    // Half a token accrues after 50 ms at 10 tokens/s.
    expect(await limiter.tryAcquire(50)).toEqual({
      allowed: false,
      remainingTokens: 0.5,
      retryAfterMs: 50,
    });
    expect(await limiter.tryAcquire(100)).toEqual({
      allowed: true,
      remainingTokens: 0,
      retryAfterMs: 0,
    });
  });

  it("caps refill at capacity and serializes concurrent acquisitions", async () => {
    const limiter = new SupplierTokenBucket("bucket", {
      capacity: 2,
      refillPerSecond: 5,
    });
    expect((await limiter.getSnapshot(0)).tokens).toBe(2);
    expect((await limiter.getSnapshot(60_000)).tokens).toBe(2);

    const attempts = await Promise.all([limiter.tryAcquire(1_000), limiter.tryAcquire(1_000)]);
    expect(attempts.filter((attempt) => attempt.allowed)).toHaveLength(2);

    const single = new SupplierTokenBucket("single", {
      capacity: 1,
      refillPerSecond: 10,
    });
    const concurrent = await Promise.all([single.tryAcquire(0), single.tryAcquire(0)]);
    expect(concurrent).toEqual([
      { allowed: true, remainingTokens: 0, retryAfterMs: 0 },
      { allowed: false, remainingTokens: 0, retryAfterMs: 100 },
    ]);
  });

  it("persists token state through a pluggable store", async () => {
    const written: Array<{ key: string; snapshot: SupplierRateLimiterSnapshot }> = [];
    const inner = new InMemorySupplierRateLimiterStore();
    const store: SupplierRateLimiterStore = {
      get: (key) => inner.get(key),
      set: (key, snapshot) => {
        written.push({ key, snapshot });
        inner.set(key, snapshot);
      },
    };
    const limiter = new SupplierTokenBucket(
      "supplier:remote:rate-limit",
      { capacity: 2, refillPerSecond: 1 },
      store,
    );

    await limiter.tryAcquire(1_000);
    expect(written).toHaveLength(1);
    expect(written[0]?.key).toBe("supplier:remote:rate-limit");
    expect(written[0]?.snapshot.tokens).toBe(1);
    expect(inner.get("supplier:remote:rate-limit")?.tokens).toBe(1);
  });

  it("validates configuration", () => {
    expect(() => new SupplierTokenBucket("", { capacity: 1, refillPerSecond: 1 })).toThrow(/key/);
    expect(() => new SupplierTokenBucket("key", { capacity: 0, refillPerSecond: 1 })).toThrow(
      /capacity/,
    );
    expect(() => new SupplierTokenBucket("key", { capacity: 1, refillPerSecond: 0 })).toThrow(
      /refillPerSecond/,
    );
  });
});
