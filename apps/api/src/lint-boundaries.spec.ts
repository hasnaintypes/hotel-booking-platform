import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const lintModuleFile = async (source: string) => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(source, {
    filePath: "src/modules/leak/leak.service.ts",
  });
  return result.messages;
};

describe("module import boundaries", () => {
  it("rejects another module's internal schema", async () => {
    const messages = await lintModuleFile(
      'import { Secret } from "../other/schemas/secret.schema";\nexport const secret = Secret;',
    );
    expect(messages.some((message) => message.ruleId === "no-restricted-imports")).toBe(true);
  });

  it("rejects another module's repository", async () => {
    const messages = await lintModuleFile(
      'import { LeakRepository } from "../other/repositories/leak.repository";\nexport const repo = LeakRepository;',
    );
    expect(messages.some((message) => message.ruleId === "no-restricted-imports")).toBe(true);
  });

  it("allows another module's exported service", async () => {
    const messages = await lintModuleFile(
      'import { OtherService } from "../other/other.service";\nexport const service = OtherService;',
    );
    expect(messages.filter((message) => message.ruleId === "no-restricted-imports")).toEqual([]);
  });

  it("rejects booking code importing an inventory provider implementation", async () => {
    const eslint = new ESLint({ cwd: process.cwd() });
    const [result] = await eslint.lintText(
      'import { ManagedInventoryProvider } from "../inventory/providers/managed-inventory.provider";\nexport const provider = ManagedInventoryProvider;',
      { filePath: "src/modules/bookings/leak.service.ts" },
    );
    expect(result.messages.some((message) => message.ruleId === "no-restricted-imports")).toBe(
      true,
    );
  });

  it("rejects core booking code importing a supplier adapter", async () => {
    const eslint = new ESLint({ cwd: process.cwd() });
    const [result] = await eslint.lintText(
      'import { HotelXAdapter } from "../suppliers/adapters/hotelx/hotelx.adapter";\nexport const adapter = HotelXAdapter;',
      { filePath: "src/modules/bookings/leak.service.ts" },
    );
    expect(result.messages.some((message) => message.ruleId === "no-restricted-imports")).toBe(
      true,
    );
  });

  it("rejects core domain and payment code importing a supplier adapter package", async () => {
    const eslint = new ESLint({ cwd: process.cwd() });
    const [paymentResult] = await eslint.lintText(
      'import { HotelXAdapter } from "@hotel-booking/supplier-adapter-hotelx";\nexport const adapter = HotelXAdapter;',
      { filePath: "src/modules/payments/leak.service.ts" },
    );
    const [domainResult] = await eslint.lintText(
      'import { HotelXAdapter } from "../../modules/suppliers/adapters/hotelx/hotelx.adapter";\nexport const adapter = HotelXAdapter;',
      { filePath: "src/domain/inventory/leak.ts" },
    );
    expect(
      paymentResult.messages.some((message) => message.ruleId === "no-restricted-imports"),
    ).toBe(true);
    expect(
      domainResult.messages.some((message) => message.ruleId === "no-restricted-imports"),
    ).toBe(true);
  });

  it("rejects a supplier adapter importing core code or another package", async () => {
    const eslint = new ESLint({ cwd: process.cwd() });
    const [coreResult] = await eslint.lintText(
      'import { BookingsService } from "../../../bookings/bookings.service";\nexport const service = BookingsService;',
      { filePath: "src/modules/suppliers/adapters/hotelx/hotelx.adapter.ts" },
    );
    const [packageResult] = await eslint.lintText(
      'import { z } from "@hotel-booking/contracts";\nexport const schema = z;',
      { filePath: "src/modules/suppliers/adapters/hotelx/hotelx.adapter.ts" },
    );
    expect(coreResult.messages.some((message) => message.ruleId === "no-restricted-imports")).toBe(
      true,
    );
    expect(
      packageResult.messages.some((message) => message.ruleId === "no-restricted-imports"),
    ).toBe(true);
  });

  it("allows a supplier adapter to import supplier-kit and its own mapper", async () => {
    const eslint = new ESLint({ cwd: process.cwd() });
    const [result] = await eslint.lintText(
      'import type { SupplierAdapter } from "@hotel-booking/supplier-kit";\nimport { mapOffer } from "./mappers.js";\nexport type Adapter = SupplierAdapter;\nexport const offer = mapOffer;',
      { filePath: "src/modules/suppliers/adapters/hotelx/hotelx.adapter.ts" },
    );
    expect(result.messages.filter((message) => message.ruleId === "no-restricted-imports")).toEqual(
      [],
    );
  });
});
