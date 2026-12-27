import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import type { SupplierAdapter } from "../src/index.js";
import {
  assertSupplierConformance,
  formatSupplierConformanceReport,
  runSupplierConformance,
} from "../src/testing/index.js";

type SandboxAdapterInput = {
  readonly supplierId: string;
  readonly environment: "sandbox";
  readonly credentials: Readonly<Record<string, string>>;
};

type SandboxAdapterFactory = (
  input: SandboxAdapterInput,
) => SupplierAdapter | Promise<SupplierAdapter>;

type SandboxAdapterModule = {
  readonly createSandboxAdapter?: SandboxAdapterFactory;
  readonly default?: SandboxAdapterFactory;
};

const modulePath = process.env.SUPPLIER_SANDBOX_ADAPTER_MODULE?.trim();
const describeSandbox = modulePath ? describe : describe.skip;

describeSandbox("supplier sandbox conformance (on-demand)", () => {
  it("runs the full conformance suite against the configured sandbox adapter module", async () => {
    if (!modulePath) throw new Error("SUPPLIER_SANDBOX_ADAPTER_MODULE is not configured");
    const supplierId = process.env.SUPPLIER_SANDBOX_SUPPLIER_ID?.trim() || "sandbox-supplier";
    const rawCredentials = process.env.SUPPLIER_SANDBOX_CREDENTIALS?.trim();
    const credentials: Record<string, string> = {};
    if (rawCredentials) {
      const parsed: unknown = JSON.parse(rawCredentials);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("SUPPLIER_SANDBOX_CREDENTIALS must be a JSON object of string values");
      }
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value !== "string") {
          throw new Error(`SUPPLIER_SANDBOX_CREDENTIALS value for "${key}" must be a string`);
        }
        credentials[key] = value;
      }
    }

    const loaded = (await import(pathToFileURL(resolve(modulePath)).href)) as SandboxAdapterModule;
    const factory = loaded.createSandboxAdapter ?? loaded.default;
    if (typeof factory !== "function") {
      throw new Error(
        "The sandbox adapter module must export createSandboxAdapter(input) or a default factory",
      );
    }
    const adapter = await factory({ supplierId, environment: "sandbox", credentials });
    const report = await runSupplierConformance(adapter, {
      requestPrefix: process.env.SUPPLIER_SANDBOX_REQUEST_PREFIX?.trim() || `sandbox-${Date.now()}`,
    });
    if (report.failed > 0) {
      throw new Error(formatSupplierConformanceReport(report));
    }
    assertSupplierConformance(report);
    expect(report.passed).toBeGreaterThan(0);
  }, 120_000);
});
