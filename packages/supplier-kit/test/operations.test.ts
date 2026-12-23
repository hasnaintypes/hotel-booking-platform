import { describe, expect, it } from "vitest";
import {
  SUPPLIER_OPERATIONS,
  SUPPLIER_OPERATION_CLASSIFICATIONS,
  UNSAFE_SUPPLIER_OPERATIONS,
  getOperationClassification,
  isAutomaticRetryAllowed,
  isSafeOperation,
  isUnsafeOperation,
  operationSafety,
  shouldAutoRetry,
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  SupplierRetryableError,
} from "../src/index.js";

describe("supplier operation classification", () => {
  it("classifies book and cancel as the only unsafe operations", () => {
    expect(UNSAFE_SUPPLIER_OPERATIONS).toEqual(["book", "cancel"]);
    const unsafe = SUPPLIER_OPERATIONS.filter(isUnsafeOperation);
    expect(unsafe).toEqual(["book", "cancel"]);
    for (const operation of UNSAFE_SUPPLIER_OPERATIONS) {
      expect(operationSafety(operation)).toBe("unsafe");
      expect(isSafeOperation(operation)).toBe(false);
      expect(isAutomaticRetryAllowed(operation)).toBe(false);
      expect(getOperationClassification(operation).automaticRetryAllowed).toBe(false);
    }
  });

  it("allows automatic retries only for safe operations", () => {
    const safe = SUPPLIER_OPERATIONS.filter(isSafeOperation);
    expect(safe).toEqual([
      "searchAvailability",
      "checkRate",
      "getBooking",
      "fetchContent",
      "healthCheck",
    ]);
    for (const operation of safe) {
      expect(operationSafety(operation)).toBe("safe");
      expect(isAutomaticRetryAllowed(operation)).toBe(true);
      expect(SUPPLIER_OPERATION_CLASSIFICATIONS[operation].automaticRetryAllowed).toBe(true);
    }
  });

  it("never auto-retries an unsafe mutation, even for a retryable error", () => {
    const retryable = new SupplierRetryableError("rate limited", {
      operation: "book",
      httpStatus: 429,
      retryAfterMs: 500,
    });
    expect(shouldAutoRetry("book", retryable)).toBe(false);
    expect(shouldAutoRetry("cancel", retryable)).toBe(false);
  });

  it("auto-retries safe operations only for retryable failures", () => {
    const retryable = new SupplierRetryableError("rate limited", { httpStatus: 429 });
    const definitive = new SupplierDefinitiveError("hotel unavailable", { httpStatus: 404 });
    const ambiguous = new SupplierAmbiguousError("timeout after send");
    expect(shouldAutoRetry("searchAvailability", retryable)).toBe(true);
    expect(shouldAutoRetry("checkRate", retryable)).toBe(true);
    expect(shouldAutoRetry("getBooking", retryable)).toBe(true);
    expect(shouldAutoRetry("searchAvailability", definitive)).toBe(false);
    expect(shouldAutoRetry("searchAvailability", ambiguous)).toBe(false);
    expect(shouldAutoRetry("book", definitive)).toBe(false);
    expect(shouldAutoRetry("book", ambiguous)).toBe(false);
    expect(shouldAutoRetry("searchAvailability", new Error("plain"))).toBe(false);
  });
});
