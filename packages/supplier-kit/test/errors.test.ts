import { describe, expect, it } from "vitest";
import {
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  SupplierError,
  SupplierRetryableError,
  isAmbiguousSupplierError,
  isDefinitiveSupplierError,
  isRetryableSupplierError,
  isSupplierError,
  operationErrorCategory,
} from "../src/index.js";

describe("supplier errors", () => {
  it("carries typed categories and metadata", () => {
    const cause = new Error("socket hang up");
    const ambiguous = new SupplierAmbiguousError("timeout after send", {
      operation: "book",
      supplierId: "mock",
      code: "TIMEOUT_AFTER_SEND",
      httpStatus: 504,
      retryAfterMs: 1000,
      cause,
    });
    expect(ambiguous).toBeInstanceOf(Error);
    expect(ambiguous).toBeInstanceOf(SupplierError);
    expect(ambiguous.category).toBe("ambiguous");
    expect(ambiguous.name).toBe("SupplierAmbiguousError");
    expect(ambiguous.code).toBe("TIMEOUT_AFTER_SEND");
    expect(ambiguous.operation).toBe("book");
    expect(ambiguous.supplierId).toBe("mock");
    expect(ambiguous.httpStatus).toBe(504);
    expect(ambiguous.retryAfterMs).toBe(1000);
    expect(ambiguous.cause).toBe(cause);
    expect(isSupplierError(ambiguous)).toBe(true);
    expect(isAmbiguousSupplierError(ambiguous)).toBe(true);
    expect(isDefinitiveSupplierError(ambiguous)).toBe(false);
    expect(isRetryableSupplierError(ambiguous)).toBe(false);
  });

  it("distinguishes definitive, retryable and ambiguous failures", () => {
    const definitive = new SupplierDefinitiveError("sold out", { httpStatus: 409 });
    const retryable = new SupplierRetryableError("rate limited", { httpStatus: 429 });
    expect(definitive.category).toBe("definitive");
    expect(definitive.code).toBe("definitive");
    expect(retryable.category).toBe("retryable");
    expect(definitive.name).toBe("SupplierDefinitiveError");
    expect(retryable.name).toBe("SupplierRetryableError");
    expect(isDefinitiveSupplierError(definitive)).toBe(true);
    expect(isRetryableSupplierError(retryable)).toBe(true);
    expect(isSupplierError("not an error")).toBe(false);
  });

  it("reports a category for known errors and unknown for anything else", () => {
    expect(operationErrorCategory(new SupplierDefinitiveError("no"))).toBe("definitive");
    expect(operationErrorCategory(new SupplierRetryableError("later"))).toBe("retryable");
    expect(operationErrorCategory(new SupplierAmbiguousError("maybe"))).toBe("ambiguous");
    expect(operationErrorCategory(new Error("other"))).toBe("unknown");
  });
});
