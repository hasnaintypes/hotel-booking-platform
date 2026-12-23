import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  parseRetryAfter,
  redactSupplierUrl,
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  SupplierHttpClient,
  SupplierHttpClientConfigError,
  SupplierRetryableError,
  type SupplierHttpClientConfig,
  type SupplierHttpClientDependencies,
  type SupplierHttpEvent,
  type SupplierHttpMetric,
} from "../src/index.js";

type TestServerHandler = (
  request: IncomingMessage,
  response: ServerResponse,
  body: string,
) => void | Promise<void>;

const openServers: Server[] = [];

afterEach(async () => {
  for (const server of openServers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function startServer(handler: TestServerHandler): Promise<string> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      void Promise.resolve(
        handler(request, response, Buffer.concat(chunks).toString("utf8")),
      ).catch(() => {
        response.destroy();
      });
    });
  });
  openServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind test HTTP server");
  }
  return `http://127.0.0.1:${address.port}`;
}

function createClient(
  baseUrl: string,
  overrides: Partial<SupplierHttpClientConfig> = {},
  dependencies: SupplierHttpClientDependencies = {},
): SupplierHttpClient {
  const { timeouts, retry, rateLimit, circuitBreaker, ...rest } = overrides;
  return new SupplierHttpClient(
    {
      supplierId: "mock",
      baseUrl,
      allowInsecureHttp: true,
      ...rest,
      timeouts: { defaultMs: 5_000, ...timeouts },
      retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 40, ...retry },
      rateLimit: { capacity: 100, refillPerSecond: 100, ...rateLimit },
      circuitBreaker: { failureThreshold: 5, cooldownMs: 1_000, ...circuitBreaker },
    },
    dependencies,
  );
}

function createFakeClock(start = 1_000_000) {
  let current = start;
  const sleeps: number[] = [];
  return {
    now: () => current,
    sleep: async (ms: number, signal?: AbortSignal) => {
      if (signal?.aborted) throw new Error("aborted");
      sleeps.push(ms);
      current += ms;
    },
    advance: (ms: number) => {
      current += ms;
    },
    sleeps,
  };
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(body));
}

function sendJsonAfter(response: ServerResponse, delayMs: number, body: unknown): void {
  const timer = setTimeout(() => {
    if (response.writableEnded || response.destroyed) return;
    sendJson(response, 200, body);
  }, delayMs);
  response.on("close", () => clearTimeout(timer));
}

