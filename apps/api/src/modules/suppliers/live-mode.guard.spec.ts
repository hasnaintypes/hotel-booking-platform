import { describe, expect, it } from "vitest";
import { evaluateLiveModeGuard, type LiveModeGuardInput } from "./live-mode.guard";

const ready: LiveModeGuardInput = {
  supplierEnabled: true,
  environment: "production",
  configurationEnabled: true,
  adapterRegistered: true,
  activeCredentialCount: 1,
  allActiveCredentialsDecryptable: true,
  settings: {
    reconciliationEnabled: true,
    killSwitchReady: true,
    mutationLedgerReady: true,
  },
};

describe("evaluateLiveModeGuard", () => {
  it("is ready only when every guard passes", () => {
    expect(evaluateLiveModeGuard(ready)).toEqual({ ready: true, blockers: [] });
  });

  it("reports every unsatisfied guard at once", () => {
    const result = evaluateLiveModeGuard({
      supplierEnabled: false,
      environment: "sandbox",
      configurationEnabled: false,
      adapterRegistered: false,
      activeCredentialCount: 0,
      allActiveCredentialsDecryptable: false,
      settings: { reconciliationEnabled: true, killSwitchReady: "true" },
    });

    expect(result.ready).toBe(false);
    expect(result.blockers).toEqual(
      expect.arrayContaining([
        "supplier_disabled",
        "environment_not_production",
        "configuration_disabled",
        "adapter_not_registered",
        "no_active_credentials",
        "missing_guard:killSwitchReady",
        "missing_guard:mutationLedgerReady",
      ]),
    );
    expect(result.blockers).not.toContain("missing_guard:reconciliationEnabled");
  });

  it("distinguishes missing credentials from undecryptable credentials", () => {
    expect(
      evaluateLiveModeGuard({
        ...ready,
        activeCredentialCount: 0,
        allActiveCredentialsDecryptable: false,
      }).blockers,
    ).toContain("no_active_credentials");

    const failed = evaluateLiveModeGuard({
      ...ready,
      activeCredentialCount: 2,
      allActiveCredentialsDecryptable: false,
    });
    expect(failed.blockers).toEqual(["credential_decryption_failed"]);
  });

  it("requires each safety flag to be an explicit boolean true", () => {
    for (const value of [false, "true", 1, null, undefined]) {
      const result = evaluateLiveModeGuard({
        ...ready,
        settings: {
          reconciliationEnabled: true,
          killSwitchReady: value,
          mutationLedgerReady: true,
        },
      });
      expect(result.ready).toBe(false);
      expect(result.blockers).toEqual(["missing_guard:killSwitchReady"]);
    }
  });
});
