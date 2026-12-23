export {
  SUPPLIER_OPERATIONS,
  SUPPLIER_OPERATION_CLASSIFICATIONS,
  UNSAFE_SUPPLIER_OPERATIONS,
  getOperationClassification,
  isAutomaticRetryAllowed,
  isSafeOperation,
  isUnsafeOperation,
  operationSafety,
} from "./operations.js";
export type {
  SafeSupplierOperation,
  SupplierOperation,
  SupplierOperationClassification,
  SupplierOperationSafety,
  UnsafeSupplierOperation,
} from "./operations.js";

export {
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  SupplierError,
  SupplierRetryableError,
  isAmbiguousSupplierError,
  isDefinitiveSupplierError,
  isRetryableSupplierError,
  isSupplierError,
} from "./errors.js";
export type { SupplierErrorCategory, SupplierErrorOptions } from "./errors.js";

export { SupplierCapabilityError, SupplierCapabilityRegistry } from "./capabilities.js";
export type { SupplierCapabilityEntry, SupplierCapabilityRequirement } from "./capabilities.js";

export { operationErrorCategory, shouldAutoRetry } from "./types.js";
export type {
  BoardBasis,
  CancellationPenalty,
  CancellationPolicy,
  CurrencyCode,
  OpaqueSupplierToken,
  RoomOccupancy,
  SupplierAdapter,
  SupplierAdapterConfig,
  SupplierBookRequest,
  SupplierBooking,
  SupplierBookingLookup,
  SupplierBookingStatus,
  SupplierCallContext,
  SupplierCancelRequest,
  SupplierCancelResult,
  SupplierCapabilities,
  SupplierCheckRateRequest,
  SupplierCheckRateResult,
  SupplierConfirmationMode,
  SupplierContentRequest,
  SupplierEnvironment,
  SupplierGuest,
  SupplierHealth,
  SupplierHealthStatus,
  SupplierHotelContent,
  SupplierOffer,
  SupplierPrice,
  SupplierRateKey,
  SupplierSearchRequest,
  SupplierSettings,
} from "./types.js";

export {
  InMemorySupplierCircuitBreakerStore,
  SupplierCircuitBreaker,
} from "./http/circuit-breaker.js";
export type {
  SupplierCircuitAcquireResult,
  SupplierCircuitBreakerConfig,
  SupplierCircuitBreakerSnapshot,
  SupplierCircuitBreakerStore,
  SupplierCircuitState,
  SupplierCircuitTransition,
} from "./http/circuit-breaker.js";

export { InMemorySupplierRateLimiterStore, SupplierTokenBucket } from "./http/rate-limiter.js";
export type {
  SupplierRateLimitDecision,
  SupplierRateLimiterConfig,
  SupplierRateLimiterSnapshot,
  SupplierRateLimiterStore,
} from "./http/rate-limiter.js";

export { redactSupplierUrl } from "./http/redaction.js";

export {
  DEFAULT_SUPPLIER_HTTP_OPERATION_TIMEOUTS,
  DEFAULT_SUPPLIER_HTTP_TIMEOUT_MS,
  parseRetryAfter,
  SupplierHttpClient,
  SupplierHttpClientConfigError,
} from "./http/http-client.js";
export type {
  SupplierFetch,
  SupplierHttpCircuitBreakerConfig,
  SupplierHttpClientConfig,
  SupplierHttpClientDependencies,
  SupplierHttpEvent,
  SupplierHttpHooks,
  SupplierHttpLimits,
  SupplierHttpMethod,
  SupplierHttpMetric,
  SupplierHttpRateLimitConfig,
  SupplierHttpRequest,
  SupplierHttpResponse,
  SupplierHttpRetryConfig,
  SupplierHttpTimeouts,
} from "./http/http-client.js";
