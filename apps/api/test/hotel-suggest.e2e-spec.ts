import { hotelSuggestResponseSchema } from "@hotel-booking/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-app";
import { anonymous, insertHotel, registerUser } from "./support/helpers";
import { routes } from "./support/routes";

describe("GET /api/v1/hotels/suggest", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    const owner = await registerUser(t);
    const ownerId = owner.user._id;

    await insertHotel(t, ownerId, {
      name: "Harbour Grand",
      city: "Brighton",
      country: "United Kingdom",
      imageUrls: [
        "https://res.cloudinary.test/harbour-first.jpg",
        "https://res.cloudinary.test/harbour-second.jpg",
      ],
    });
    await insertHotel(t, ownerId, {
      name: "Brighton Lodge",
      city: "Brighton",
      country: "United Kingdom",
      imageUrls: [],
    });
    await insertHotel(t, ownerId, {
      name: "Seine View",
      city: "Paris",
      country: "France",
    });
    await insertHotel(t, ownerId, {
      name: "Hidden Harbour",
      city: "Brighton",
      isActive: false,
    });
    for (let i = 1; i <= 25; i += 1) {
      await insertHotel(t, ownerId, {
        name: `Bulk Hotel ${i}`,
        city: "Manchester",
        country: "United Kingdom",
      });
    }
  });

  afterAll(async () => {
    await t.close();
  });

  const suggest = (query: Record<string, string> = {}) =>
    anonymous(t).get(routes.hotels.suggest).query(query);

  it("returns a small typed payload matching a query across name, city and country", async () => {
    const res = await suggest({ q: "brighton" });
    expect(res.status).toBe(200);
    const parsed = hotelSuggestResponseSchema.parse(res.body);
    expect(parsed.data.map((row) => row.name).sort()).toEqual(["Brighton Lodge", "Harbour Grand"]);

    const byName = await suggest({ q: "seine" });
    expect(byName.body.data).toEqual([
      expect.objectContaining({ name: "Seine View", city: "Paris", country: "France" }),
    ]);

    const byCountry = await suggest({ q: "FRANCE" });
    expect(byCountry.body.data.map((row: { name: string }) => row.name)).toContain("Seine View");
  });

  it("returns the first image as thumbnail and null when there is none", async () => {
    const res = await suggest({ q: "brighton" });
    const rows = res.body.data as Array<{ name: string; thumbnail: string | null }>;
    expect(rows.find((row) => row.name === "Harbour Grand")?.thumbnail).toBe(
      "https://res.cloudinary.test/harbour-first.jpg",
    );
    expect(rows.find((row) => row.name === "Brighton Lodge")?.thumbnail).toBeNull();
  });

  it("excludes inactive hotels and bounds every response", async () => {
    const brighton = await suggest({ q: "brighton" });
    expect(brighton.body.data.map((row: { name: string }) => row.name)).not.toContain(
      "Hidden Harbour",
    );

    const everything = await suggest();
    expect(everything.status).toBe(200);
    expect(everything.body.data).toHaveLength(10);

    const limited = await suggest({ limit: "3" });
    expect(limited.body.data).toHaveLength(3);

    const maximum = await suggest({ limit: "20" });
    expect(maximum.body.data).toHaveLength(20);
  });

  it("treats pattern characters literally", async () => {
    const res = await suggest({ q: "%" });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it.each([
    ["limit=0", "limit"],
    ["limit=21", "limit"],
    ["limit=abc", "limit"],
    [`q=${"x".repeat(101)}`, "q"],
  ])("rejects %s with a field-level 400", async (query, field) => {
    const res = await anonymous(t).get(`${routes.hotels.suggest}?${query}`);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_FAILED");
    expect(res.body.errors.map((error: { field: string }) => error.field)).toContain(field);
  });
});
