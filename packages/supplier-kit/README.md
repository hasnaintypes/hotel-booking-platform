# @hotel-booking/supplier-kit

Shared supplier contract for M4: normalised domain types, safe/unsafe operation classification,
typed supplier errors, capability registry and adapter boundary conventions.

## Workflow shape

Adapters implement a HotelX-style workflow order:

1. `searchAvailability` returns normalised offers with opaque expiring rate keys.
2. `checkRate` validates a rate key and returns an available fresh offer or unavailable.
3. `book` requires a stable `clientReference` (idempotency/client reference) and returns a booking.
4. `cancel` cancels a booking; `getBooking` reads by client or supplier reference.
5. `fetchContent` supplies hotel content and `healthCheck` reports adapter health.

This shape was mapped against public Travelgate HotelX documentation in M4-14 (#104); that
review remains documentation-only and did not verify live behaviour. HotelX can return
`UNKNOWN` booking/cancel outcomes and HTTP 200 responses containing GraphQL errors/warnings; the
adapter must map these explicitly and reconcile ambiguous mutations through `getBooking`. The
detailed mapping and unverified assumptions are recorded in the local, gitignored
`docs/architecture-research/m4-14-hotelx-mapping.md`. Larger gaps still open before a real
HotelX adapter (#80) include token expiry derivation, quote/price/surcharge decomposition,
cancellation-policy tiers, room/pax/payment fields, content and health checks.

## Status semantics

- `SupplierBookingStatus`: `confirmed` (for example HotelX Book `OK`), `pending` (for example
  `ON_REQUEST`; the status may change later), `cancelled` (`CANCELLED`) or `unknown` (`UNKNOWN`,
  reconcile; never assume confirmed or failed).
- `SupplierCancelResult.status`: `cancelled` (cancellation confirmed), `pending` (request accepted
  or waitlisted but the booking is not confirmed cancelled) or `unknown` (reconcile).
- `confirmationMode` (`instant` or `on_request`) is a capability/booking attribute, not a
  substitute for the current status.

## Safety rules

- `book` and `cancel` are unsafe operations and are never automatically retried, even for retryable
  errors. Ambiguous outcomes must be reconciled via `getBooking` and the supplier effect ledger.
- Safe reads (`searchAvailability`, `checkRate`, `getBooking`, `fetchContent`, `healthCheck`) may
  retry only transient `SupplierRetryableError` failures according to `shouldAutoRetry`.
- Errors are typed as `SupplierDefinitiveError`, `SupplierRetryableError` or
  `SupplierAmbiguousError`; messages must never contain credentials, raw rate keys or guest PII.

## Adapter isolation

Concrete adapters live under `apps/api/src/modules/suppliers/adapters/<id>/` and may depend only on
`@hotel-booking/supplier-kit` (plus Node built-ins) and their own mappers. Core booking, payment,
inventory and pricing code must never import an adapter; adapters must never import app core code.
The ESLint rules in `apps/api/eslint.config.mjs` and `packages/pricing/eslint.config.mjs` enforce
the boundary, with tests in `apps/api/src/lint-boundaries.spec.ts` and
`packages/pricing/test/lint-boundaries.test.ts`.

## Resilient HTTP client

`SupplierHttpClient` is per supplier and operation-aware. It defaults to HTTPS and rejects base
URLs containing credentials, query strings or hashes; plain HTTP requires `allowInsecureHttp: true`
for local fake-server tests only. Request paths must stay relative to the configured base URL.

```ts
const client = new SupplierHttpClient({
  supplierId: "mock-supplier",
  baseUrl: "https://supplier.example.test/v1",
  timeouts: { defaultMs: 10_000, operations: { book: 30_000 } },
  retry: { maxAttempts: 3, baseDelayMs: 200, maxDelayMs: 2_000, maxRetryAfterMs: 30_000 },
  rateLimit: { capacity: 100, refillPerSecond: 100 },
  circuitBreaker: { failureThreshold: 5, cooldownMs: 30_000, halfOpenMaxCalls: 1 },
  limits: { maxRequestBytes: 256 * 1024, maxResponseBytes: 5 * 1024 * 1024 },
  hooks: { onEvent: (event) => meter.record(event), onMetric: (metric) => metrics.add(metric) },
});

const response = await client.request<SupplierSearchResponse>({
  operation: "searchAvailability",
  method: "POST",
  path: "/hotels/search",
  query: { nights: 2 }, // query is sent to the supplier, never logged
  body: { /* ... */ },
});
```

- **Timeouts**: every request has a deadline enforced with `AbortController`; per-operation budgets
  (search 7s, checkRate/getBooking 10s, book 30s, cancel 15s, content 30s, health 5s) can be
  overridden by `timeouts.operations` or a single request's `timeoutMs`.
- **Retries**: safe operations (`searchAvailability`, `checkRate`, `getBooking`, `fetchContent`,
  `healthCheck`) may retry transient failures (transport errors, timeouts, 408, 429, 5xx) up to
  `maxAttempts` within the request deadline, with jittered exponential backoff and bounded
  `Retry-After` handling (seconds or HTTP-date). Unsafe operations (`book`, `cancel`) are sent at
  most once and never auto-retried, including on 429.
- **Ambiguous outcomes**: for unsafe operations, any failure after dispatch that leaves the outcome
  unknown — timeout, caller abort, connection reset, 5xx/408 response, invalid JSON or an oversized
  response — surfaces as `SupplierAmbiguousError` (category `ambiguous`, outcome unknown). 4xx
  rejections are `SupplierDefinitiveError`; accepted statuses can be declared with
  `acceptedStatuses`.
- **Rate limiting and circuit breaker**: each client has a token bucket and a closed/open/half-open
  circuit breaker. State is in-memory by default and persists through pluggable
  `SupplierRateLimiterStore` / `SupplierCircuitBreakerStore` boundaries; a shared multi-instance
  store (for example Redis) is not implemented and is evaluated separately in M4-10 (#79).
- **Limits and redaction**: request and response JSON sizes are bounded before/while reading.
  Log/metric hooks receive supplier id, operation, method, status, durations, error category/code,
  attempt and circuit state; URLs are reduced to origin + path (query, hash and userinfo stripped)
  and headers, bodies, rate keys, credentials and guest data are never emitted. Hook failures are
  swallowed so telemetry can never break a supplier call.

The client only classifies and surfaces ambiguous mutations; reconciliation via `getBooking` and
the supplier effect ledger belongs to the adapter/core layer.

## Testing utilities

The separate `@hotel-booking/supplier-kit/testing` entrypoint contains test doubles, fixture
helpers and the reusable adapter conformance suite. Everything in it is synthetic and clearly
marked `fake: true`; passing it is not supplier certification, and no live integration is claimed.

### Configurable mock supplier

`ConfigurableMockSupplier` implements the full `SupplierAdapter` contract with deterministic fake
data: search and quote (`checkRate`), price/availability drift, expiring rate keys, instant and
on-request booking, idempotent duplicate client references, cancellation-policy charge mapping,
booking reads, cancellation, content, health checks, typed failure profiles, a token-bucket rate
limit and abort-aware latency.

```ts
import { ConfigurableMockSupplier, MOCK_FUTURE_SEARCH_DATES } from "@hotel-booking/supplier-kit/testing";

const clock = { now: () => new Date() };
const supplier = new ConfigurableMockSupplier({
  supplierId: "mock-supplier",
  clock,
  confirmationMode: "instant", // or "on_request"
  priceDrift: { netAmountDeltaMinor: 1_500 },
  failureProfile: [
    { operation: "book", category: "ambiguous", code: "timeout_after_send", times: 1 },
  ],
  latencyMs: { healthCheck: 25 },
  rateLimit: { capacity: 100, refillPerSecond: 10 },
});

// Controls used by conformance checks (and available to adapter tests):
supplier.driftNextQuote(500);
supplier.expireRateKeys();
supplier.queueFailure("searchAvailability", "retryable", { code: "rate_limited" });
supplier.setLatency("cancel", 100);
supplier.reset();
```

`MOCK_FUTURE_SEARCH_DATES(clock)` returns a future two-night stay that stays inside the mock's free
cancellation window.

### Conformance suite

`runSupplierConformance(adapter, options)` runs named checks against any `SupplierAdapter`:
adapter shape/capabilities, search and quote contracts, price drift on quote, expiring tokens,
idempotent book by client reference, confirmation-mode mapping, cancellation-policy mapping,
idempotent cancel, error classification, failure profiles, timeout budgets and abort safety.
`assertSupplierConformance(report)` throws a readable list of failed checks, and
`formatSupplierConformanceReport(report)` renders a plain-text table.

The checks never abort the whole run on a broken adapter: each check is reported as `passed`,
`failed` or `skipped`. Scenario-dependent checks need optional `SupplierConformanceControls`
(`reset`, `driftNextQuote`, `expireRateKeys`, `queueFailure`, `setLatency`); these are detected
automatically for `ConfigurableMockSupplier` or can be supplied via `options.controls`. Adapters
without controls have those checks listed as `skipped`. `ConfigurableMockSupplier` passes every
check; deliberately broken adapters fail the specific named checks.

### Sanitized recorded fixtures

`fixtures/sample-recorded.sanitized.json` is a clearly fake sample fixture (schema version 1) for
a full workflow. Fixture files must declare `fake: true` and are always run through deep
sanitisation when parsed: tokens/auth headers/cookies, secrets/credentials/cards, emails, phones,
names and addresses are replaced with fake placeholders, while rate-key expiry and other
non-sensitive structure are preserved.

- `sanitizeSupplierFixtureValue(value, options?)` — deep sanitiser for requests/responses.
- `createSupplierFixtureRecord` / `createSupplierFixtureFile` — build sanitized fixture records
  and files; `createSupplierFixtureFile` always stamps `fake: true`.
- `parseSupplierFixtureFile(input)` — validates the schema, rejects non-fake files, and forces
  sanitization again before use.
- `SupplierFixtureReplayAdapter` — implements `SupplierAdapter` by consuming each sanitized
  fixture record once per `reset()`, reviving `Date` fields, reconstructing typed
  `SupplierDefinitiveError` / `SupplierRetryableError` / `SupplierAmbiguousError` failures, and
  throwing a definitive `fixture_not_found` when no matching record remains. It never falls back
  to network access.

### On-demand sandbox suite

`packages/supplier-kit/test/sandbox-conformance.test.ts` is skipped by default. To run the
conformance suite against a real sandbox adapter on demand, point it at an adapter module:

```bash
SUPPLIER_SANDBOX_ADAPTER_MODULE=./path/to/sandbox-adapter.mjs \
SUPPLIER_SANDBOX_SUPPLIER_ID=hotelx-sandbox \
SUPPLIER_SANDBOX_CREDENTIALS='{"clientId":"...","clientSecret":"..."}' \
pnpm --filter @hotel-booking/supplier-kit exec vitest run test/sandbox-conformance.test.ts
```

The module must export `createSandboxAdapter({ supplierId, environment: "sandbox", credentials })`
(or a default factory with the same signature) returning a `SupplierAdapter`. Credentials are
passed only to the factory and are never logged. Live HotelX integration remains blocked on
credentials and verification under #80.
