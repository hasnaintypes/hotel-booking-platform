import type { z } from "zod";
import { describe, expectTypeOf, it } from "vitest";
import { pricingPreviewResponseSchema, pricingRuleSchema } from "@hotel-booking/contracts";
import type { PricingRule, PricingSnapshotV2 } from "@hotel-booking/pricing";

type Mutable<T> = T extends readonly (infer U)[]
  ? Mutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

/**
 * `packages/contracts` depends only on Zod, so pricing rule and snapshot shapes are declared there.
 * These assertions fail to compile if the contract drifts from the pricing engine.
 */
describe("pricing contract compatibility", () => {
  it("keeps the published rule contract compatible with the engine rule", () => {
    expectTypeOf<
      Omit<z.infer<typeof pricingRuleSchema>, "createdByUserId" | "createdAt" | "updatedAt">
    >().toExtend<PricingRule>();
  });

  it("keeps the engine snapshot serializable as the published snapshot contract", () => {
    expectTypeOf<Mutable<PricingSnapshotV2>>().toExtend<
      z.infer<typeof pricingPreviewResponseSchema>["snapshot"]
    >();
  });
});
