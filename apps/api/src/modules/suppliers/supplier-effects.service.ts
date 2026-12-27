import { Inject, Injectable } from "@nestjs/common";
import type { SupplierEnvironment } from "@hotel-booking/contracts";
import {
  isSupplierError,
  type SupplierAdapter,
  type SupplierBookRequest,
  type SupplierCancelRequest,
} from "@hotel-booking/supplier-kit";
import { CLOCK, type Clock } from "../../common/clock";
import type { SupplierEffect } from "../../database/repositories/supplier-effect.repository";
import { SupplierEffectsRepository } from "../../database/repositories/supplier-effect.repository";
import { SupplierAdapterRegistry } from "./supplier-adapter.registry";
import { jsonSafe, supplierEffectRequestHash } from "./supplier-effect-hash";
import { SupplierFeatureFlagsService } from "./supplier-feature-flags.service";

export type SupplierBookEffectInput = {
  idempotencyKey: string;
  supplierId: string;
  environment: SupplierEnvironment;
  request: SupplierBookRequest;
};

export type SupplierCancelEffectInput = {
  idempotencyKey: string;
  supplierId: string;
  environment: SupplierEnvironment;
  clientReference: string;
  request: SupplierCancelRequest;
};

export type SupplierEffectExecutionResult =
  | {
      kind: "succeeded";
      effect: SupplierEffect;
      response: unknown;
      externalRef: string | null;
      replayed: boolean;
    }
  | { kind: "failed"; effect: SupplierEffect; replayed: boolean }
  | { kind: "unknown"; effect: SupplierEffect; replayed: boolean }
  | { kind: "conflict"; effect: SupplierEffect };

type EffectIdentity = {
  idempotencyKey: string;
  effectType: "book" | "cancel";
  supplierId: string;
  environment: SupplierEnvironment;
  clientReference: string;
  requestHash: string;
};

export function supplierEffectFailureOutcome(error: unknown): "failed" | "unknown" {
  if (!isSupplierError(error)) return "unknown";
  return error.category === "ambiguous" ? "unknown" : "failed";
}

const identityMatches = (effect: SupplierEffect, identity: EffectIdentity): boolean =>
  effect.effectType === identity.effectType &&
  effect.supplierId === identity.supplierId &&
  effect.environment === identity.environment &&
  effect.clientReference === identity.clientReference &&
  effect.requestHash === identity.requestHash;

/**
 * Executes supplier `book` and `cancel` mutations through the effect ledger. Only a fresh `begin`
 * reaches the supplier; stored outcomes replay without another call, and an ambiguous failure is
 * left `unknown` for the reconciliation job instead of being retried blindly.
 */
