import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

describe("pricing supplier isolation", () => {
  it("rejects pricing code importing a supplier adapter package", async () => {
    const eslint = new ESLint();
    const [result] = await eslint.lintText(
      'import { HotelXAdapter } from "@hotel-booking/supplier-adapter-hotelx";\nexport const adapter = HotelXAdapter;',
      { filePath: "src/quote.ts" },
    );
    expect(result.messages.some((message) => message.ruleId === "no-restricted-imports")).toBe(
      true,
    );
  });

  it("rejects pricing code importing app core or an adapter by relative path", async () => {
    const eslint = new ESLint();
    const [result] = await eslint.lintText(
      'import { BookingsService } from "../../apps/api/src/modules/bookings/bookings.service";\nexport const service = BookingsService;',
      { filePath: "src/quote.ts" },
    );
    expect(result.messages.some((message) => message.ruleId === "no-restricted-imports")).toBe(
      true,
    );
  });

  it("allows pricing source to import its own modules", async () => {
    const eslint = new ESLint();
    const [result] = await eslint.lintText(
      'import { money } from "./money.js";\nexport const value = money;',
      { filePath: "src/quote.ts" },
    );
    expect(result.messages.filter((message) => message.ruleId === "no-restricted-imports")).toEqual(
      [],
    );
  });
});
