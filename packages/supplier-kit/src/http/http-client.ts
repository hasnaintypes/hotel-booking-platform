import {
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  SupplierError,
  SupplierRetryableError,
  type SupplierErrorCategory,
  type SupplierErrorOptions,
} from "../errors.js";
import { isSafeOperation, SUPPLIER_OPERATIONS, type SupplierOperation } from "../operations.js";
import { shouldAutoRetry } from "../types.js";
import {
  InMemorySupplierCircuitBreakerStore,
  SupplierCircuitBreaker,
  type SupplierCircuitBreakerSnapshot,
  type SupplierCircuitBreakerStore,
  type SupplierCircuitState,
} from "./circuit-breaker.js";
import {
  InMemorySupplierRateLimiterStore,
  SupplierTokenBucket,
  type SupplierRateLimiterStore,
} from "./rate-limiter.js";
import { redactSupplierUrl } from "./redaction.js";

export type SupplierHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type SupplierFetch = (input: URL, init?: RequestInit) => Promise<Response>;

export type SupplierHttpTimeouts = {
  readonly defaultMs?: number;
  readonly operations?: Partial<Record<SupplierOperation, number>>;
};

export type SupplierHttpRetryConfig = {
  /** Maximum attempts for safe operations, including the first attempt. Defaults to 3. */
  readonly maxAttempts?: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  /** Upper bound for honoring a server Retry-After value. Defaults to 30000 ms. */
  readonly maxRetryAfterMs?: number;
};

export type SupplierHttpRateLimitConfig = {
  readonly capacity?: number;
  readonly refillPerSecond?: number;
  readonly store?: SupplierRateLimiterStore;
};

export type SupplierHttpCircuitBreakerConfig = {
  readonly failureThreshold?: number;
  readonly cooldownMs?: number;
  readonly halfOpenMaxCalls?: number;
  readonly store?: SupplierCircuitBreakerStore;
};

export type SupplierHttpLimits = {
  readonly maxRequestBytes?: number;
  readonly maxResponseBytes?: number;
};

export type SupplierHttpEvent = {
  readonly type: "request" | "response" | "retry" | "failure" | "circuit";
  readonly supplierId: string;
  readonly operation?: SupplierOperation;
  readonly method?: SupplierHttpMethod;
  /** Redacted as origin + path; query string, userinfo and hash are never included. */
  readonly url?: string;
  readonly attempt?: number;
  readonly status?: number;
  readonly durationMs?: number;
  readonly errorCategory?: SupplierErrorCategory;
  readonly errorCode?: string;
  readonly retryDelayMs?: number;
  readonly circuitState?: SupplierCircuitState;
  readonly previousCircuitState?: SupplierCircuitState;
};

export type SupplierHttpMetric = {
  readonly supplierId: string;
  readonly operation: SupplierOperation;
  readonly method: SupplierHttpMethod;
  readonly outcome: "success" | "error";
  readonly attempts: number;
  readonly durationMs: number;
  readonly status?: number;
  readonly errorCategory?: SupplierErrorCategory;
  readonly errorCode?: string;
};

/**
 * Log and metric hooks. Events never contain headers, request/response bodies, raw URLs,
 * rate keys, credentials or guest data; callers should still avoid logging payloads separately.
 */
export type SupplierHttpHooks = {
  readonly onEvent?: (event: SupplierHttpEvent) => void;
  readonly onMetric?: (metric: SupplierHttpMetric) => void;
};

export type SupplierHttpClientConfig = {
  readonly supplierId: string;
  readonly baseUrl: string;
  /** Required for plain HTTP (for example a local fake supplier server in tests only). */
  readonly allowInsecureHttp?: boolean;
  readonly timeouts?: SupplierHttpTimeouts;
  readonly retry?: SupplierHttpRetryConfig;
  readonly rateLimit?: SupplierHttpRateLimitConfig;
  readonly circuitBreaker?: SupplierHttpCircuitBreakerConfig;
  readonly limits?: SupplierHttpLimits;
  readonly hooks?: SupplierHttpHooks;
};

export type SupplierHttpClientDependencies = {
  readonly fetch?: SupplierFetch;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly random?: () => number;
};

