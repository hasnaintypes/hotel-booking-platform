import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-app";
import { anonymous, withEnv } from "./support/helpers";
import { routes } from "./support/routes";

describe("multi-instance rate limiting", () => {
  let apps: TestApp[] = [];
  let restoreEnv: (() => void) | undefined;

  afterEach(async () => {
    for (const app of apps.reverse()) await app.close();
    apps = [];
    restoreEnv?.();
    restoreEnv = undefined;
  });

  const boot = async (env: Record<string, string> = { AUTH_RATE_LIMIT: "3" }) => {
    restoreEnv = withEnv(env);
    const first = await createTestApp();
    // A second process sharing the same database: no in-memory throttle state is shared.
    const second = await createTestApp({ resetDatabase: false });
    apps = [first, second];
    return [first, second] as const;
  };

  const login = (app: TestApp, email: string, ip: string) =>
    anonymous(app)
      .post(routes.auth.login)
      .set("X-Forwarded-For", ip)
      .send({ email, password: "wrong-password" });

  it("shares the per-IP limit across two API instances", async () => {
    const [first, second] = await boot();

    expect((await login(first, "one@example.test", "203.0.113.10")).status).toBe(400);
    expect((await login(second, "two@example.test", "203.0.113.10")).status).toBe(400);
    expect((await login(first, "three@example.test", "203.0.113.10")).status).toBe(400);

    const blockedFirst = await login(first, "four@example.test", "203.0.113.10");
    expect(blockedFirst.status).toBe(429);
    expect(blockedFirst.body.code).toBe("TOO_MANY_REQUESTS");
    expect(Number(blockedFirst.headers["retry-after"])).toBeGreaterThan(0);

    expect((await login(second, "five@example.test", "203.0.113.10")).status).toBe(429);
    // Another address is unaffected.
    expect((await login(second, "six@example.test", "203.0.113.11")).status).toBe(400);
  });

  it("shares the per-account limit across IP addresses and API instances", async () => {
    const [first, second] = await boot();
    const email = "shared-account@example.test";

    expect((await login(first, email, "198.51.100.1")).status).toBe(400);
    expect((await login(second, email, "198.51.100.2")).status).toBe(400);
    expect((await login(first, email, "198.51.100.3")).status).toBe(400);

    // A fresh address does not reset the account's budget.
    const blocked = await login(second, email, "198.51.100.4");
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("TOO_MANY_REQUESTS");
    expect((await login(first, email, "198.51.100.5")).status).toBe(429);

    // Another account on a fresh address is still allowed.
    expect((await login(second, "other@example.test", "198.51.100.6")).status).toBe(400);
  });
});