describe("supplier HTTP client", () => {
  it("sends JSON requests, parses responses and keeps hooks free of secrets and PII", async () => {
    let seen: {
      method?: string;
      url?: string;
      headers?: IncomingHttpHeaders;
      body?: string;
    } = {};
    const baseUrl = await startServer((request, response, body) => {
      seen = {
        method: request.method,
        url: request.url,
        headers: request.headers,
        body,
      };
      sendJson(response, 200, { available: true }, { "x-request-id": "supplier-req-1" });
    });
    const events: SupplierHttpEvent[] = [];
    const metrics: SupplierHttpMetric[] = [];
    const client = createClient(baseUrl, {
      hooks: {
        onEvent: (event) => events.push(event),
        onMetric: (metric) => metrics.push(metric),
      },
    });

    const response = await client.request<{ available: boolean }>({
      operation: "checkRate",
      method: "POST",
      path: "/rates/check",
      query: {
        apiKey: "super-secret-key",
        email: "guest@example.test",
        nights: 2,
        ignored: undefined,
      },
      headers: {
        Authorization: "Bearer top-secret-token",
        "X-Guest-Email": "guest@example.test",
      },
      body: { guestEmail: "guest@example.test", rateKey: "opaque-rate-key" },
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ available: true });
    expect(response.attempts).toBe(1);
    expect(response.headers["x-request-id"]).toBe("supplier-req-1");
    expect(response.headers["content-type"]).toContain("application/json");
    expect(seen.method).toBe("POST");
    expect(seen.url).toBe(
      "/rates/check?apiKey=super-secret-key&email=guest%40example.test&nights=2",
    );
    expect(seen.headers?.authorization).toBe("Bearer top-secret-token");
    expect(seen.headers?.["x-guest-email"]).toBe("guest@example.test");
    expect(seen.headers?.["content-type"]).toBe("application/json");
    expect(seen.headers?.accept).toBe("application/json");
    expect(JSON.parse(seen.body ?? "{}")).toEqual({
      guestEmail: "guest@example.test",
      rateKey: "opaque-rate-key",
    });

    const observable = JSON.stringify({ events, metrics });
    for (const secret of [
      "super-secret-key",
      "guest@example.test",
      "guest%40example.test",
      "top-secret-token",
      "opaque-rate-key",
      "X-Guest-Email",
    ]) {
      expect(observable).not.toContain(secret);
    }
    expect(events.map((event) => event.type)).toEqual(["request", "response"]);
    expect(events[0]).toMatchObject({
      type: "request",
      supplierId: "mock",
      operation: "checkRate",
      method: "POST",
      url: `${baseUrl}/rates/check`,
      attempt: 1,
    });
    expect(events[1]).toMatchObject({
      type: "response",
      status: 200,
      attempt: 1,
    });
    expect(metrics).toEqual([
      {
        supplierId: "mock",
        operation: "checkRate",
        method: "POST",
        outcome: "success",
        attempts: 1,
        durationMs: expect.any(Number),
        status: 200,
      },
    ]);
  });

  it("supports accepted non-2xx statuses and empty bodies", async () => {
    const baseUrl = await startServer((_request, response, body) => {
      if (body === "") {
        response.writeHead(404, { "content-type": "application/json" });
        response.end();
        return;
      }
      sendJson(response, 200, { ok: true });
    });
    const client = createClient(baseUrl);
    const response = await client.request({
      operation: "getBooking",
      path: "/bookings/missing",
      acceptedStatuses: [404],
    });
    expect(response.status).toBe(404);
    expect(response.body).toBeUndefined();
    expect(response.attempts).toBe(1);
  });

  it("isolates failing hooks from supplier calls", async () => {
    const baseUrl = await startServer((_request, response) => {
      sendJson(response, 200, { ok: true });
    });
    const client = createClient(baseUrl, {
      hooks: {
        onEvent: () => {
          throw new Error("hook failed");
        },
        onMetric: () => {
          throw new Error("metric hook failed");
        },
      },
    });
    const response = await client.request({ operation: "healthCheck", path: "/health" });
    expect(response.status).toBe(200);
  });

  it("enforces HTTPS and validates base URLs, config and request targets", async () => {
    expect(
      () => new SupplierHttpClient({ supplierId: "mock", baseUrl: "http://api.example.test" }),
    ).toThrow(SupplierHttpClientConfigError);
    expect(
      () =>
        new SupplierHttpClient({
          supplierId: "mock",
          baseUrl: "https://user:secret@api.example.test",
        }),
    ).toThrow(/credentials/);
    expect(
      () =>
        new SupplierHttpClient({
          supplierId: "mock",
          baseUrl: "https://api.example.test/v1?apiKey=secret",
        }),
    ).toThrow(/query/);
    expect(
      () => new SupplierHttpClient({ supplierId: "mock", baseUrl: "ftp://api.example.test" }),
    ).toThrow(/HTTPS/);
    expect(
      () => new SupplierHttpClient({ supplierId: "  ", baseUrl: "https://api.example.test" }),
    ).toThrow(/supplierId/);
    expect(
      () =>
        new SupplierHttpClient({
          supplierId: "mock",
          baseUrl: "https://api.example.test",
          timeouts: { defaultMs: 0 },
        }),
    ).toThrow(SupplierHttpClientConfigError);
    expect(
      () =>
        new SupplierHttpClient({
          supplierId: "mock",
          baseUrl: "https://api.example.test",
          retry: { maxAttempts: 0 },
        }),
    ).toThrow(/maxAttempts/);
    expect(
      () =>
        new SupplierHttpClient({
          supplierId: "mock",
          baseUrl: "https://api.example.test",
          retry: { baseDelayMs: 100, maxDelayMs: 50 },
        }),
    ).toThrow(/maxDelayMs/);
    expect(
      () =>
        new SupplierHttpClient({
          supplierId: "mock",
          baseUrl: "https://api.example.test",
          circuitBreaker: { failureThreshold: 0 },
        }),
    ).toThrow(/failureThreshold/);

    let fetchCalled = false;
    const client = new SupplierHttpClient(
      {
        supplierId: "mock",
        baseUrl: "https://api.example.test/v1",
        timeouts: { defaultMs: 1_000 },
      },
      {
        fetch: async () => {
          fetchCalled = true;
          throw new Error("fetch should not be called");
        },
      },
    );
    for (const path of [
      "https://evil.example.test/hotels",
      "//evil.example.test/hotels",
      "/../admin",
      "/hotels?apiKey=secret",
      "/hotels#fragment",
      "/hotels\\..\\admin",
      "/hotels\u0000",
      "",
    ]) {
      await expect(client.request({ operation: "healthCheck", path })).rejects.toMatchObject({
        category: "definitive",
        code: "INVALID_REQUEST",
      });
    }
    await expect(
      client.request({ operation: "healthCheck", method: "GET", path: "/health", body: {} }),
    ).rejects.toMatchObject({ category: "definitive", code: "INVALID_REQUEST" });
    expect(fetchCalled).toBe(false);
  });

  it("parses Retry-After headers and redacts supplier URLs", () => {
    expect(parseRetryAfter("2", 1_000)).toBe(2_000);
    expect(parseRetryAfter(new Date(6_000).toUTCString(), 1_000)).toBe(5_000);
    expect(parseRetryAfter("not-a-date", 1_000)).toBeUndefined();
    expect(parseRetryAfter(null, 1_000)).toBeUndefined();
    expect(
      redactSupplierUrl(
        "https://user:pass@api.example.test/v1/hotels?apiKey=secret&email=a%40b.test#frag",
      ),
    ).toBe("https://api.example.test/v1/hotels");
    expect(redactSupplierUrl("not a url")).toBe("[invalid-url]");
  });

  it("aborts slow requests at the budget and classifies unsafe timeouts as unknown", async () => {
    let slowSearchRequests = 0;
    let slowBookRequests = 0;
    const baseUrl = await startServer((request, response, _body) => {
      if (request.url === "/slow-search") slowSearchRequests += 1;
      if (request.url === "/slow-book") slowBookRequests += 1;
      sendJsonAfter(response, 250, { ok: true });
    });
    const client = createClient(baseUrl);

    const searchError = await client
      .request({ operation: "searchAvailability", path: "/slow-search", timeoutMs: 50 })
      .catch((error: unknown) => error);
    expect(searchError).toBeInstanceOf(SupplierRetryableError);
    expect(searchError).toMatchObject({
      category: "retryable",
      code: "TIMEOUT",
      operation: "searchAvailability",
      supplierId: "mock",
    });

    const bookError = await client
      .request({
        operation: "book",
        method: "POST",
        path: "/slow-book",
        body: { clientReference: "ref-1" },
        timeoutMs: 50,
      })
      .catch((error: unknown) => error);
    expect(bookError).toBeInstanceOf(SupplierAmbiguousError);
    expect(bookError).toMatchObject({
      category: "ambiguous",
      code: "TIMEOUT",
      operation: "book",
      supplierId: "mock",
    });
    expect(slowSearchRequests).toBe(1);
    expect(slowBookRequests).toBe(1);
  });

  it("classifies connection resets as unknown for unsafe calls and retries safe calls", async () => {
    let resetBookRequests = 0;
    let resetCheckRequests = 0;
    const baseUrl = await startServer((request, response) => {
      if (request.url === "/book-reset") {
        resetBookRequests += 1;
        request.socket.destroy();
        return;
      }
      if (request.url === "/check-reset") {
        resetCheckRequests += 1;
        if (resetCheckRequests === 1) {
          request.socket.destroy();
          return;
        }
        sendJson(response, 200, { ok: true });
        return;
      }
      sendJson(response, 404, { error: "not found" });
    });
    const clock = createFakeClock();
    const client = createClient(
      baseUrl,
      { retry: { maxAttempts: 3, baseDelayMs: 20, maxDelayMs: 80 } },
      { now: clock.now, sleep: clock.sleep, random: () => 0 },
    );

    const bookError = await client
      .request({
        operation: "book",
        method: "POST",
        path: "/book-reset",
        body: { clientReference: "ref-reset" },
      })
      .catch((error: unknown) => error);
    expect(bookError).toBeInstanceOf(SupplierAmbiguousError);
    expect(bookError).toMatchObject({ category: "ambiguous" });
    expect(resetBookRequests).toBe(1);

    const response = await client.request<{ ok: boolean }>({
      operation: "checkRate",
      method: "POST",
      path: "/check-reset",
      body: { rateKey: "rate-key" },
    });
    expect(response.body).toEqual({ ok: true });
    expect(response.attempts).toBe(2);
    expect(resetCheckRequests).toBe(2);
    expect(clock.sleeps).toEqual([10]);
  });

  it("retries safe operations with exponential backoff and jitter on 5xx responses", async () => {
    let attempts = 0;
    const baseUrl = await startServer((_request, response) => {
      attempts += 1;
      if (attempts === 1) {
        sendJson(response, 503, { error: "secret=do-not-log" });
        return;
      }
      if (attempts === 2) {
        sendJson(response, 502, { error: "secret=do-not-log" });
        return;
      }
      sendJson(response, 200, { offers: [] });
    });
    const clock = createFakeClock();
    const events: SupplierHttpEvent[] = [];
    const client = createClient(
      baseUrl,
      {
        retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 40 },
        hooks: { onEvent: (event) => events.push(event) },
      },
      { now: clock.now, sleep: clock.sleep, random: () => 0 },
    );

    const response = await client.request({ operation: "searchAvailability", path: "/flaky" });
    expect(response.status).toBe(200);
    expect(response.attempts).toBe(3);
    expect(attempts).toBe(3);
    expect(clock.sleeps).toEqual([5, 10]);
    expect(
      events
        .filter((event) => event.type === "retry")
        .map((event) => [
          event.attempt,
          event.status,
          event.errorCategory,
          event.errorCode,
          event.retryDelayMs,
        ]),
    ).toEqual([
      [1, 503, "retryable", "SERVER_ERROR", 5],
      [2, 502, "retryable", "SERVER_ERROR", 10],
    ]);
  });

  it("does not retry client errors and never leaks supplier error bodies", async () => {
    let attempts = 0;
    const baseUrl = await startServer((_request, response) => {
      attempts += 1;
      sendJson(response, 400, { error: "secret=do-not-log", guestEmail: "guest@example.test" });
    });
    const events: SupplierHttpEvent[] = [];
    const metrics: SupplierHttpMetric[] = [];
    const client = createClient(baseUrl, {
      hooks: {
        onEvent: (event) => events.push(event),
        onMetric: (metric) => metrics.push(metric),
      },
    });

    const error = await client
      .request({ operation: "checkRate", path: "/bad-request", method: "POST", body: { a: 1 } })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SupplierDefinitiveError);
    expect(error).toMatchObject({ category: "definitive", code: "CLIENT_ERROR", httpStatus: 400 });
    expect((error as Error).message).not.toContain("do-not-log");
    expect((error as Error).message).not.toContain("guest@example.test");
    expect(attempts).toBe(1);
    const observable = JSON.stringify({ events, metrics, message: (error as Error).message });
    expect(observable).not.toContain("do-not-log");
    expect(observable).not.toContain("guest@example.test");
    expect(events.at(-1)).toMatchObject({
      type: "failure",
      status: 400,
      errorCategory: "definitive",
      errorCode: "CLIENT_ERROR",
    });
  });

  it("treats 5xx responses on unsafe mutations as ambiguous without retrying", async () => {
    let attempts = 0;
    const baseUrl = await startServer((_request, response) => {
      attempts += 1;
      sendJson(response, 503, { error: "secret=do-not-log" });
    });
    const events: SupplierHttpEvent[] = [];
    const client = createClient(baseUrl, { hooks: { onEvent: (event) => events.push(event) } });

    const error = await client
      .request({
        operation: "book",
        method: "POST",
        path: "/book-503",
        body: { clientReference: "ref-1" },
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SupplierAmbiguousError);
    expect(error).toMatchObject({
      category: "ambiguous",
      code: "AMBIGUOUS_OUTCOME",
      httpStatus: 503,
    });
    expect(attempts).toBe(1);
    expect(JSON.stringify({ events, message: (error as Error).message })).not.toContain(
      "do-not-log",
    );
    expect(events.filter((event) => event.type === "retry")).toEqual([]);
  });

  it("honors Retry-After within bounds and never retries unsafe 429 responses", async () => {
    let calls = 0;
    const baseUrl = await startServer((_request, response) => {
      calls += 1;
      sendJson(response, 429, { error: "rate limited" }, { "retry-after": "120" });
    });
    const clock = createFakeClock();
    const client = createClient(
      baseUrl,
      {
        retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 40, maxRetryAfterMs: 30_000 },
        timeouts: { defaultMs: 10_000 },
      },
      { now: clock.now, sleep: clock.sleep, random: () => 0 },
    );

    const bookError = await client
      .request({
        operation: "book",
        method: "POST",
        path: "/book",
        body: { clientReference: "ref-429" },
      })
      .catch((error: unknown) => error);
    expect(bookError).toBeInstanceOf(SupplierRetryableError);
    expect(bookError).toMatchObject({
      category: "retryable",
      code: "RATE_LIMITED",
      httpStatus: 429,
      retryAfterMs: 120_000,
    });
    expect(calls).toBe(1);
    expect(clock.sleeps).toEqual([]);

    const searchError = await client
      .request({ operation: "searchAvailability", path: "/search" })
      .catch((error: unknown) => error);
    expect(searchError).toBeInstanceOf(SupplierRetryableError);
    expect(searchError).toMatchObject({ code: "RATE_LIMITED", retryAfterMs: 120_000 });
    expect(calls).toBe(2);
    expect(clock.sleeps).toEqual([]);
  });

  it("spreads exponential retry delays across the full jitter window", async () => {
    let attempts = 0;
    const baseUrl = await startServer((_request, response) => {
      attempts += 1;
      if (attempts < 3) {
        sendJson(response, 502, { error: "bad gateway" });
        return;
      }
      sendJson(response, 200, { ok: true });
    });
    const clock = createFakeClock();
    const client = createClient(
      baseUrl,
      { retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 40 } },
      { now: clock.now, sleep: clock.sleep, random: () => 1 },
    );

    const response = await client.request({ operation: "searchAvailability", path: "/flaky" });
    expect(response.status).toBe(200);
    expect(response.attempts).toBe(3);
    expect(clock.sleeps).toEqual([10, 20]);
  });

  it("rejects invalid or oversized responses and surfaces them as unknown for unsafe calls", async () => {
    const baseUrl = await startServer((request, response) => {
      if (request.url === "/invalid-json") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end("not json secret=do-not-log");
        return;
      }
      if (request.url === "/large" || request.url === "/large-book") {
        response.writeHead(200, { "content-type": "application/json" });
        response.write('{"data":"');
        response.write("x".repeat(100));
        response.write('"}');
        response.end();
        return;
      }
      if (request.url === "/accepted-404") {
        response.writeHead(404, { "content-type": "application/json" });
        response.end();
        return;
      }
      sendJson(response, 200, { ok: true });
    });
    const clock = createFakeClock();
    const client = createClient(
      baseUrl,
      { limits: { maxResponseBytes: 100 } },
      { now: clock.now, sleep: clock.sleep, random: () => 0 },
    );

    await expect(
      client.request({ operation: "searchAvailability", path: "/invalid-json" }),
    ).rejects.toMatchObject({ category: "definitive", code: "INVALID_RESPONSE", httpStatus: 200 });
    await expect(
      client.request({
        operation: "book",
        method: "POST",
        path: "/invalid-json",
        body: { clientReference: "ref-1" },
      }),
    ).rejects.toMatchObject({ category: "ambiguous", code: "INVALID_RESPONSE", httpStatus: 200 });
    await expect(
      client.request({ operation: "searchAvailability", path: "/large" }),
    ).rejects.toMatchObject({
      category: "definitive",
      code: "RESPONSE_TOO_LARGE",
      httpStatus: 200,
    });
    await expect(
      client.request({
        operation: "book",
        method: "POST",
        path: "/large-book",
        body: { clientReference: "ref-1" },
      }),
    ).rejects.toMatchObject({ category: "ambiguous", code: "RESPONSE_TOO_LARGE", httpStatus: 200 });

    const accepted = await client.request({
      operation: "getBooking",
      path: "/accepted-404",
      acceptedStatuses: [404],
    });
    expect(accepted.status).toBe(404);
    expect(accepted.body).toBeUndefined();
  });

  it("rejects oversized requests before dispatch and enforces the rate limiter", async () => {
    let calls = 0;
    const baseUrl = await startServer((_request, response) => {
      calls += 1;
      sendJson(response, 200, { ok: true });
    });
    const smallClient = createClient(baseUrl, { limits: { maxRequestBytes: 32 } });
    await expect(
      smallClient.request({
        operation: "book",
        method: "POST",
        path: "/book",
        body: { guestEmail: "guest@example.test" },
      }),
    ).rejects.toMatchObject({ category: "definitive", code: "REQUEST_TOO_LARGE" });
    expect(calls).toBe(0);

    const clock = createFakeClock();
    const client = createClient(
      baseUrl,
      { rateLimit: { capacity: 1, refillPerSecond: 50 } },
      { now: clock.now, sleep: clock.sleep },
    );
    const first = await client.request({ operation: "searchAvailability", path: "/ok" });
    const second = await client.request({ operation: "searchAvailability", path: "/ok" });
    expect(first.attempts).toBe(1);
    expect(second.attempts).toBe(1);
    expect(calls).toBe(2);
    expect(clock.sleeps).toEqual([20]);

    const budgetClock = createFakeClock();
    const budgetClient = createClient(
      baseUrl,
      {
        rateLimit: { capacity: 1, refillPerSecond: 0.1 },
        timeouts: { defaultMs: 100 },
      },
      { now: budgetClock.now, sleep: budgetClock.sleep },
    );
    await budgetClient.request({ operation: "searchAvailability", path: "/ok" });
    await expect(
      budgetClient.request({ operation: "searchAvailability", path: "/ok" }),
    ).rejects.toMatchObject({ category: "retryable", code: "RATE_LIMITED" });
    expect(calls).toBe(3);
  });

  it("does not dispatch pre-aborted requests", async () => {
    let calls = 0;
    const baseUrl = await startServer((_request, response) => {
      calls += 1;
      sendJson(response, 200, { ok: true });
    });
    const client = createClient(baseUrl);
    const controller = new AbortController();
    controller.abort();
    await expect(
      client.request({
        operation: "searchAvailability",
        path: "/never",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ category: "retryable", code: "ABORTED" });
    expect(calls).toBe(0);
  });

  it("backs off under a 429 storm, opens the breaker and recovers after cooldown", async () => {
    let mode: "storm" | "ok" = "storm";
    let calls = 0;
    const baseUrl = await startServer((_request, response) => {
      calls += 1;
      if (mode === "storm") {
        sendJson(response, 429, { error: "rate limited" }, { "retry-after": "1" });
        return;
      }
      sendJson(response, 200, { ok: true });
    });
    const clock = createFakeClock();
    const events: SupplierHttpEvent[] = [];
    const client = createClient(
      baseUrl,
      {
        retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 40 },
        timeouts: { defaultMs: 10_000 },
        circuitBreaker: { failureThreshold: 3, cooldownMs: 5_000 },
        hooks: { onEvent: (event) => events.push(event) },
      },
      { now: clock.now, sleep: clock.sleep, random: () => 0 },
    );

    const stormError = await client
      .request({ operation: "searchAvailability", path: "/storm" })
      .catch((error: unknown) => error);
    expect(stormError).toBeInstanceOf(SupplierRetryableError);
    expect(stormError).toMatchObject({
      category: "retryable",
      code: "RATE_LIMITED",
      httpStatus: 429,
    });
    expect(calls).toBe(3);
    expect(clock.sleeps).toEqual([1_000, 1_000]);
    expect(await client.getCircuitState()).toBe("open");

    const openError = await client
      .request({ operation: "searchAvailability", path: "/storm" })
      .catch((error: unknown) => error);
    expect(openError).toBeInstanceOf(SupplierRetryableError);
    expect(openError).toMatchObject({
      category: "retryable",
      code: "CIRCUIT_OPEN",
      retryAfterMs: 5_000,
    });
    expect(calls).toBe(3);

    clock.advance(5_000);
    mode = "ok";
    const recovered = await client.request({ operation: "searchAvailability", path: "/storm" });
    expect(recovered.status).toBe(200);
    expect(recovered.attempts).toBe(1);
    expect(calls).toBe(4);
    expect(await client.getCircuitState()).toBe("closed");
    expect(
      events
        .filter((event) => event.type === "circuit")
        .map((event) => [event.previousCircuitState, event.circuitState]),
    ).toEqual([
      ["closed", "open"],
      ["open", "half_open"],
      ["half_open", "closed"],
    ]);
  });
});