export type SupplierHttpRequest = {
  readonly operation: SupplierOperation;
  readonly method?: SupplierHttpMethod;
  /** Relative path resolved under the configured base URL (absolute URLs are rejected). */
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
  readonly headers?: Readonly<Record<string, string | undefined>>;
  readonly body?: unknown;
  /** Non-2xx statuses the adapter handles as a normal response (for example 404 on getBooking). */
  readonly acceptedStatuses?: readonly number[];
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
};

export type SupplierHttpResponse<T = unknown> = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: T;
  readonly attempts: number;
  readonly durationMs: number;
};

export class SupplierHttpClientConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupplierHttpClientConfigError";
  }
}

export const DEFAULT_SUPPLIER_HTTP_TIMEOUT_MS = 10_000;

export const DEFAULT_SUPPLIER_HTTP_OPERATION_TIMEOUTS: Readonly<Record<SupplierOperation, number>> =
  Object.freeze({
    searchAvailability: 7_000,
    checkRate: 10_000,
    book: 30_000,
    cancel: 15_000,
    getBooking: 10_000,
    fetchContent: 30_000,
    healthCheck: 5_000,
  });

const HTTP_METHODS: readonly SupplierHttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

const DEFAULT_MAX_REQUEST_BYTES = 256 * 1024;
const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

const DEFINITELY_NOT_SENT_NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "ERR_INVALID_URL",
]);

type BreakerAction = "success" | "failure" | "release";

class HttpAttemptFailure extends Error {
  constructor(
    readonly supplierError: SupplierError,
    readonly breakerAction: BreakerAction,
  ) {
    super(supplierError.message);
    this.name = "HttpAttemptFailure";
  }
}

class ResponseTooLargeError extends Error {
  constructor() {
    super("Supplier response exceeded the configured size limit");
    this.name = "ResponseTooLargeError";
  }
}

/** Parse Retry-After as delay-seconds or an HTTP-date into milliseconds. */
export function parseRetryAfter(
  header: string | null | undefined,
  nowMs: number,
): number | undefined {
  if (!header) return undefined;
  const value = header.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - nowMs);
}

/**
 * Per-supplier HTTP client with request budgets, safe-operation retries, Retry-After handling,
 * a token bucket, a circuit breaker and redacted log/metric hooks. Unsafe operations are sent at
 * most once: transport failures, timeouts and 5xx responses after dispatch surface as
 * `SupplierAmbiguousError` (outcome unknown) to be reconciled instead of retried.
 */
export class SupplierHttpClient {
  private readonly supplierId: string;
  private readonly baseUrl: URL;
  private readonly timeouts: Readonly<Record<SupplierOperation, number>>;
  private readonly retryConfig: Required<SupplierHttpRetryConfig>;
  private readonly maxRequestBytes: number;
  private readonly maxResponseBytes: number;
  private readonly hooks?: SupplierHttpHooks;
  private readonly rateLimiter: SupplierTokenBucket;
  private readonly breaker: SupplierCircuitBreaker;
  private readonly fetchImpl: SupplierFetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly random: () => number;

