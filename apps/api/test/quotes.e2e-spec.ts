import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { bookings, offers, type Database } from "@hotel-booking/db";
import { quoteResponseSchema } from "@hotel-booking/contracts";
import {
  type SupplierAdapter,
  type SupplierCallContext,
  type SupplierCheckRateRequest,
} from "@hotel-booking/supplier-kit";
import { ConfigurableMockSupplier } from "@hotel-booking/supplier-kit/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DATABASE } from "../src/database/postgres.database";
import { OffersService } from "../src/modules/inventory/offers.service";
import { SupplierAdapterRegistry } from "../src/modules/suppliers/supplier-adapter.registry";
import { createTestApp, type TestApp } from "./support/create-app";
import { createFakeClock } from "./support/fake-clock";
import { insertHotel, registerAdmin, registerUser, withEnv } from "./support/helpers";
import { routes } from "./support/routes";

const DAY_MS = 24 * 60 * 60 * 1000;
const QUOTE_TIMEOUT_MS = 150;
const RECHECK_THRESHOLD_SECONDS = 300;

type MockHandles = {
  mock: ConfigurableMockSupplier;
  counts: { checkRate: number };
};

describe("quote lifecycle and supplier revalidation (#76)", () => {
  const clock = createFakeClock(new Date("2027-06-01T10:00:00.000Z"));
  let t: TestApp;
  let db: Database;
  let admin: Awaited<ReturnType<typeof registerAdmin>>;
  let owner: Awaited<ReturnType<typeof registerUser>>;
  let restoreEnv: () => void;
  const createdSupplierIds: string[] = [];
  let supplierSequence = 0;

  const registry = () => t.app.get(SupplierAdapterRegistry);

  const dateOnly = (offsetDays: number): string =>
    new Date(clock.now().getTime() + offsetDays * DAY_MS).toISOString().slice(0, 10);

  const futureStay = (offsetDays = 20, nights = 2) => ({
    checkIn: dateOnly(offsetDays),
    checkOut: dateOnly(offsetDays + nights),
  });

  const bookBody = (
    offerId: string,
    hotelId: string,
    stay: { checkIn: string; checkOut: string },
  ) => ({
    offerId,
    hotelId,
    adultCount: 1,
    childCount: 0,
    firstName: "Gus",
    lastName: "Guest",
    email: "guest@example.test",
    checkIn: `${stay.checkIn}T00:00:00.000Z`,
    checkOut: `${stay.checkOut}T00:00:00.000Z`,
  });

  const createSupplier = async (
    key: string,
    options: ConstructorParameters<typeof ConfigurableMockSupplier>[0] = {},
  ): Promise<MockHandles> => {
    supplierSequence += 1;
    const kind = `quote-kind-${supplierSequence}`;
    const mock = new ConfigurableMockSupplier({
      supplierId: key,
      environment: "sandbox",
      clock,
      ...options,
    });
    const counts = { checkRate: 0 };
    const adapter = new Proxy(mock, {
      get(target, property) {
        if (property === "checkRate") {
          return (request: SupplierCheckRateRequest, context?: SupplierCallContext) => {
            counts.checkRate += 1;
            return target.checkRate(request, context);
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as unknown as SupplierAdapter;
    registry().register(kind, () => adapter);
    const created = await admin.agent.post(routes.suppliers.list).send({
      key,
      name: `Supplier ${key}`,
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
    return { mock, counts };
  };

  const newHotel = async () =>
    insertHotel(t, owner.user._id, {
      pricePerNight: 125,
      city: "London",
      country: "United Kingdom",
      adultCount: 2,
      childCount: 1,
    });

  const searchSupplier = async (
    agent: Awaited<ReturnType<typeof registerUser>>["agent"],
    hotelId: string,
    stay: { checkIn: string; checkOut: string },
  ) => {
    const res = await agent.get(routes.offers.search).query({
      hotelId,
      ...stay,
      adultCount: "1",
      childCount: "0",
      source: "supplier",
      limit: "10",
    });
    expect(res.status).toBe(200);
    const items = (
      res.body.data as Array<{ id: string; source: string; totalMinor: number }>
    ).filter((item) => item.source === "supplier");
    expect(items.length).toBeGreaterThanOrEqual(1);
    return items;
  };

  const offerRow = async (id: string) => {
    const [row] = await db.select().from(offers).where(eq(offers.id, id));
    return row;
  };

  const bookingsCount = async () => {
    const rows = await db.select({ id: bookings.id }).from(bookings);
    return rows.length;
  };

  beforeAll(async () => {
    restoreEnv = withEnv({
      QUOTE_RECHECK_THRESHOLD_SECONDS: String(RECHECK_THRESHOLD_SECONDS),
      QUOTE_CHECK_TIMEOUT_MS: String(QUOTE_TIMEOUT_MS),
      SEARCH_CACHE_TTL_MS: "0",
    });
    t = await createTestApp({ clock });
    db = t.app.get<Database>(DATABASE);
    admin = await registerAdmin(t);
    owner = await registerUser(t);
  });

  afterEach(async () => {
    for (const id of createdSupplierIds.splice(0)) {
      await admin.agent.patch(routes.suppliers.byId(id)).send({ enabled: false });
    }
  });

  beforeEach(() => {
    t.stripe.client.paymentIntents.create.mockClear();
  });

  afterAll(async () => {
    await t.close();
    restoreEnv();
  });

  it("checks an unchanged supplier quote and keeps the public response free of rate keys", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const supplier = await createSupplier("quote-active");
    const stay = futureStay();
    const [item] = await searchSupplier(guest.agent, hotel.id, stay);

    const res = await guest.agent.post(routes.quotes.create).send({ offerId: item!.id });

    expect(res.status).toBe(200);
    const parsed = quoteResponseSchema.parse(res.body);
    expect(parsed).toMatchObject({
      id: item!.id,
      status: "active",
      requiresAcceptance: false,
      proposedOffer: null,
      offer: { id: item!.id, totalMinor: item!.totalMinor },
    });
    expect(supplier.counts.checkRate).toBe(1);
    expect(JSON.stringify(res.body)).not.toContain("rateKey");
    expect(JSON.stringify(res.body)).not.toContain("fake-rate-key");

    const row = await offerRow(item!.id);
    expect(row).toMatchObject({
      source: "supplier",
      quoteStatus: "active",
      quoteVersion: 2,
      pendingQuote: null,
      totalAmountMinor: item!.totalMinor,
    });
    expect(row?.supplierRateKey).toMatch(/^fake-rate-key-quote-active-/);
  });

  it("surfaces price drift, blocks booking until accepted, then persists the accepted snapshot", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const supplier = await createSupplier("quote-drift");
    const stay = futureStay();
    const [item] = await searchSupplier(guest.agent, hotel.id, stay);
    const originalTotal = item!.totalMinor;
    const originalToken = (await offerRow(item!.id))!.supplierRateKey;
    const originalSnapshot = (await offerRow(item!.id))!.priceSnapshot;

    supplier.mock.driftNextQuote(2_500);
    const changed = await guest.agent.post(routes.quotes.create).send({ offerId: item!.id });

    expect(changed.status).toBe(200);
    const proposed = quoteResponseSchema.parse(changed.body);
    expect(proposed).toMatchObject({
      id: item!.id,
      status: "price_changed",
      requiresAcceptance: true,
      offer: { id: item!.id, totalMinor: originalTotal },
      proposedOffer: { id: item!.id },
    });
    expect(proposed.proposedOffer!.totalMinor).toBeGreaterThan(originalTotal);
    expect(supplier.counts.checkRate).toBe(1);
    expect(JSON.stringify(changed.body)).not.toContain("rateKey");
    expect(JSON.stringify(changed.body)).not.toContain("fake-rate-key");

    const pendingRow = await offerRow(item!.id);
    expect(pendingRow).toMatchObject({
      quoteStatus: "price_changed",
      quoteVersion: 2,
      totalAmountMinor: originalTotal,
      supplierRateKey: originalToken,
      priceSnapshot: originalSnapshot,
    });
    expect(pendingRow?.pendingQuote).toMatchObject({
      totalAmountMinor: proposed.proposedOffer!.totalMinor,
      supplierRateKey: originalToken,
    });

    const bookingsBefore = await bookingsCount();
    const blocked = await guest.agent
      .post(routes.bookings.create)
      .set("Idempotency-Key", randomUUID())
      .send(bookBody(item!.id, hotel.id, stay));
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("CONFLICT");
    expect(blocked.body.message).toMatch(/price has changed/i);
    expect(await bookingsCount()).toBe(bookingsBefore);
    expect(t.stripe.client.paymentIntents.create).not.toHaveBeenCalled();

    const repeat = await guest.agent.post(routes.quotes.create).send({ offerId: item!.id });
    expect(repeat.status).toBe(200);
    expect(repeat.body.status).toBe("price_changed");
    expect(repeat.body.proposedOffer.totalMinor).toBe(proposed.proposedOffer!.totalMinor);
    expect(supplier.counts.checkRate).toBe(1);

    const accepted = await guest.agent
      .post(routes.quotes.create)
      .send({ offerId: item!.id, acceptPriceChange: true });
    expect(accepted.status).toBe(200);
    const acceptedBody = quoteResponseSchema.parse(accepted.body);
    expect(acceptedBody).toMatchObject({
      status: "active",
      requiresAcceptance: false,
      proposedOffer: null,
      offer: { id: item!.id, totalMinor: proposed.proposedOffer!.totalMinor },
    });
    expect(supplier.counts.checkRate).toBe(2);

    const acceptedRow = await offerRow(item!.id);
    expect(acceptedRow).toMatchObject({
      quoteStatus: "active",
      quoteVersion: 3,
      pendingQuote: null,
      totalAmountMinor: proposed.proposedOffer!.totalMinor,
    });
    expect(acceptedRow?.priceSnapshot).toMatchObject({
      totalMinor: proposed.proposedOffer!.totalMinor,
    });

    const booked = await guest.agent
      .post(routes.bookings.create)
      .set("Idempotency-Key", randomUUID())
      .send(bookBody(item!.id, hotel.id, stay));
    expect(booked.status).toBe(201);
    expect(booked.body).toMatchObject({
      offerId: item!.id,
      totalCost: proposed.proposedOffer!.totalMinor / 100,
    });

    const [bookingRow] = await db.select().from(bookings).where(eq(bookings.id, booked.body._id));
    expect(bookingRow).toMatchObject({
      offerId: item!.id,
      totalAmountMinor: proposed.proposedOffer!.totalMinor,
      inventorySource: "supplier",
      supplierId: "quote-drift",
      supplierReference: originalToken,
    });
    expect(bookingRow?.priceSnapshot).toMatchObject({
      totalMinor: proposed.proposedOffer!.totalMinor,
    });
  });

  it("marks a quote sold out when the supplier reports no availability", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    await createSupplier("quote-unavailable", { priceDrift: { unavailable: true } });
    const stay = futureStay();
    const [item] = await searchSupplier(guest.agent, hotel.id, stay);

    const res = await guest.agent.post(routes.quotes.create).send({ offerId: item!.id });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CONFLICT");
    expect(res.body.message).toMatch(/no longer available/i);

    const row = await offerRow(item!.id);
    expect(row?.quoteStatus).toBe("sold_out");
    expect(row?.pendingQuote).toBeNull();

    const again = await guest.agent.post(routes.quotes.create).send({ offerId: item!.id });
    expect(again.status).toBe(409);

    const bookingsBefore = await bookingsCount();
    const booked = await guest.agent
      .post(routes.bookings.create)
      .set("Idempotency-Key", randomUUID())
      .send(bookBody(item!.id, hotel.id, stay));
    expect(booked.status).toBe(409);
    expect(await bookingsCount()).toBe(bookingsBefore);
    expect(t.stripe.client.paymentIntents.create).not.toHaveBeenCalled();
  });

  it("marks a quote sold out when the supplier definitively rejects the rate key", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const supplier = await createSupplier("quote-expired-key");
    const stay = futureStay();
    const [item] = await searchSupplier(guest.agent, hotel.id, stay);

    supplier.mock.expireRateKeys();
    const res = await guest.agent.post(routes.quotes.create).send({ offerId: item!.id });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/no longer available/i);
    const row = await offerRow(item!.id);
    expect(row?.quoteStatus).toBe("sold_out");
    expect(row?.quoteVersion).toBe(2);
  });

  it("returns 502 on transient and timed-out checkRate calls without marking the quote sold out", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const supplier = await createSupplier("quote-upstream");
    const stay = futureStay();
    const [item] = await searchSupplier(guest.agent, hotel.id, stay);

    supplier.mock.queueFailure("checkRate", "retryable", { code: "temporary_failure" });
    const transient = await guest.agent.post(routes.quotes.create).send({ offerId: item!.id });
    expect(transient.status).toBe(502);
    expect(transient.body.code).toBe("UPSTREAM_ERROR");
    expect(await offerRow(item!.id)).toMatchObject({
      quoteStatus: "active",
      quoteVersion: 1,
      pendingQuote: null,
    });

    const recovered = await guest.agent.post(routes.quotes.create).send({ offerId: item!.id });
    expect(recovered.status).toBe(200);
    expect(recovered.body.status).toBe("active");

    supplier.mock.setLatency("checkRate", QUOTE_TIMEOUT_MS * 4);
    const timedOut = await guest.agent.post(routes.quotes.create).send({ offerId: item!.id });
    expect(timedOut.status).toBe(502);
    expect(timedOut.body.code).toBe("UPSTREAM_ERROR");
    expect((await offerRow(item!.id))?.quoteStatus).toBe("active");
    supplier.mock.setLatency("checkRate", 0);
  });

  it("books fresh quotes without checkRate and refreshes stale unchanged quotes during booking", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const supplier = await createSupplier("quote-stale-ok");
    const stay = futureStay();
    const items = await searchSupplier(guest.agent, hotel.id, stay);
    expect(items.length).toBeGreaterThanOrEqual(2);

    const fresh = await guest.agent
      .post(routes.bookings.create)
      .set("Idempotency-Key", randomUUID())
      .send(bookBody(items[0]!.id, hotel.id, stay));
    expect(fresh.status).toBe(201);
    expect(supplier.counts.checkRate).toBe(0);

    clock.advance(RECHECK_THRESHOLD_SECONDS / 60 + 1);
    const stale = await guest.agent
      .post(routes.bookings.create)
      .set("Idempotency-Key", randomUUID())
      .send(bookBody(items[1]!.id, hotel.id, stay));
    expect(stale.status).toBe(201);
    expect(supplier.counts.checkRate).toBe(1);
    expect(stale.body.totalCost).toBe(items[1]!.totalMinor / 100);

    const [bookingRow] = await db.select().from(bookings).where(eq(bookings.id, stale.body._id));
    expect(bookingRow?.priceSnapshot).toMatchObject({ totalMinor: items[1]!.totalMinor });
    expect((await offerRow(items[1]!.id))?.quoteStatus).toBe("active");
  });

  it("blocks stale booking on drift, persists the proposal and books after acceptance", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const supplier = await createSupplier("quote-stale-drift");
    const stay = futureStay();
    const [item] = await searchSupplier(guest.agent, hotel.id, stay);
    const originalTotal = item!.totalMinor;

    clock.advance(RECHECK_THRESHOLD_SECONDS / 60 + 1);
    supplier.mock.driftNextQuote(3_000);
    const bookingsBefore = await bookingsCount();
    const blocked = await guest.agent
      .post(routes.bookings.create)
      .set("Idempotency-Key", randomUUID())
      .send(bookBody(item!.id, hotel.id, stay));

    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toMatch(/price has changed/i);
    expect(await bookingsCount()).toBe(bookingsBefore);
    expect(t.stripe.client.paymentIntents.create).not.toHaveBeenCalled();
    expect(supplier.counts.checkRate).toBe(1);

    const changedRow = await offerRow(item!.id);
    expect(changedRow).toMatchObject({
      quoteStatus: "price_changed",
      totalAmountMinor: originalTotal,
    });
    expect(changedRow?.pendingQuote).toMatchObject({ totalAmountMinor: expect.any(Number) });
    const newTotal = (changedRow!.pendingQuote as { totalAmountMinor: number }).totalAmountMinor;
    expect(newTotal).toBeGreaterThan(originalTotal);

    const accepted = await guest.agent
      .post(routes.quotes.create)
      .send({ offerId: item!.id, acceptPriceChange: true });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({
      status: "active",
      offer: { totalMinor: newTotal },
    });

    const booked = await guest.agent
      .post(routes.bookings.create)
      .set("Idempotency-Key", randomUUID())
      .send(bookBody(item!.id, hotel.id, stay));
    expect(booked.status).toBe(201);
    expect(booked.body.totalCost).toBe(newTotal / 100);
    expect(supplier.counts.checkRate).toBe(2);

    const [bookingRow] = await db.select().from(bookings).where(eq(bookings.id, booked.body._id));
    expect(bookingRow).toMatchObject({ totalAmountMinor: newTotal });
    expect(bookingRow?.priceSnapshot).toMatchObject({ totalMinor: newTotal });
  });

  it("blocks stale booking when the supplier reports sold out", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    await createSupplier("quote-stale-soldout", { priceDrift: { unavailable: true } });
    const stay = futureStay();
    const [item] = await searchSupplier(guest.agent, hotel.id, stay);

    clock.advance(RECHECK_THRESHOLD_SECONDS / 60 + 1);
    const bookingsBefore = await bookingsCount();
    const res = await guest.agent
      .post(routes.bookings.create)
      .set("Idempotency-Key", randomUUID())
      .send(bookBody(item!.id, hotel.id, stay));

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/no longer available/i);
    expect(await bookingsCount()).toBe(bookingsBefore);
    expect(t.stripe.client.paymentIntents.create).not.toHaveBeenCalled();
    expect((await offerRow(item!.id))?.quoteStatus).toBe("sold_out");
  });

  it("rejects malformed, unknown, foreign and expired offers before calling the supplier", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const other = await registerUser(t);
    const supplier = await createSupplier("quote-ownership");
    const stay = futureStay();
    const [item] = await searchSupplier(guest.agent, hotel.id, stay);

    const malformed = await guest.agent.post(routes.quotes.create).send({ offerId: "bad-id" });
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe("VALIDATION_FAILED");

    const missing = await guest.agent.post(routes.quotes.create).send({});
    expect(missing.status).toBe(400);

    const unknown = await guest.agent.post(routes.quotes.create).send({ offerId: randomUUID() });
    expect(unknown.status).toBe(404);

    const foreign = await other.agent.post(routes.quotes.create).send({ offerId: item!.id });
    expect(foreign.status).toBe(403);
    expect(supplier.counts.checkRate).toBe(0);

    const past = new Date(clock.now().getTime() - 2 * 60 * 60 * 1000);
    await db
      .update(offers)
      .set({ createdAt: past, expiresAt: new Date(clock.now().getTime() - 60 * 60 * 1000) })
      .where(eq(offers.id, item!.id));
    const expired = await guest.agent.post(routes.quotes.create).send({ offerId: item!.id });
    expect(expired.status).toBe(409);
    expect(expired.body.message).toMatch(/expired/i);
    expect(supplier.counts.checkRate).toBe(0);
  });

  it("checks managed quotes through managed inventory", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const stay = futureStay();
    const quoted = await guest.agent.post(routes.offers.create).send({
      hotelId: hotel.id,
      adultCount: 1,
      childCount: 0,
      checkIn: `${stay.checkIn}T00:00:00.000Z`,
      checkOut: `${stay.checkOut}T00:00:00.000Z`,
    });
    expect(quoted.status).toBe(201);

    const res = await guest.agent.post(routes.quotes.create).send({ offerId: quoted.body.id });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: quoted.body.id,
      status: "active",
      requiresAcceptance: false,
      proposedOffer: null,
      offer: { id: quoted.body.id, totalMinor: quoted.body.totalMinor },
    });
    expect((await offerRow(quoted.body.id))?.quoteVersion).toBe(2);
  });

  it("cleans up expired unbooked quotes while keeping quotes attached to bookings", async () => {
    const hotel = await newHotel();
    const guest = await registerUser(t);
    const supplier = await createSupplier("quote-cleanup");
    const stay = futureStay();
    const items = await searchSupplier(guest.agent, hotel.id, stay);
    expect(items.length).toBeGreaterThanOrEqual(2);

    supplier.mock.driftNextQuote(1_000);
    const changed = await guest.agent.post(routes.quotes.create).send({ offerId: items[0]!.id });
    expect(changed.status).toBe(200);
    expect(changed.body.status).toBe("price_changed");

    const booked = await guest.agent
      .post(routes.bookings.create)
      .set("Idempotency-Key", randomUUID())
      .send(bookBody(items[1]!.id, hotel.id, stay));
    expect(booked.status).toBe(201);

    const past = new Date(clock.now().getTime() - 2 * 60 * 60 * 1000);
    const expiredAt = new Date(clock.now().getTime() - 60 * 60 * 1000);
    for (const item of items) {
      await db
        .update(offers)
        .set({ createdAt: past, expiresAt: expiredAt })
        .where(eq(offers.id, item!.id));
    }

    const removed = await t.app.get(OffersService).cleanupExpired(clock.now());
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(await offerRow(items[0]!.id)).toBeUndefined();
    expect(await offerRow(items[1]!.id)).toBeDefined();
  });
});
