/**
 * Supplier operations, classified as safe or unsafe (research doc 04 O3).
 *
 * Safe operations are reads and can be retried with bounded backoff by the resilient client.
 * Unsafe operations mutate supplier state and are never automatically retried: an ambiguous
 * failure must be reconciled through `getBooking` and the supplier effect ledger (ADR-007).
 */
export const SUPPLIER_OPERATIONS = [
  "searchAvailability",
  "checkRate",
  "book",
  "cancel",
  "getBooking",
  "fetchContent",
  "healthCheck",
] as const;

export type SupplierOperation = (typeof SUPPLIER_OPERATIONS)[number];

export type SupplierOperationSafety = "safe" | "unsafe";

export const UNSAFE_SUPPLIER_OPERATIONS = ["book", "cancel"] as const;

export type UnsafeSupplierOperation = (typeof UNSAFE_SUPPLIER_OPERATIONS)[number];

export type SafeSupplierOperation = Exclude<SupplierOperation, UnsafeSupplierOperation>;

export type SupplierOperationClassification = {
  readonly operation: SupplierOperation;
  readonly safety: SupplierOperationSafety;
  /** Whether the shared resilient client may automatically replay this operation. */
  readonly automaticRetryAllowed: boolean;
};

const classification = (
  operation: SupplierOperation,
  safety: SupplierOperationSafety,
): SupplierOperationClassification =>
  Object.freeze({
    operation,
    safety,
    automaticRetryAllowed: safety === "safe",
  });

/**
 * The single source of truth for operation safety. `book` and `cancel` are deliberately the only
 * unsafe operations; adding a mutating operation here must set it unsafe.
 */
export const SUPPLIER_OPERATION_CLASSIFICATIONS: Readonly<
  Record<SupplierOperation, SupplierOperationClassification>
> = Object.freeze({
  searchAvailability: classification("searchAvailability", "safe"),
  checkRate: classification("checkRate", "safe"),
  book: classification("book", "unsafe"),
  cancel: classification("cancel", "unsafe"),
  getBooking: classification("getBooking", "safe"),
  fetchContent: classification("fetchContent", "safe"),
  healthCheck: classification("healthCheck", "safe"),
});

export function getOperationClassification(
  operation: SupplierOperation,
): SupplierOperationClassification {
  return SUPPLIER_OPERATION_CLASSIFICATIONS[operation];
}

export function operationSafety(operation: SupplierOperation): SupplierOperationSafety {
  return getOperationClassification(operation).safety;
}

export function isUnsafeOperation(
  operation: SupplierOperation,
): operation is UnsafeSupplierOperation {
  return operationSafety(operation) === "unsafe";
}

export function isSafeOperation(operation: SupplierOperation): operation is SafeSupplierOperation {
  return operationSafety(operation) === "safe";
}

/** True only for safe operations; unsafe supplier mutations are never auto-retried. */
export function isAutomaticRetryAllowed(operation: SupplierOperation): boolean {
  return getOperationClassification(operation).automaticRetryAllowed;
}