  constructor(config: SupplierHttpClientConfig, dependencies: SupplierHttpClientDependencies = {}) {
    if (!config.supplierId.trim()) {
      throw new SupplierHttpClientConfigError("A supplierId is required");
    }
    this.supplierId = config.supplierId;
    this.baseUrl = parseBaseUrl(config.baseUrl, config.allowInsecureHttp ?? false);
    this.hooks = config.hooks;

    const configuredDefaultMs = config.timeouts?.defaultMs;
    const operationTimeouts: Record<SupplierOperation, number> =
      configuredDefaultMs !== undefined
        ? (Object.fromEntries(
            SUPPLIER_OPERATIONS.map((operation) => [
              operation,
              positiveInteger(configuredDefaultMs, "timeouts.defaultMs"),
            ]),
          ) as Record<SupplierOperation, number>)
        : { ...DEFAULT_SUPPLIER_HTTP_OPERATION_TIMEOUTS };
    for (const [operation, value] of Object.entries(config.timeouts?.operations ?? {})) {
      if (value !== undefined) {
        operationTimeouts[operation as SupplierOperation] = positiveInteger(
          value,
          `timeouts.operations.${operation}`,
        );
      }
    }
    this.timeouts = Object.freeze({ ...operationTimeouts });

    const retry = config.retry ?? {};
    const maxAttempts = positiveInteger(retry.maxAttempts ?? 3, "retry.maxAttempts");
    const baseDelayMs = nonNegativeNumber(retry.baseDelayMs ?? 200, "retry.baseDelayMs");
    const maxDelayMs = nonNegativeNumber(retry.maxDelayMs ?? 2_000, "retry.maxDelayMs");
    if (maxDelayMs < baseDelayMs) {
      throw new SupplierHttpClientConfigError("retry.maxDelayMs must be >= retry.baseDelayMs");
    }
    const maxRetryAfterMs = nonNegativeNumber(
      retry.maxRetryAfterMs ?? 30_000,
      "retry.maxRetryAfterMs",
    );
    this.retryConfig = Object.freeze({
      maxAttempts,
      baseDelayMs,
      maxDelayMs,
      maxRetryAfterMs,
    });

    const rateLimit = config.rateLimit ?? {};
    this.rateLimiter = new SupplierTokenBucket(
      `supplier:${this.supplierId}:rate-limit`,
      {
        capacity: positiveNumber(rateLimit.capacity ?? 100, "rateLimit.capacity"),
        refillPerSecond: positiveNumber(
          rateLimit.refillPerSecond ?? 100,
          "rateLimit.refillPerSecond",
        ),
      },
      rateLimit.store ?? new InMemorySupplierRateLimiterStore(),
    );

    const breakerConfig = config.circuitBreaker ?? {};
    this.breaker = new SupplierCircuitBreaker(
      `supplier:${this.supplierId}:circuit`,
      {
        failureThreshold: positiveInteger(
          breakerConfig.failureThreshold ?? 5,
          "circuitBreaker.failureThreshold",
        ),
        cooldownMs: nonNegativeNumber(
          breakerConfig.cooldownMs ?? 30_000,
          "circuitBreaker.cooldownMs",
        ),
        halfOpenMaxCalls: positiveInteger(
          breakerConfig.halfOpenMaxCalls ?? 1,
          "circuitBreaker.halfOpenMaxCalls",
        ),
      },
      breakerConfig.store ?? new InMemorySupplierCircuitBreakerStore(),
      (transition) => {
        this.emitEvent({
          type: "circuit",
          supplierId: this.supplierId,
          circuitState: transition.to,
          previousCircuitState: transition.from,
        });
      },
    );

    const limits = config.limits ?? {};
    this.maxRequestBytes = positiveInteger(
      limits.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES,
      "limits.maxRequestBytes",
    );
    this.maxResponseBytes = positiveInteger(
      limits.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
      "limits.maxResponseBytes",
    );

    this.fetchImpl = dependencies.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = dependencies.now ?? (() => Date.now());
    this.sleep = dependencies.sleep ?? defaultSleep;
    this.random = dependencies.random ?? Math.random;
  }

  async request<T = unknown>(request: SupplierHttpRequest): Promise<SupplierHttpResponse<T>> {
    const operation = request.operation;
    const method = request.method ?? "GET";
    if (!HTTP_METHODS.includes(method)) {
      throw this.requestValidationError(operation, "Unsupported supplier HTTP method");
    }
    if ((method === "GET" || method === "DELETE") && request.body !== undefined) {
      throw this.requestValidationError(operation, `${method} requests cannot include a body`);
    }
    const url = this.buildUrl(request.path, request.query, operation);
    const serializedBody = serializeRequestBody(
      request.body,
      this.maxRequestBytes,
      (message, code) =>
        new SupplierDefinitiveError(message, {
          operation,
          supplierId: this.supplierId,
          code,
        }),
    );
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      if (value !== undefined) headers.set(name, value);
    }
    if (!headers.has("accept")) headers.set("accept", "application/json");
    if (serializedBody !== undefined && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }

