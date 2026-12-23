import type { CurrencyCode } from "@hotel-booking/pricing";
import type { SupplierCapabilities, SupplierConfirmationMode, SupplierOperation } from "./types.js";

export type SupplierCapabilityEntry = {
  readonly supplierId: string;
  readonly capabilities: SupplierCapabilities;
};

export type SupplierCapabilityRequirement = {
  readonly operation?: SupplierOperation;
  readonly market?: string;
  readonly currency?: CurrencyCode;
};

export class SupplierCapabilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupplierCapabilityError";
  }
}

const freezeCapabilities = (supplierId: string, capabilities: SupplierCapabilities) => {
  if (!supplierId.trim()) throw new SupplierCapabilityError("A supplier id is required");
  const unique = <T>(values: readonly T[], field: string): readonly T[] => {
    if (!Array.isArray(values)) {
      throw new SupplierCapabilityError(`${field} must be an array`);
    }
    if (new Set(values).size !== values.length) {
      throw new SupplierCapabilityError(`${field} must not contain duplicates`);
    }
    return Object.freeze([...values]);
  };

  const confirmationModes = unique<SupplierConfirmationMode>(
    capabilities.confirmationModes,
    "confirmationModes",
  );
  if (confirmationModes.some((mode) => mode !== "instant" && mode !== "on_request")) {
    throw new SupplierCapabilityError("Unknown confirmation mode");
  }
  if (capabilities.authorizationHoldMinutes !== undefined) {
    if (
      !Number.isInteger(capabilities.authorizationHoldMinutes) ||
      capabilities.authorizationHoldMinutes < 0
    ) {
      throw new SupplierCapabilityError("authorizationHoldMinutes must be a non-negative integer");
    }
  }

  return Object.freeze({
    operations: unique(capabilities.operations, "operations"),
    markets: unique(
      capabilities.markets.map((market) => market.trim().toUpperCase()),
      "markets",
    ),
    currencies: unique(capabilities.currencies, "currencies"),
    confirmationModes,
    ...(capabilities.authorizationHoldMinutes === undefined
      ? {}
      : { authorizationHoldMinutes: capabilities.authorizationHoldMinutes }),
  }) satisfies SupplierCapabilities;
};

/**
 * In-memory capability registry answering which registered adapters support an operation, market
 * or selling currency. Persistence and health live in the supplier registry (M4-04); this registry
 * keeps the contract package dependency-free and is usable by orchestration and tests alike.
 */
export class SupplierCapabilityRegistry {
  private readonly entries = new Map<string, SupplierCapabilityEntry>();

  register(supplierId: string, capabilities: SupplierCapabilities): void {
    if (this.entries.has(supplierId)) {
      throw new SupplierCapabilityError(`Supplier "${supplierId}" is already registered`);
    }
    this.entries.set(
      supplierId,
      Object.freeze({ supplierId, capabilities: freezeCapabilities(supplierId, capabilities) }),
    );
  }

  get(supplierId: string): SupplierCapabilityEntry | undefined {
    return this.entries.get(supplierId);
  }

  require(supplierId: string): SupplierCapabilityEntry {
    const entry = this.entries.get(supplierId);
    if (!entry) throw new SupplierCapabilityError(`Supplier "${supplierId}" is not registered`);
    return entry;
  }

  list(): readonly SupplierCapabilityEntry[] {
    return [...this.entries.values()];
  }

  supports(supplierId: string, requirement: SupplierCapabilityRequirement): boolean {
    const entry = this.entries.get(supplierId);
    if (!entry) return false;
    return matchesCapabilities(entry.capabilities, requirement);
  }

  find(requirement: SupplierCapabilityRequirement = {}): readonly SupplierCapabilityEntry[] {
    return this.list().filter((entry) => matchesCapabilities(entry.capabilities, requirement));
  }
}

function matchesCapabilities(
  capabilities: SupplierCapabilities,
  requirement: SupplierCapabilityRequirement,
): boolean {
  if (
    requirement.operation !== undefined &&
    !capabilities.operations.includes(requirement.operation)
  ) {
    return false;
  }
  if (
    requirement.market !== undefined &&
    !capabilities.markets.includes(requirement.market.trim().toUpperCase())
  ) {
    return false;
  }
  if (
    requirement.currency !== undefined &&
    !capabilities.currencies.includes(requirement.currency)
  ) {
    return false;
  }
  return true;
}
