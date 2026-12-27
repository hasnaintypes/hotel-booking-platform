import { describe, expect, it } from "vitest";
import {
  canonicalSupplierEffectJson,
  jsonSafe,
  supplierEffectRequestHash,
} from "./supplier-effect-hash";

describe("supplier effect request hashing", () => {
  it("is stable across object key order and nested key order", () => {
    const first = {
      effectType: "book",
      request: {
        clientReference: "ref-1",
        guest: { lastName: "Guest", firstName: "Gus" },
        offer: { checkIn: "2027-01-10", price: { currency: "GBP", netAmountMinor: 1000 } },
      },
    };
    const reordered = {
      request: {
        offer: { price: { netAmountMinor: 1000, currency: "GBP" }, checkIn: "2027-01-10" },
        guest: { firstName: "Gus", lastName: "Guest" },
        clientReference: "ref-1",
      },
      effectType: "book",
    };

    expect(canonicalSupplierEffectJson(first)).toBe(canonicalSupplierEffectJson(reordered));
    expect(supplierEffectRequestHash(first)).toBe(supplierEffectRequestHash(reordered));
    expect(supplierEffectRequestHash(first)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("serializes dates as ISO strings and omits undefined fields", () => {
    expect(
      canonicalSupplierEffectJson({
        expiresAt: new Date("2027-01-10T10:00:00.000Z"),
        optional: undefined,
        nested: { kept: true, omitted: undefined },
      }),
    ).toBe('{"expiresAt":"2027-01-10T10:00:00.000Z","nested":{"kept":true}}');

    expect(supplierEffectRequestHash({ value: undefined })).toBe(supplierEffectRequestHash({}));
  });

  it("changes when the payload changes", () => {
    const base = { effectType: "book", request: { clientReference: "ref-1" } };
    expect(supplierEffectRequestHash(base)).not.toBe(
      supplierEffectRequestHash({
        effectType: "book",
        request: { clientReference: "ref-2" },
      }),
    );
    expect(supplierEffectRequestHash(base)).not.toBe(
      supplierEffectRequestHash({ ...base, effectType: "cancel" }),
    );
  });

  it("keeps array order significant and normalizes array holes to null", () => {
    expect(canonicalSupplierEffectJson({ values: [1, 2] })).not.toBe(
      canonicalSupplierEffectJson({ values: [2, 1] }),
    );
    expect(canonicalSupplierEffectJson({ values: [1, undefined] })).toBe('{"values":[1,null]}');
  });

  it("returns a JSON-safe snapshot of a response", () => {
    const source = { status: "confirmed", nested: { at: new Date("2027-01-10T00:00:00.000Z") } };
    const safe = jsonSafe(source);
    expect(safe).toEqual({
      status: "confirmed",
      nested: { at: "2027-01-10T00:00:00.000Z" },
    });
    expect(safe).not.toBe(source);
  });
});