    const timeoutMs = positiveInteger(request.timeoutMs ?? this.timeouts[operation], "timeoutMs");
    const startedAt = this.now();
    const deadline = startedAt + timeoutMs;
    const controller = new AbortController();
    let timedOut = false;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("SUPPLIER_HTTP_TIMEOUT"));
    }, timeoutMs);
    const callerSignal = request.signal;
    const onCallerAbort = () => {
      controller.abort(callerSignal?.reason ?? new Error("SUPPLIER_HTTP_ABORTED"));
    };
    if (callerSignal) {
      if (callerSignal.aborted) onCallerAbort();
      else callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }

    const redactedUrl = redactSupplierUrl(url);
    const maxAttempts = isSafeOperation(operation) ? this.retryConfig.maxAttempts : 1;
    let attempt = 0;
    let attemptsMade = 0;
    let lastError: SupplierError | undefined;

    const stopReason = (): "timeout" | "caller" | undefined => {
      if (timedOut || this.now() >= deadline) return "timeout";
      if (callerSignal?.aborted) return "caller";
      return undefined;
    };

    const makeStoppedError = (reason: "timeout" | "caller", beforeSend: boolean): SupplierError => {
      const code = reason === "timeout" ? "TIMEOUT" : "ABORTED";
      const message =
        reason === "timeout"
          ? "Supplier request exceeded its time budget"
          : "Supplier request was cancelled";
      const options: SupplierErrorOptions = { operation, supplierId: this.supplierId, code };
      if (!beforeSend && !isSafeOperation(operation)) {
        return new SupplierAmbiguousError(message, options);
      }
      return new SupplierRetryableError(message, options);
    };

    const stoppedErrorBeforeSend = (): SupplierError | undefined => {
      const reason = stopReason();
      return reason ? makeStoppedError(reason, true) : undefined;
    };

    const waitForRateLimit = async (): Promise<void> => {
      while (true) {
        const stopped = stoppedErrorBeforeSend();
        if (stopped) throw stopped;
        const decision = await this.rateLimiter.tryAcquire(this.now());
        if (decision.allowed) return;
        const remainingMs = deadline - this.now();
        if (decision.retryAfterMs >= remainingMs) {
          throw new SupplierRetryableError(
            "Supplier rate limit budget was exhausted before the request was sent",
            {
              operation,
              supplierId: this.supplierId,
              code: "RATE_LIMITED",
              retryAfterMs: decision.retryAfterMs,
            },
          );
        }
        try {
          await this.sleep(decision.retryAfterMs, controller.signal);
        } catch {
          const reason = stopReason();
          if (reason) throw makeStoppedError(reason, true);
          throw new SupplierRetryableError(
            "Supplier rate limit wait was interrupted before the request was sent",
            {
              operation,
              supplierId: this.supplierId,
              code: "RATE_LIMITED",
              retryAfterMs: decision.retryAfterMs,
            },
          );
        }
      }
    };

    const retryDelayMs = (failure: SupplierError, currentAttempt: number): number => {
      if (failure.retryAfterMs !== undefined) return Math.max(0, Math.ceil(failure.retryAfterMs));
      const exponential = Math.min(
        this.retryConfig.maxDelayMs,
        this.retryConfig.baseDelayMs * 2 ** (currentAttempt - 1),
      );
      const half = exponential / 2;
      const random = Math.min(1, Math.max(0, this.random()));
      return Math.round(half + random * half);
    };

    try {
      while (attempt < maxAttempts) {
        attempt += 1;
        await waitForRateLimit();

        if (stopReason()) {
          const stopped = stoppedErrorBeforeSend();
          if (stopped) throw stopped;
        }

        const permit = await this.breaker.acquire(this.now());
        if (!permit.allowed) {
          const retryAfterMs = "retryAfterMs" in permit ? permit.retryAfterMs : undefined;
          throw new SupplierRetryableError("Supplier circuit breaker is open", {
            operation,
            supplierId: this.supplierId,
            code: "CIRCUIT_OPEN",
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          });
        }
        const stoppedAfterPermit = stoppedErrorBeforeSend();
        if (stoppedAfterPermit) {
          await this.breaker.release(this.now());
          throw stoppedAfterPermit;
        }

        attemptsMade += 1;
        this.emitEvent({
          type: "request",
          supplierId: this.supplierId,
          operation,
          method,
          url: redactedUrl,
          attempt,
        });

        let failure: HttpAttemptFailure | undefined;
        let success: { status: number; headers: Record<string, string>; body: T } | undefined;

        try {
          let response: Response;
          try {
            response = await this.fetchImpl(url, {
              method,
              headers,
              ...(serializedBody === undefined ? {} : { body: serializedBody }),
              signal: controller.signal,
              redirect: "error",
              credentials: "omit",
              referrerPolicy: "no-referrer",
              cache: "no-store",
            });
          } catch (error) {
            const reason = stopReason();
            if (reason) {
              failure = new HttpAttemptFailure(
                makeStoppedError(reason, false),
                reason === "timeout" ? "failure" : "release",
              );
            } else {
              failure = new HttpAttemptFailure(
                this.transportError(error, operation, true),
                "failure",
              );
            }
          }

          if (!failure) {
            const status = response!.status;
            const accepted =
              (status >= 200 && status < 300) ||
              (request.acceptedStatuses?.includes(status) ?? false);
            if (!accepted) {
              await cancelResponseBody(response!);
              const error = this.httpStatusError(
                status,
                response!.headers.get("retry-after"),
                operation,
              );
              const breakerAction: BreakerAction =
                status === 429 || status === 408 || status >= 500 ? "failure" : "success";
              failure = new HttpAttemptFailure(error, breakerAction);
            } else {
              let text: string | undefined;
              try {
                text = await readResponseText(response!, this.maxResponseBytes, controller.signal);
              } catch (error) {
                if (error instanceof ResponseTooLargeError) {
                  failure = new HttpAttemptFailure(
                    this.invalidResponseError(
                      operation,
                      status,
                      "RESPONSE_TOO_LARGE",
                      "Supplier response exceeded the configured size limit",
                    ),
                    "failure",
                  );
                } else {
                  const reason = stopReason();
                  if (reason) {
                    failure = new HttpAttemptFailure(
                      makeStoppedError(reason, false),
                      reason === "timeout" ? "failure" : "release",
                    );
                  } else {
                    failure = new HttpAttemptFailure(
                      this.transportError(error, operation, true),
                      "failure",
                    );
                  }
                }
              }

              if (!failure && text !== undefined) {
                try {
                  const body = parseJsonBody(text);
                  success = {
                    status,
                    headers: headersToRecord(response!.headers),
                    body: body as T,
                  };
                } catch {
                  failure = new HttpAttemptFailure(
                    this.invalidResponseError(
                      operation,
                      status,
                      "INVALID_RESPONSE",
                      "Supplier response was not valid JSON",
                    ),
                    "failure",
                  );
                }
              }
            }
          }
        } catch (error) {
          const supplierError =
            error instanceof SupplierError ? error : this.transportError(error, operation, true);
          failure = new HttpAttemptFailure(supplierError, "failure");
        }

        if (success) {
          await this.breaker.recordSuccess(this.now());
          const durationMs = Math.max(0, this.now() - startedAt);
          const result: SupplierHttpResponse<T> = {
            ...success,
            attempts: attempt,
            durationMs,
          };
          this.emitEvent({
            type: "response",
            supplierId: this.supplierId,
            operation,
            method,
            url: redactedUrl,
            attempt,
            status: success.status,
            durationMs,
          });
          this.emitMetric({
            supplierId: this.supplierId,
            operation,
            method,
            outcome: "success",
            attempts: attempt,
            durationMs,
            status: success.status,
          });
          return result;
        }

        const attemptFailure =
          failure ??
          new HttpAttemptFailure(
            this.transportError(new Error("Unknown supplier HTTP failure"), operation, true),
            "failure",
          );
        await this.applyBreakerAction(attemptFailure.breakerAction);
        lastError = attemptFailure.supplierError;

        const canRetry =
          attempt < maxAttempts &&
          shouldAutoRetry(operation, lastError) &&
          !callerSignal?.aborted &&
          stopReason() === undefined;
        if (canRetry) {
          const delayMs = retryDelayMs(lastError, attempt);
          const remainingMs = deadline - this.now();
          if (delayMs <= this.retryConfig.maxRetryAfterMs && delayMs < remainingMs) {
            this.emitEvent({
              type: "retry",
              supplierId: this.supplierId,
              operation,
              method,
              url: redactedUrl,
              attempt,
              status: lastError.httpStatus,
              errorCategory: lastError.category,
              errorCode: lastError.code,
              retryDelayMs: delayMs,
            });
            try {
              await this.sleep(delayMs, controller.signal);
            } catch {
              throw lastError;
            }
            if (callerSignal?.aborted || stopReason() === "timeout") {
              throw lastError;
            }
            continue;
          }
        }
        throw lastError;
      }

      throw (
        lastError ??
        new SupplierDefinitiveError("Supplier request could not be completed", {
          operation,
          supplierId: this.supplierId,
          code: "CLIENT_ERROR",
        })
      );
    } catch (error) {
      const supplierError =
        error instanceof SupplierError ? error : this.transportError(error, operation, true);
      const durationMs = Math.max(0, this.now() - startedAt);
      this.emitEvent({
        type: "failure",
        supplierId: this.supplierId,
        operation,
        method,
        url: redactedUrl,
        attempt: attemptsMade,
        status: supplierError.httpStatus,
        durationMs,
        errorCategory: supplierError.category,
        errorCode: supplierError.code,
      });
      this.emitMetric({
        supplierId: this.supplierId,
        operation,
        method,
        outcome: "error",
        attempts: attemptsMade,
        durationMs,
        status: supplierError.httpStatus,
        errorCategory: supplierError.category,
        errorCode: supplierError.code,
      });
      throw supplierError;
    } finally {
      clearTimeout(timeoutTimer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    }
  }

  /** Effective circuit state for health/operations reporting. */
  async getCircuitState(): Promise<SupplierCircuitState> {
    return (await this.breaker.getSnapshot(this.now())).state;
  }

  async getCircuitSnapshot(): Promise<SupplierCircuitBreakerSnapshot> {
    return this.breaker.getSnapshot(this.now());
  }

  private requestValidationError(operation: SupplierOperation, message: string): SupplierError {
    return new SupplierDefinitiveError(message, {
      operation,
      supplierId: this.supplierId,
      code: "INVALID_REQUEST",
    });
  }

  private buildUrl(
    path: string,
    query: Readonly<Record<string, string | number | boolean | undefined>> | undefined,
    operation: SupplierOperation,
  ): URL {
    if (
      typeof path !== "string" ||
      path.length === 0 ||
      /^[a-z][a-z0-9+.-]*:/i.test(path) ||
      path.startsWith("//") ||
      path.includes("?") ||
      path.includes("#") ||
      path.includes("\\") ||
      hasControlCharacter(path) ||
      path.split("/").some((segment) => segment === "..")
    ) {
      throw this.requestValidationError(
        operation,
        "Supplier request path must be relative to the configured base URL",
      );
    }
    const relative = path.replace(/^\/+/, "");
    if (!relative) {
      throw this.requestValidationError(
        operation,
        "Supplier request path must include a resource segment",
      );
    }
    const url = new URL(relative, this.baseUrl);
    if (url.origin !== this.baseUrl.origin || !url.pathname.startsWith(this.baseUrl.pathname)) {
      throw this.requestValidationError(
        operation,
        "Supplier request path escaped the configured base URL",
      );
    }
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.append(key, String(value));
    }
    return url;
  }

  private async applyBreakerAction(action: BreakerAction): Promise<void> {
    if (action === "success") await this.breaker.recordSuccess(this.now());
    else if (action === "failure") await this.breaker.recordFailure(this.now());
    else await this.breaker.release(this.now());
  }

  private httpStatusError(
    status: number,
    retryAfterHeader: string | null,
    operation: SupplierOperation,
  ): SupplierError {
    const retryAfterMs = parseRetryAfter(retryAfterHeader, this.now());
    const options: SupplierErrorOptions = {
      operation,
      supplierId: this.supplierId,
      httpStatus: status,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    };
    if (status === 429) {
      return new SupplierRetryableError("Supplier rate limit exceeded", {
        ...options,
        code: "RATE_LIMITED",
      });
    }
    if (status === 408 || status >= 500) {
      if (!isSafeOperation(operation)) {
        return new SupplierAmbiguousError(
          "Supplier request outcome is unknown after an ambiguous HTTP response",
          { ...options, code: "AMBIGUOUS_OUTCOME" },
        );
      }
      return new SupplierRetryableError(`Supplier is temporarily unavailable (HTTP ${status})`, {
        ...options,
        code: "SERVER_ERROR",
      });
    }
    return new SupplierDefinitiveError(`Supplier rejected the request (HTTP ${status})`, {
      ...options,
      code: "CLIENT_ERROR",
    });
  }

  private invalidResponseError(
    operation: SupplierOperation,
    status: number,
    code: string,
    message: string,
  ): SupplierError {
    const options: SupplierErrorOptions = {
      operation,
      supplierId: this.supplierId,
      httpStatus: status,
      code,
    };
    if (!isSafeOperation(operation)) {
      return new SupplierAmbiguousError(message, options);
    }
    return new SupplierDefinitiveError(message, options);
  }

  private transportError(
    error: unknown,
    operation: SupplierOperation,
    dispatched: boolean,
  ): SupplierError {
    const networkCode = extractNetworkCode(error);
    const code = networkCode ?? "NETWORK_ERROR";
    const message =
      code === "ECONNREFUSED"
        ? "Supplier connection was refused"
        : code === "ENOTFOUND" || code === "EAI_AGAIN"
          ? "Supplier host could not be resolved"
          : "Supplier network request failed";
    const options: SupplierErrorOptions = {
      operation,
      supplierId: this.supplierId,
      code,
    };
    if (!dispatched || DEFINITELY_NOT_SENT_NETWORK_CODES.has(code)) {
      return new SupplierRetryableError(message, options);
    }
    if (!isSafeOperation(operation)) {
      return new SupplierAmbiguousError(message, options);
    }
    return new SupplierRetryableError(message, options);
  }

  private emitEvent(event: SupplierHttpEvent): void {
    try {
      this.hooks?.onEvent?.(event);
    } catch {
      // Hooks must never break supplier calls.
    }
  }

  private emitMetric(metric: SupplierHttpMetric): void {
    try {
      this.hooks?.onMetric?.(metric);
    } catch {
      // Hooks must never break supplier calls.
    }
  }
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= 0x1f) return true;
  }
  return false;
}

