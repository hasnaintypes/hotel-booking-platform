import { SUPPLIER_LIVE_MODE_GUARD_KEYS, type SupplierEnvironment } from "@hotel-booking/contracts";

export const LIVE_MODE_BLOCKERS = {
  supplierDisabled: "supplier_disabled",
  configurationDisabled: "configuration_disabled",
  environmentNotProduction: "environment_not_production",
  adapterNotRegistered: "adapter_not_registered",
  noActiveCredentials: "no_active_credentials",
  credentialDecryptionFailed: "credential_decryption_failed",
} as const;

export type LiveModeGuardInput = {
  supplierEnabled: boolean;
  environment: SupplierEnvironment;
  configurationEnabled: boolean;
  adapterRegistered: boolean;
  activeCredentialCount: number;
  allActiveCredentialsDecryptable: boolean;
  settings: Readonly<Record<string, unknown>>;
};

export type LiveModeGuardEvaluation = {
  ready: boolean;
  blockers: string[];
};

/** Stable blocker list; a setting guard is satisfied only by an explicit boolean `true`. */
export function evaluateLiveModeGuard(input: LiveModeGuardInput): LiveModeGuardEvaluation {
  const blockers: string[] = [];
  if (!input.supplierEnabled) blockers.push(LIVE_MODE_BLOCKERS.supplierDisabled);
  if (input.environment !== "production") {
    blockers.push(LIVE_MODE_BLOCKERS.environmentNotProduction);
  }
  if (!input.configurationEnabled) blockers.push(LIVE_MODE_BLOCKERS.configurationDisabled);
  if (!input.adapterRegistered) blockers.push(LIVE_MODE_BLOCKERS.adapterNotRegistered);
  if (input.activeCredentialCount === 0) {
    blockers.push(LIVE_MODE_BLOCKERS.noActiveCredentials);
  } else if (!input.allActiveCredentialsDecryptable) {
    blockers.push(LIVE_MODE_BLOCKERS.credentialDecryptionFailed);
  }
  for (const key of SUPPLIER_LIVE_MODE_GUARD_KEYS) {
    if (input.settings[key] !== true) blockers.push(`missing_guard:${key}`);
  }
  return { ready: blockers.length === 0, blockers };
}
