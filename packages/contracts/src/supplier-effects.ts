import { z } from "zod";
import { isoDateTimeSchema, uuidSchema } from "./primitives";

/** Feature flag key backing the global and per-supplier supplier mutation kill switch. */
export const SUPPLIER_KILL_SWITCH_FLAG_KEY = "supplier.mutation_kill_switch";

export const SUPPLIER_EFFECT_TYPE_VALUES = ["book", "cancel"] as const;
export const SUPPLIER_EFFECT_OUTCOME_VALUES = [
  "pending",
  "succeeded",
  "failed",
  "unknown",
] as const;

export const supplierEffectTypeSchema = z.enum(SUPPLIER_EFFECT_TYPE_VALUES);
export const supplierEffectOutcomeSchema = z.enum(SUPPLIER_EFFECT_OUTCOME_VALUES);

export type SupplierEffectType = (typeof SUPPLIER_EFFECT_TYPE_VALUES)[number];
export type SupplierEffectOutcome = (typeof SUPPLIER_EFFECT_OUTCOME_VALUES)[number];

/**
 * Current kill switch state for one scope. `supplierId` is null for the global switch. A scope
 * with no stored row is represented as released (`engaged: false`) with no timestamp.
 */
export const supplierKillSwitchStateSchema = z.object({
  key: z.string(),
  supplierId: uuidSchema.nullable(),
  engaged: z.boolean(),
  reason: z.string().nullable(),
  updatedAt: isoDateTimeSchema.nullable(),
});

/** One supplier's override in the admin overview, alongside the effective combined state. */
export const supplierKillSwitchEntrySchema = z.object({
  supplierId: uuidSchema,
  supplierKey: z.string(),
  supplierName: z.string(),
  supplierEnabled: z.boolean(),
  override: supplierKillSwitchStateSchema.nullable(),
  effectiveEngaged: z.boolean(),
});

export const supplierKillSwitchOverviewSchema = z.object({
  global: supplierKillSwitchStateSchema,
  suppliers: z.array(supplierKillSwitchEntrySchema),
});

/** `PATCH /api/v1/admin/supplier-kill-switches/global` and `.../suppliers/:supplierId`. */
export const updateSupplierKillSwitchRequestSchema = z.object({
  engaged: z.boolean(),
  reason: z.preprocess(
    (value) => (value === null ? undefined : typeof value === "string" ? value.trim() : value),
    z.string().min(3).max(500).optional(),
  ),
});

export type SupplierKillSwitchState = z.infer<typeof supplierKillSwitchStateSchema>;
export type SupplierKillSwitchEntry = z.infer<typeof supplierKillSwitchEntrySchema>;
export type SupplierKillSwitchOverview = z.infer<typeof supplierKillSwitchOverviewSchema>;
export type UpdateSupplierKillSwitchRequest = z.infer<typeof updateSupplierKillSwitchRequestSchema>;