function parseBaseUrl(baseUrl: string, allowInsecureHttp: boolean): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new SupplierHttpClientConfigError("Supplier baseUrl must be a valid URL");
  }
  if (url.username || url.password) {
    throw new SupplierHttpClientConfigError("Supplier baseUrl must not embed credentials");
  }
  if (url.search || url.hash) {
    throw new SupplierHttpClientConfigError("Supplier baseUrl must not include a query or hash");
  }
  if (url.protocol === "http:") {
    if (!allowInsecureHttp) {
      throw new SupplierHttpClientConfigError(
        "Supplier baseUrl must use HTTPS unless allowInsecureHttp is enabled for local tests",
      );
    }
  } else if (url.protocol !== "https:") {
    throw new SupplierHttpClientConfigError("Supplier baseUrl must use HTTPS");
  }
  if (!url.pathname.endsWith("/")) url.pathname = `${url.pathname}/`;
  return url;
}

function positiveInteger(value: number, field: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new SupplierHttpClientConfigError(`${field} must be a positive integer`);
  }
  return value;
}

function positiveNumber(value: number, field: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new SupplierHttpClientConfigError(`${field} must be a positive finite number`);
  }
  return value;
}

function nonNegativeNumber(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new SupplierHttpClientConfigError(`${field} must be a non-negative finite number`);
  }
  return value;
}

