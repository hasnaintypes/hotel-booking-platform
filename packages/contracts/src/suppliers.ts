import { z } from "zod";
import { optionalBody, optionalTrimmedText, trimmedAs, trimmedText } from "./body";
import { cursorPageSchema } from "./pagination";
import { isoDateTimeSchema, uuidSchema } from "./primitives";

export const SUPPLIER_ENVIRONMENT_VALUES = ["sandbox", "production"] as const;
export const SUPPLIER_HEALTH_STATUS_VALUES = ["unknown", "ok", "degraded", "down"] as const;
export const SUPPLIER_CREDENTIAL_STATUS_VALUES = ["active", "retired"] as const;
export const SUPPLIER_LIVE_MODE_GUARD_KEYS = [
  "reconciliationEnabled",
  "killSwitchReady",
  "mutationLedgerReady",
] as const;

export const supplierEnvironmentSchema = z.enum(SUPPLIER_ENVIRONMENT_VALUES);
export const supplierHealthStatusSchema = z.enum(SUPPLIER_HEALTH_STATUS_VALUES);
export const supplierCredentialStatusSchema = z.enum(SUPPLIER_CREDENTIAL_STATUS_VALUES);

export const SUPPLIER_KEY_PATTERN = /^[a-z][a-z0-9_-]{1,63}$/;
export const SUPPLIER_ADAPTER_KIND_PATTERN = /^[a-z][a-z0-9_-]{1,63}$/;
export const SUPPLIER_CREDENTIAL_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
export const SUPPLIER_MARKET_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
export const SUPPLIER_CURRENCY_PATTERN = /^[A-Z]{3}$/;

const supplierKeyInput = trimmedAs(
  z.string().regex(SUPPLIER_KEY_PATTERN, "Use 2-64 lowercase letters, digits, _ or -"),
);
const supplierAdapterKindInput = trimmedAs(
  z.string().regex(SUPPLIER_ADAPTER_KIND_PATTERN, "Use 2-64 lowercase letters, digits, _ or -"),
);
const credentialNameInput = trimmedAs(
  z.string().regex(SUPPLIER_CREDENTIAL_NAME_PATTERN, "Use 1-64 letters, digits, _ . or -"),
);
const marketsInput = z
  .array(trimmedAs(z.string().regex(SUPPLIER_MARKET_PATTERN)))
  .max(100)
  .refine((values) => new Set(values).size === values.length, "Markets must be unique");
const currenciesInput = z
  .array(trimmedAs(z.string().regex(SUPPLIER_CURRENCY_PATTERN)))
  .max(100)
  .refine((values) => new Set(values).size === values.length, "Currencies must be unique");

/** Public metadata of a supplier configuration, including computed live-mode readiness. */
export const supplierConfigSchema = z.object({
  id: uuidSchema,
  supplierId: uuidSchema,
  environment: supplierEnvironmentSchema,
  enabled: z.boolean(),
  liveMode: z.boolean(),
  settings: z.record(z.string(), z.unknown()),
  markets: z.array(z.string()),
  currencies: z.array(z.string()),
  healthStatus: supplierHealthStatusSchema,
  lastHealthCheckAt: isoDateTimeSchema.nullable(),
  lastHealthError: z.string().nullable(),
  liveModeReady: z.boolean(),
  liveModeBlockers: z.array(z.string()),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

/** Credential metadata only: ciphertext, IV, auth tag and key material never cross the wire. */
export const supplierCredentialSchema = z.object({
  id: uuidSchema,
  supplierId: uuidSchema,
  environment: supplierEnvironmentSchema,
  name: z.string(),
  keyId: z.string(),
  status: supplierCredentialStatusSchema,
  version: z.number().int(),
  retiredAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

/** A supplier with both environment configurations and credential metadata. */
export const supplierSchema = z.object({
  id: uuidSchema,
  key: z.string(),
  name: z.string(),
  adapterKind: z.string(),
  enabled: z.boolean(),
  configurations: z.array(supplierConfigSchema),
  credentials: z.array(supplierCredentialSchema),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const supplierPageSchema = cursorPageSchema(supplierSchema);

export type SupplierEnvironment = (typeof SUPPLIER_ENVIRONMENT_VALUES)[number];
export type SupplierHealthStatus = (typeof SUPPLIER_HEALTH_STATUS_VALUES)[number];
export type SupplierCredentialStatus = (typeof SUPPLIER_CREDENTIAL_STATUS_VALUES)[number];
export type SupplierConfig = z.infer<typeof supplierConfigSchema>;
export type SupplierCredential = z.infer<typeof supplierCredentialSchema>;
export type Supplier = z.infer<typeof supplierSchema>;
export type SupplierPage = z.infer<typeof supplierPageSchema>;

/** `POST /api/v1/admin/suppliers`. */
export const createSupplierRequestSchema = z.object({
  key: supplierKeyInput,
  name: trimmedText(120, 1),
  adapterKind: supplierAdapterKindInput,
  enabled: z.boolean().optional(),
});

/** `PATCH /api/v1/admin/suppliers/:id`. Disabling a supplier also clears its live mode. */
export const updateSupplierRequestSchema = optionalBody(
  z.object({
    name: trimmedText(120, 1).optional(),
    adapterKind: supplierAdapterKindInput.optional(),
    enabled: z.boolean().optional(),
  }),
);

/**
 * `PATCH /api/v1/admin/suppliers/:id/environments/:environment`. Creates the configuration on
 * first use; omitted fields keep their current values (or safe defaults for a new row).
 */
export const updateSupplierConfigRequestSchema = optionalBody(
  z.object({
    enabled: z.boolean().optional(),
    liveMode: z.boolean().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
    markets: marketsInput.optional(),
    currencies: currenciesInput.optional(),
  }),
);

/**
 * `POST /api/v1/admin/suppliers/:id/credentials/rotate`. The plaintext value is encrypted before
 * it reaches storage and is never returned or logged.
 */
export const rotateSupplierCredentialRequestSchema = z.object({
  environment: supplierEnvironmentSchema,
  name: credentialNameInput,
  value: z.string().min(1).max(8_192),
});

/** `POST /api/v1/admin/suppliers/:id/credentials/:credentialId/retire`. */
export const retireSupplierCredentialRequestSchema = optionalBody(
  z.object({
    reason: optionalTrimmedText(500, 3),
  }),
);

export type CreateSupplierRequest = z.infer<typeof createSupplierRequestSchema>;
export type UpdateSupplierRequest = z.infer<typeof updateSupplierRequestSchema>;
export type UpdateSupplierConfigRequest = z.infer<typeof updateSupplierConfigRequestSchema>;
export type RotateSupplierCredentialRequest = z.infer<typeof rotateSupplierCredentialRequestSchema>;
export type RetireSupplierCredentialRequest = z.infer<typeof retireSupplierCredentialRequestSchema>;
