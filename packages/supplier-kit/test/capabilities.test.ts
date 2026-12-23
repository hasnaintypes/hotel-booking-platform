import { describe, expect, it } from "vitest";
import {
  SupplierCapabilityError,
  SupplierCapabilityRegistry,
  type SupplierCapabilities,
} from "../src/index.js";

const capabilities = (overrides: Partial<SupplierCapabilities> = {}): SupplierCapabilities => ({
  operations: ["searchAvailability", "checkRate", "book", "cancel", "getBooking"],
  markets: ["GB", "fr"],
  currencies: ["GBP", "EUR"],
  confirmationModes: ["instant", "on_request"],
  ...overrides,
});

describe("supplier capability registry", () => {
  it("registers and resolves capabilities by operation, market and currency", () => {
    const registry = new SupplierCapabilityRegistry();
    registry.register("mock", capabilities());
    registry.register(
      "hotelx",
      capabilities({
        operations: ["searchAvailability", "checkRate", "getBooking"],
        markets: ["ES"],
        currencies: ["EUR"],
        confirmationModes: ["on_request"],
        authorizationHoldMinutes: 30,
      }),
    );

    expect(registry.get("mock")?.capabilities.markets).toEqual(["GB", "FR"]);
    expect(registry.require("mock").supplierId).toBe("mock");
    expect(registry.supports("mock", { operation: "book", market: "gb", currency: "GBP" })).toBe(
      true,
    );
    expect(registry.supports("mock", { operation: "cancel", market: "US" })).toBe(false);
    expect(registry.supports("missing", { operation: "searchAvailability" })).toBe(false);
    expect(registry.require("hotelx").capabilities.authorizationHoldMinutes).toBe(30);

    expect(registry.find({ currency: "EUR" }).map((entry) => entry.supplierId)).toEqual([
      "mock",
      "hotelx",
    ]);
    expect(registry.find({ operation: "book" }).map((entry) => entry.supplierId)).toEqual(["mock"]);
    expect(registry.find()).toHaveLength(2);
  });

  it("rejects duplicate registrations and malformed capabilities", () => {
    const registry = new SupplierCapabilityRegistry();
    registry.register("mock", capabilities());
    expect(() => registry.register("mock", capabilities())).toThrow(SupplierCapabilityError);

    expect(() => registry.register("", capabilities())).toThrow(SupplierCapabilityError);
    expect(() =>
      registry.register("bad", capabilities({ operations: ["book", "book"] as never })),
    ).toThrow(SupplierCapabilityError);
    expect(() =>
      registry.register("bad", capabilities({ confirmationModes: ["later" as never] })),
    ).toThrow(SupplierCapabilityError);
    expect(() => registry.register("bad", capabilities({ authorizationHoldMinutes: -1 }))).toThrow(
      SupplierCapabilityError,
    );
    expect(() => registry.require("missing")).toThrow(SupplierCapabilityError);
  });

  it("freezes registered capability arrays against mutation", () => {
    const registry = new SupplierCapabilityRegistry();
    const input = capabilities();
    registry.register("mock", input);
    const stored = registry.require("mock").capabilities;
    expect(Object.isFrozen(stored)).toBe(true);
    expect(Object.isFrozen(stored.operations)).toBe(true);
    expect(Object.isFrozen(stored.markets)).toBe(true);
    expect(Object.isFrozen(stored.currencies)).toBe(true);
    expect(Object.isFrozen(stored.confirmationModes)).toBe(true);
  });
});