function serializeRequestBody(
  body: unknown,
  maxBytes: number,
  error: (message: string, code: string) => SupplierError,
): string | undefined {
  if (body === undefined) return undefined;
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(body);
  } catch {
    throw error("Supplier request body could not be serialized", "INVALID_REQUEST");
  }
  if (serialized === undefined) {
    throw error("Supplier request body could not be serialized", "INVALID_REQUEST");
  }
  if (new TextEncoder().encode(serialized).byteLength > maxBytes) {
    throw error("Supplier request body exceeded the configured size limit", "REQUEST_TOO_LARGE");
  }
  return serialized;
}

function parseJsonBody(text: string): unknown {
  if (text.trim().length === 0) return undefined;
  return JSON.parse(text) as unknown;
}

function headersToRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

async function cancelResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Ignore cleanup failures; the response is discarded either way.
  }
}

async function readResponseText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    const length = Number(contentLength);
    if (Number.isFinite(length) && length > maxBytes) {
      await cancelResponseBody(response);
      throw new ResponseTooLargeError();
    }
  }

  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) throw new ResponseTooLargeError();
    return new TextDecoder().decode(buffer);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      if (signal.aborted) {
        throw signal.reason instanceof Error
          ? signal.reason
          : new Error("Supplier request aborted");
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // Ignore cancellation errors while rejecting an oversized response.
          }
          throw new ResponseTooLargeError();
        }
        chunks.push(value);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore lock release errors after cancellation.
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function extractNetworkCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const directCode = (error as { code?: unknown }).code;
  if (typeof directCode === "string" && directCode.length > 0) return directCode;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string" && causeCode.length > 0) return causeCode;
  }
  const name = (error as { name?: unknown }).name;
  if (name === "AbortError" || name === "TimeoutError") return "ABORTED";
  return undefined;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error("Supplier request aborted"),
    );
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => {
        cleanup();
        resolve();
      },
      Math.max(0, ms),
    );
    const onAbort = () => {
      cleanup();
      reject(
        signal?.reason instanceof Error ? signal.reason : new Error("Supplier request aborted"),
      );
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