@Injectable()
export class SupplierEffectsService {
  constructor(
    private readonly effects: SupplierEffectsRepository,
    private readonly adapters: SupplierAdapterRegistry,
    private readonly flags: SupplierFeatureFlagsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async executeBook(
    input: SupplierBookEffectInput,
    context?: { signal?: AbortSignal },
  ): Promise<SupplierEffectExecutionResult> {
    const clientReference = input.request.clientReference;
    const identity: EffectIdentity = {
      idempotencyKey: input.idempotencyKey,
      effectType: "book",
      supplierId: input.supplierId,
      environment: input.environment,
      clientReference,
      requestHash: supplierEffectRequestHash({
        effectType: "book",
        supplierId: input.supplierId,
        environment: input.environment,
        clientReference,
        request: input.request,
      }),
    };

    const existing = await this.effects.findByIdempotencyKey(input.idempotencyKey);
    if (existing) return this.replayOrConflict(existing, identity);

    await this.flags.assertMutationsAllowed(input.supplierId);
    const begun = await this.effects.begin(identity);
    if (begun.kind === "conflict") return { kind: "conflict", effect: begun.effect };
    if (begun.kind === "replay") return this.replayOrConflict(begun.effect, identity);

    const adapter = await this.requireAdapter(input.supplierId, input.environment, begun.effect);
    let booking: Awaited<ReturnType<SupplierAdapter["book"]>>;
    try {
      booking = await adapter.book(input.request, context);
    } catch (error) {
      return this.resolveFailure(begun.effect, error);
    }
    const response = jsonSafe(booking);
    if (booking.status === "unknown") {
      const effect = await this.resolveOrThrow(begun.effect, {
        outcome: "unknown",
        externalRef: booking.supplierReference,
      });
      return { kind: "unknown", effect, replayed: false };
    }
    if (booking.status === "cancelled") {
      const effect = await this.resolveOrThrow(begun.effect, {
        outcome: "failed",
        response,
        externalRef: booking.supplierReference,
      });
      return { kind: "failed", effect, replayed: false };
    }
    const effect = await this.resolveOrThrow(begun.effect, {
      outcome: "succeeded",
      response,
      externalRef: booking.supplierReference,
    });
    return {
      kind: "succeeded",
      effect,
      response: effect.response,
      externalRef: effect.externalRef,
      replayed: false,
    };
  }

  async executeCancel(
    input: SupplierCancelEffectInput,
    context?: { signal?: AbortSignal },
  ): Promise<SupplierEffectExecutionResult> {
    const identity: EffectIdentity = {
      idempotencyKey: input.idempotencyKey,
      effectType: "cancel",
      supplierId: input.supplierId,
      environment: input.environment,
      clientReference: input.clientReference,
      requestHash: supplierEffectRequestHash({
        effectType: "cancel",
        supplierId: input.supplierId,
        environment: input.environment,
        clientReference: input.clientReference,
        request: input.request,
      }),
    };

    const existing = await this.effects.findByIdempotencyKey(input.idempotencyKey);
    if (existing) return this.replayOrConflict(existing, identity);

    await this.flags.assertMutationsAllowed(input.supplierId);
    const begun = await this.effects.begin(identity);
    if (begun.kind === "conflict") return { kind: "conflict", effect: begun.effect };
    if (begun.kind === "replay") return this.replayOrConflict(begun.effect, identity);

    const adapter = await this.requireAdapter(input.supplierId, input.environment, begun.effect);
    let result: Awaited<ReturnType<SupplierAdapter["cancel"]>>;
    try {
      result = await adapter.cancel(input.request, context);
    } catch (error) {
      return this.resolveFailure(begun.effect, error);
    }
    const response = jsonSafe(result);
    if (result.status === "unknown") {
      const effect = await this.resolveOrThrow(begun.effect, {
        outcome: "unknown",
        externalRef: result.supplierReference,
      });
      return { kind: "unknown", effect, replayed: false };
    }
    const effect = await this.resolveOrThrow(begun.effect, {
      outcome: "succeeded",
      response,
      externalRef: result.supplierReference,
    });
    return {
      kind: "succeeded",
      effect,
      response: effect.response,
      externalRef: effect.externalRef,
      replayed: false,
    };
  }

  private async requireAdapter(
    supplierId: string,
    environment: SupplierEnvironment,
    effect: SupplierEffect,
  ): Promise<SupplierAdapter> {
    try {
      return await this.adapters.getAdapter(supplierId, environment);
    } catch (error) {
      await this.effects.resolve(effect.id, { outcome: "failed", at: this.clock.now() });
      throw error;
    }
  }

  private async resolveFailure(
    effect: SupplierEffect,
    error: unknown,
  ): Promise<SupplierEffectExecutionResult> {
    const outcome = supplierEffectFailureOutcome(error);
    const resolved = await this.resolveOrThrow(effect, { outcome });
    return outcome === "failed"
      ? { kind: "failed", effect: resolved, replayed: false }
      : { kind: "unknown", effect: resolved, replayed: false };
  }

  private async resolveOrThrow(
    effect: SupplierEffect,
    input: {
      outcome: "succeeded" | "failed" | "unknown";
      response?: unknown;
      externalRef?: string | null;
    },
  ): Promise<SupplierEffect> {
    const saved = await this.effects.resolve(effect.id, {
      ...input,
      at: this.clock.now(),
    });
    if (!saved) {
      throw new Error(`Supplier effect ${effect.id} was already resolved`);
    }
    return saved;
  }

  private replayOrConflict(
    effect: SupplierEffect,
    identity: EffectIdentity,
  ): SupplierEffectExecutionResult {
    if (!identityMatches(effect, identity)) {
      return { kind: "conflict", effect };
    }
    if (effect.outcome === "succeeded") {
      return {
        kind: "succeeded",
        effect,
        response: effect.response,
        externalRef: effect.externalRef,
        replayed: true,
      };
    }
    if (effect.outcome === "failed") {
      return { kind: "failed", effect, replayed: true };
    }
    return { kind: "unknown", effect, replayed: true };
  }
}
