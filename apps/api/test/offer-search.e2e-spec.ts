import { eq } from "drizzle-orm";
import { offers, type Database } from "@hotel-booking/db";
import { offerSearchResponseSchema } from "@hotel-booking/contracts";
import {
  type SupplierAdapter,
  type SupplierCallContext,
  type SupplierSearchRequest,
} from "@hotel-booking/supplier-kit";
import { ConfigurableMockSupplier } from "@hotel-booking/supplier-kit/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DATABASE } from "../src/database/postgres.database";
import { SupplierAdapterRegistry } from "../src/modules/suppliers/supplier-adapter.registry";
import { createTestApp, type TestApp } from "./support/create-app";
import { insertHotel, registerAdmin, registerUser, withEnv } from "./support/helpers";
import { routes } from "./support/routes";

const DAY_MS = 24 * 60 * 60 * 1000;
const PER_SUPPLIER_BUDGET_MS = 500;
const GLOBAL_BUDGET_MS = 1000;

const dateOnly = (offsetDays: number): string =>
  new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

const futureStay = (offsetDays = 20, nights = 2) => ({
  checkIn: dateOnly(offsetDays),
  checkOut: dateOnly(offsetDays + nights),
});

describe("concurrent offer search (#75)", () => {
  let t: TestApp;
  let db: Database;
  let admin: Awaited<ReturnType<typeof registerAdmin>>;
  let restoreEnv: () => void;
  const createdSupplierIds: string[] = [];
  let supplierSequence = 0;

  const registry = () => t.app.get(SupplierAdapterRegistry);

  const createSupplier = async (input: {
    key: string;
    name: string;
    createAdapter: (config: {
      supplier: { id: string; key: string; name: string };
    }) => SupplierAdapter;
  }) => {
    supplierSequence += 1;
    const kind = `search-kind-${supplierSequence}`;
    registry().register(kind, (factoryInput) =>
      input.createAdapter({ supplier: factoryInput.supplier }),
    );
    const created = await admin.agent.post(routes.suppliers.list).send({
      key: input.key,
      name: input.name,
      adapterKind: kind,
      enabled: true,
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    createdSupplierIds.push(id);
    const configured = await admin.agent
      .patch(routes.suppliers.config(id, "sandbox"))
      .send({ enabled: true, currencies: ["GBP"], settings: {} });
    expect(configured.status).toBe(200);
    return { id, key: input.key, name: input.name };
  };

  const mockSupplier = (
    config: { supplier: { key: string } },
    options: ConstructorParameters<typeof ConfigurableMockSupplier>[0] = {},
    hooks: { onStart?: () => void; onEnd?: () => void } = {},
  ): SupplierAdapter => {
    const adapter = new ConfigurableMockSupplier({
      supplierId: config.supplier.key,
      environment: "sandbox",
      ...options,
    });
    if (!hooks.onStart && !hooks.onEnd) return adapter;
    return new Proxy(adapter, {
      get(target, property) {
        if (property === "searchAvailability") {
          return async (request: SupplierSearchRequest, context?: SupplierCallContext) => {
            hooks.onStart?.();
            try {
              return await target.searchAvailability(request, context);
            } finally {
              hooks.onEnd?.();
            }
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };

  /**
   * Keeps one mock adapter instance per registered supplier, so tokens increment across requests
   * like a real supplier service and concurrent searches do not collide on rate keys.
   */
  const sharedMock = (
    options: ConstructorParameters<typeof ConfigurableMockSupplier>[0] = {},
    hooks: { onStart?: () => void; onEnd?: () => void } = {},
  ) => {
    let adapter: SupplierAdapter | undefined;
    return ({ supplier }: { supplier: { key: string; name?: string } }) => {
      if (!adapter) adapter = mockSupplier({ supplier }, options, hooks);
      return adapter;
    };
  };

  const newHotel = async () => {
    const owner = await registerUser(t);
    return insertHotel(t, owner.user._id, {
      pricePerNight: 125,
      city: "London",
      country: "United Kingdom",
      adultCount: 2,
      childCount: 1,
    });
  };

  const search = (
    agent: Awaited<ReturnType<typeof registerUser>>["agent"],
    query: Record<string, string>,
  ) => agent.get(routes.offers.search).query(query);

  beforeAll(async () => {
    restoreEnv = withEnv({
      SEARCH_PER_SUPPLIER_BUDGET_MS: String(PER_SUPPLIER_BUDGET_MS),
      SEARCH_GLOBAL_BUDGET_MS: String(GLOBAL_BUDGET_MS),
      SEARCH_CACHE_TTL_MS: "30000",
      SEARCH_MAX_SUPPLIERS: "10",
    });
    t = await createTestApp();
    db = t.app.get<Database>(DATABASE);
    admin = await registerAdmin(t);
  });

  afterEach(async () => {
    for (const id of createdSupplierIds.splice(0)) {
      await admin.agent.patch(routes.suppliers.byId(id)).send({ enabled: false });
    }
  });

  afterAll(async () => {
    await t.close();
    restoreEnv();
  });

  it("fans out, persists guest-owned quotes and hides raw supplier rate keys", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const calls: number[] = [];
    await createSupplier({
      key: "alpha-search",
      name: "Alpha Inventory",
      createAdapter: sharedMock({}, { onStart: () => calls.push(Date.now()) }),
    });
    const stay = futureStay();

    const res = await search(guest.agent, {
      hotelId: hotel.id,
      ...stay,
      adultCount: "1",
      childCount: "0",
    });
    expect(res.status).toBe(200);
    const parsed = offerSearchResponseSchema.parse(res.body);
    expect(parsed.cached).toBe(false);
    expect(parsed.partial).toBe(false);
    expect(parsed.suppliers).toEqual([
      expect.objectContaining({
        supplierId: "alpha-search",
        supplierName: "Alpha Inventory",
        status: "ok",
        offerCount: 2,
      }),
    ]);
    expect(calls).toHaveLength(1);

    const managed = parsed.data.filter((item) => item.source === "managed");
    const supplierItems = parsed.data.filter((item) => item.source === "supplier");
    expect(managed).toHaveLength(1);
    expect(supplierItems).toHaveLength(2);
    for (const item of parsed.data) {
      expect(item.hotel).toMatchObject({
        id: hotel.id,
        name: hotel.name,
        city: "London",
      });
      expect(item.checkIn).toBe(stay.checkIn);
      expect(item.checkOut).toBe(stay.checkOut);
    }
    for (const item of supplierItems) {
      expect(item.supplier).toEqual({ id: "alpha-search", name: "Alpha Inventory" });
      expect(item.boardBasis).toBe("breakfast");
    }
    expect(JSON.stringify(res.body)).not.toContain("fake-rate-key");
    expect(JSON.stringify(res.body)).not.toContain("rateKey");

    const rows = await db.select().from(offers).where(eq(offers.createdByUserId, guest.user._id));
    expect(rows).toHaveLength(3);
    const supplierRows = rows.filter((row) => row.source === "supplier");
    expect(supplierRows).toHaveLength(2);
    for (const row of supplierRows) {
      expect(row.createdByUserId).toBe(guest.user._id);
      expect(row.supplierId).toBe("alpha-search");
      expect(row.supplierOfferId).toMatch(/^fake-rate-key-alpha-search-/);
      expect(row.metadata).toMatchObject({ provider: "alpha-search", boardBasis: "breakfast" });
    }
  });

  it("returns partial results when one supplier fails", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    await createSupplier({
      key: "good-partial",
      name: "Good Supplier",
      createAdapter: sharedMock(),
    });
    await createSupplier({
      key: "bad-partial",
      name: "Bad Supplier",
      createAdapter: ({ supplier }) =>
        ({
          supplierId: supplier.key,
          capabilities: {
            operations: ["searchAvailability"],
            markets: [],
            currencies: ["GBP"],
            confirmationModes: [],
          },
          searchAvailability: async () => {
            throw new Error("supplier unavailable");
          },
          healthCheck: async () => ({ status: "down", checkedAt: new Date() }),
        }) as unknown as SupplierAdapter,
    });

    const res = await search(guest.agent, { hotelId: hotel.id, ...futureStay(24) });
    expect(res.status).toBe(200);
    expect(res.body.partial).toBe(true);
    expect(res.body.data.some((item: { source: string }) => item.source === "managed")).toBe(true);
    expect(
      res.body.data.filter(
        (item: { source: string; supplier?: { id: string } | null }) =>
          item.source === "supplier" && item.supplier?.id === "good-partial",
      ),
    ).toHaveLength(2);
    const goodStatus = res.body.suppliers.find(
      (entry: { supplierId: string }) => entry.supplierId === "good-partial",
    );
    const badStatus = res.body.suppliers.find(
      (entry: { supplierId: string }) => entry.supplierId === "bad-partial",
    );
    expect(goodStatus).toMatchObject({ status: "ok", offerCount: 2 });
    expect(badStatus).toMatchObject({ status: "error", offerCount: 0 });
  });

  it("times out a hanging supplier, aborts it and returns within the global budget", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    let aborted = false;
    await createSupplier({
      key: "hanging-supplier",
      name: "Hanging Supplier",
      createAdapter: ({ supplier }) =>
        ({
          supplierId: supplier.key,
          capabilities: {
            operations: ["searchAvailability"],
            markets: [],
            currencies: ["GBP"],
            confirmationModes: [],
          },
          searchAvailability: (
            _request: SupplierSearchRequest,
            context?: SupplierCallContext,
          ): Promise<never> =>
            new Promise((_resolve, reject) => {
              context?.signal?.addEventListener(
                "abort",
                () => {
                  aborted = true;
                  reject(new Error("aborted by search budget"));
                },
                { once: true },
              );
            }),
          healthCheck: async () => ({ status: "ok", checkedAt: new Date() }),
        }) as unknown as SupplierAdapter,
    });

    const startedAt = Date.now();
    const res = await search(guest.agent, { hotelId: hotel.id, ...futureStay(28) });
    const elapsedMs = Date.now() - startedAt;

    expect(res.status).toBe(200);
    expect(res.body.partial).toBe(true);
    expect(elapsedMs).toBeLessThan(GLOBAL_BUDGET_MS + 150);
    expect(aborted).toBe(true);
    expect(res.body.suppliers).toEqual([
      expect.objectContaining({
        supplierId: "hanging-supplier",
        status: "timeout",
        offerCount: 0,
      }),
    ]);
    expect(res.body.data.some((item: { source: string }) => item.source === "managed")).toBe(true);
  });

  it("deduplicates identical offers across suppliers while keeping own inventory", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    await createSupplier({
      key: "dedupe-a",
      name: "Dedupe A",
      createAdapter: sharedMock(),
    });
    await createSupplier({
      key: "dedupe-b",
      name: "Dedupe B",
      createAdapter: sharedMock(),
    });

    const res = await search(guest.agent, { hotelId: hotel.id, ...futureStay(32) });
    expect(res.status).toBe(200);
    const data = res.body.data as Array<{
      source: string;
      supplier: { id: string } | null;
      boardBasis: string;
    }>;
    expect(data.filter((item) => item.source === "managed")).toHaveLength(1);
    const supplierItems = data.filter((item) => item.source === "supplier");
    expect(supplierItems).toHaveLength(2);
    expect(supplierItems.every((item) => item.supplier?.id === "dedupe-a")).toBe(true);
    expect(supplierItems.every((item) => item.boardBasis === "breakfast")).toBe(true);
  });

  it("caches assembled results per guest and never shares quote ids between guests", async () => {
    const hotel = await newHotel();
    const firstGuest = await registerUser(t);
    const secondGuest = await registerUser(t);
    let calls = 0;
    await createSupplier({
      key: "cache-supplier",
      name: "Cache Supplier",
      createAdapter: sharedMock({}, { onStart: () => (calls += 1) }),
    });
    const query = { hotelId: hotel.id, ...futureStay(36) };

    const first = await search(firstGuest.agent, query);
    expect(first.status).toBe(200);
    expect(first.body.cached).toBe(false);
    expect(calls).toBe(1);

    const second = await search(firstGuest.agent, query);
    expect(second.status).toBe(200);
    expect(second.body.cached).toBe(true);
    expect(second.body.generatedAt).toBe(first.body.generatedAt);
    expect(second.body.data.map((item: { id: string }) => item.id)).toEqual(
      first.body.data.map((item: { id: string }) => item.id),
    );
    expect(calls).toBe(1);

    const otherGuest = await search(secondGuest.agent, query);
    expect(otherGuest.status).toBe(200);
    expect(otherGuest.body.cached).toBe(false);
    expect(calls).toBe(2);
    const firstIds = new Set(first.body.data.map((item: { id: string }) => item.id));
    expect(otherGuest.body.data.some((item: { id: string }) => firstIds.has(item.id))).toBe(false);
  });

  it("filters, sorts and cursor-paginates the assembled result set", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    await createSupplier({
      key: "page-supplier",
      name: "Page Supplier",
      createAdapter: sharedMock(),
    });
    const stay = futureStay(40);

    const first = await search(guest.agent, {
      hotelId: hotel.id,
      ...stay,
      sortOption: "priceAsc",
      limit: "1",
    });
    expect(first.status).toBe(200);
    expect(first.body.data).toHaveLength(1);
    expect(first.body.pageInfo.hasMore).toBe(true);
    expect(first.body.pageInfo.nextCursor).toEqual(expect.any(String));

    const items = [...first.body.data];
    let cursor = first.body.pageInfo.nextCursor as string;
    while (cursor) {
      const next = await search(guest.agent, {
        hotelId: hotel.id,
        ...stay,
        sortOption: "priceAsc",
        limit: "1",
        cursor,
      });
      expect(next.status).toBe(200);
      items.push(...next.body.data);
      cursor = next.body.pageInfo.nextCursor as string | null;
      if (!cursor) break;
    }
    expect(items).toHaveLength(3);
    const amounts = items.map((item: { totalMinor: number }) => item.totalMinor);
    expect([...amounts].sort((left, right) => left - right)).toEqual(amounts);
    expect(new Set(items.map((item: { id: string }) => item.id)).size).toBe(3);

    const wrongScope = await search(guest.agent, {
      hotelId: hotel.id,
      ...stay,
      sortOption: "priceDesc",
      limit: "1",
      cursor: first.body.pageInfo.nextCursor as string,
    });
    expect(wrongScope.status).toBe(400);
    expect(wrongScope.body.code).toBe("VALIDATION_FAILED");

    const descending = await search(guest.agent, {
      hotelId: hotel.id,
      ...stay,
      sortOption: "priceDesc",
      limit: "10",
    });
    const descendingAmounts = descending.body.data.map(
      (item: { totalMinor: number }) => item.totalMinor,
    );
    expect([...descendingAmounts].sort((left, right) => right - left)).toEqual(descendingAmounts);

    const supplierOnly = await search(guest.agent, {
      hotelId: hotel.id,
      ...stay,
      source: "supplier",
    });
    expect(supplierOnly.status).toBe(200);
    expect(supplierOnly.body.data).toHaveLength(2);
    expect(
      supplierOnly.body.data.every((item: { source: string }) => item.source === "supplier"),
    ).toBe(true);

    const managedOnly = await search(guest.agent, {
      hotelId: hotel.id,
      ...stay,
      boardBasis: "room_only",
    });
    expect(managedOnly.status).toBe(200);
    expect(managedOnly.body.data).toHaveLength(1);
    expect(managedOnly.body.data[0].source).toBe("managed");
  });

  it("skips supplier offers that do not map to active canonical hotels", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    await createSupplier({
      key: "destination-supplier",
      name: "Destination Supplier",
      createAdapter: sharedMock(),
    });

    const res = await search(guest.agent, {
      destination: "London",
      ...futureStay(44),
    });
    expect(res.status).toBe(200);
    expect(res.body.suppliers).toEqual([
      expect.objectContaining({
        supplierId: "destination-supplier",
        status: "empty",
        offerCount: 0,
      }),
    ]);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data.every((item: { source: string }) => item.source === "managed")).toBe(true);
    expect(
      res.body.data.some((item: { hotel: { id: string } }) => item.hotel.id === hotel.id),
    ).toBe(true);
  });

  it("validates currency, price range, stay dates and normalises ISO instants", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const stay = futureStay(48);

    const unsupportedCurrency = await search(guest.agent, {
      hotelId: hotel.id,
      ...stay,
      currency: "USD",
    });
    expect(unsupportedCurrency.status).toBe(400);
    expect(unsupportedCurrency.body.code).toBe("VALIDATION_FAILED");
    expect(unsupportedCurrency.body.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: "currency" })]),
    );

    const badRange = await search(guest.agent, {
      hotelId: hotel.id,
      ...stay,
      currency: "gbp",
      minPrice: "500",
      maxPrice: "100",
    });
    expect(badRange.status).toBe(400);
    expect(badRange.body.code).toBe("VALIDATION_FAILED");

    const badStay = await search(guest.agent, {
      hotelId: hotel.id,
      checkIn: stay.checkOut,
      checkOut: stay.checkIn,
    });
    expect(badStay.status).toBe(400);

    const instantStay = {
      checkIn: `${stay.checkIn}T23:30:00-05:00`,
      checkOut: `${stay.checkOut}T23:30:00-05:00`,
    };
    const res = await search(guest.agent, {
      hotelId: hotel.id,
      ...instantStay,
      currency: "gbp",
    });
    expect(res.status).toBe(200);
    expect(res.body.data[0].checkIn).toBe(dateOnly(49));
    expect(res.body.data[0].checkOut).toBe(dateOnly(51));
  });

  it("fans out concurrently across requests and suppliers at target concurrency", async () => {
    const hotel = await newHotel();
    const guests = await Promise.all(Array.from({ length: 5 }, () => registerUser(t)));
    let active = 0;
    let maxActive = 0;
    let totalCalls = 0;
    for (const key of ["load-a", "load-b", "load-c"]) {
      await createSupplier({
        key,
        name: `Load ${key}`,
        createAdapter: sharedMock(
          { latencyMs: { searchAvailability: 100 } },
          {
            onStart: () => {
              active += 1;
              totalCalls += 1;
              maxActive = Math.max(maxActive, active);
            },
            onEnd: () => {
              active -= 1;
            },
          },
        ),
      });
    }
    const query = { hotelId: hotel.id, ...futureStay(52) };

    const results = await Promise.all(
      guests.map(async (guest) => {
        const startedAt = Date.now();
        const res = await search(guest.agent, query);
        return { res, elapsedMs: Date.now() - startedAt };
      }),
    );

    expect(maxActive).toBeGreaterThanOrEqual(4);
    expect(totalCalls).toBe(15);
    for (const { res, elapsedMs } of results) {
      expect(res.status).toBe(200);
      expect(res.body.partial).toBe(false);
      expect(elapsedMs).toBeLessThan(GLOBAL_BUDGET_MS + 150);
      expect(
        res.body.suppliers.every(
          (entry: { status: string; offerCount: number }) =>
            entry.status === "ok" && entry.offerCount === 2,
        ),
      ).toBe(true);
    }
  });
});
