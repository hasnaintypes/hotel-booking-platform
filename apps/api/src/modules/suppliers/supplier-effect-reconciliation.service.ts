import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { SupplierEnvironment } from "@hotel-booking/contracts";
import type { SupplierBooking } from "@hotel-booking/supplier-kit";
import { CLOCK, type Clock } from "../../common/clock";
import type { SupplierEffect } from "../../database/repositories/supplier-effect.repository";
import { SupplierEffectsRepository } from "../../database/repositories/supplier-effect.repository";
import { SupplierAdapterRegistry } from "./supplier-adapter.registry";
import { jsonSafe } from "./supplier-effect-hash";

const MINUTE_MS = 60_000;

export type SupplierEffectReconcileSummary = {
  checked: number;
  resolved: number;
  failed: number;
  unresolved: number;
};

export type SupplierEffectDecision = {
  outcome: "succeeded" | "failed";
  response?: unknown;
  externalRef: string | null;
};

/**
 * Maps a `getBooking` lookup to a ledger outcome. Anything still pending or unknown stays
 * unresolved so a later run can look again; reconciliation never re-sends the mutation.
 */
export function decideSupplierEffect(
  effectType: string,
  booking: SupplierBooking | null,
): SupplierEffectDecision | null {
  if (effectType === "book") {
    if (!booking) return { outcome: "failed", externalRef: null };
    const response = jsonSafe(booking);
    if (booking.status === "confirmed") {
      return { outcome: "succeeded", response, externalRef: booking.supplierReference };
    }
    if (booking.status === "cancelled") {
      return { outcome: "failed", response, externalRef: booking.supplierReference };
    }
    return null;
  }
  if (effectType === "cancel") {
    if (!booking) return { outcome: "failed", externalRef: null };
    const response = jsonSafe(booking);
    if (booking.status === "cancelled") {
      return { outcome: "succeeded", response, externalRef: booking.supplierReference };
    }
    if (booking.status === "confirmed") {
      return { outcome: "failed", response, externalRef: booking.supplierReference };
    }
    return null;
  }
  return null;
}

/**
 * Background reconciliation for crash-left `pending` and ambiguous `unknown` supplier effects.
 * Each unresolved row is checked with `getBooking` by its client reference; a definitive supplier
 * record resolves it, a missing record fails it, and transient lookup errors leave it for next run.
 */
@Injectable()
export class SupplierEffectReconciliationService {
  private readonly logger = new Logger(SupplierEffectReconciliationService.name);

  constructor(
    private readonly effects: SupplierEffectsRepository,
    private readonly adapters: SupplierAdapterRegistry,
    private readonly config: ConfigService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async reconcileUnresolved(options?: {
    staleBefore?: Date;
    limit?: number;
  }): Promise<SupplierEffectReconcileSummary> {
    const staleMinutes = this.config.get<number>("jobs.supplierReconcileStaleMinutes") ?? 10;
    const limit =
      options?.limit ?? this.config.get<number>("jobs.supplierReconcileBatchSize") ?? 100;
    const timeoutMs = this.config.get<number>("jobs.supplierReconcileTimeoutMs") ?? 10_000;
    const staleBefore =
      options?.staleBefore ?? new Date(this.clock.now().getTime() - staleMinutes * MINUTE_MS);
    const unresolved = await this.effects.listUnresolved(staleBefore, limit);

    let resolved = 0;
    let failed = 0;
    let stillUnresolved = 0;

    for (const effect of unresolved) {
      try {
        const adapter = await this.adapters.getAdapter(
          effect.supplierId,
          effect.environment as SupplierEnvironment,
        );
        const booking = await adapter.getBooking(
          { clientReference: effect.clientReference },
          { signal: AbortSignal.timeout(timeoutMs) },
        );
        const decision = decideSupplierEffect(effect.effectType, booking);
        if (!decision) {
          stillUnresolved += 1;
          continue;
        }
        const saved = await this.effects.resolve(effect.id, {
          ...decision,
          at: this.clock.now(),
        });
        if (!saved) {
          stillUnresolved += 1;
          continue;
        }
        if (saved.outcome === "succeeded") resolved += 1;
        else failed += 1;
      } catch (error) {
        stillUnresolved += 1;
        this.logger.warn(
          `Supplier effect reconciliation failed for ${effect.id}: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
      }
    }

    return { checked: unresolved.length, resolved, failed, unresolved: stillUnresolved };
  }

  /** Exposed for tests that inspect whether a row is treated as resolved. */
  static isTerminal(effect: SupplierEffect): boolean {
    return effect.outcome === "succeeded" || effect.outcome === "failed";
  }
}
