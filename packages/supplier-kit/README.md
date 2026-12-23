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

This shape is not yet verified against Travelgate HotelX; M4-14 maps the real documentation and
flags gaps before any compatibility or live-integration claim.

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
