import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-app";
import { anonymous, registerAdmin, registerUser } from "./support/helpers";
import { routes } from "./support/routes";

const baseRule = (overrides: Record<string, unknown> = {}) => ({
  name: "UK market markup",
  scope: "market",
  scopeValue: "UK",
  kind: "percent",
  priority: 10,
  percentBps: 1_000,
  ...overrides,
});

describe("pricing rules admin API", () => {
  let t: TestApp;
  let admin: Awaited<ReturnType<typeof registerAdmin>>;
  let guest: Awaited<ReturnType<typeof registerUser>>;
  let ruleId: string;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await registerAdmin(t);
    guest = await registerUser(t);
  });

  afterAll(async () => {
    await t.close();
  });

  it("requires admin pricing permissions for every route", async () => {
    expect((await anonymous(t).get(routes.pricing.list)).status).toBe(401);
    expect((await guest.agent.get(routes.pricing.list)).status).toBe(403);
    expect((await guest.agent.post(routes.pricing.list).send(baseRule())).status).toBe(403);
    expect(
      (
        await guest.agent.post(routes.pricing.preview).send({
          netAmountMinor: 10_000,
          checkIn: "2026-07-01",
          checkOut: "2026-07-03",
        })
      ).status,
    ).toBe(403);
    expect((await guest.agent.get(routes.pricing.byId(randomUUID()))).status).toBe(403);
    expect(
      (await guest.agent.patch(routes.pricing.byId(randomUUID())).send({ priority: 5 })).status,
    ).toBe(403);
  });

  it("creates, lists, filters, updates and audits rules", async () => {
    const created = await admin.agent.post(routes.pricing.list).send(baseRule());
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: "UK market markup",
      scope: "market",
      scopeValue: "UK",
      kind: "percent",
      priority: 10,
      currencyCode: "GBP",
      percentBps: 1_000,
      fixedMinor: null,
      tiers: [],
      rounding: { mode: "half-up", incrementMinor: 1 },
      displayPolicy: { taxes: "separate", fees: "separate" },
      allowNegativeMargin: false,
      enabled: true,
      validFrom: null,
      validUntil: null,
    });
    ruleId = created.body.id;

    expect((await admin.agent.get(routes.pricing.byId(ruleId))).body.id).toBe(ruleId);
    expect((await admin.agent.get(routes.pricing.list)).body.data).toHaveLength(1);
    expect(
      (await admin.agent.get(routes.pricing.list).query({ scope: "market" })).body.data,
    ).toHaveLength(1);
    expect(
      (await admin.agent.get(routes.pricing.list).query({ scope: "hotel" })).body.data,
    ).toHaveLength(0);
    expect(
      (await admin.agent.get(routes.pricing.list).query({ kind: "fixed" })).body.data,
    ).toHaveLength(0);
    expect(
      (await admin.agent.get(routes.pricing.list).query({ enabled: "false" })).body.data,
    ).toHaveLength(0);
    expect((await admin.agent.get(routes.pricing.list).query({ q: "uk" })).body.data).toHaveLength(
      1,
    );

    const updated = await admin.agent
      .patch(routes.pricing.byId(ruleId))
      .send({ name: "UK raised markup", priority: 20, enabled: false });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      name: "UK raised markup",
      priority: 20,
      enabled: false,
    });
    expect(
      (await admin.agent.get(routes.pricing.list).query({ enabled: "false" })).body.data,
    ).toHaveLength(1);

    const audit = await admin.agent.get(routes.auditLog).query({ entityType: "pricing_rule" });
    expect(audit.status).toBe(200);
    const actions = audit.body.data.map((entry: { action: string }) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining(["pricing_rule.created", "pricing_rule.updated"]),
    );

    expect((await admin.agent.patch(routes.pricing.byId(ruleId)).send({})).status).toBe(400);
    expect((await admin.agent.get(routes.pricing.byId(randomUUID()))).status).toBe(404);
    expect((await admin.agent.get(routes.pricing.byId("not-a-uuid"))).status).toBe(400);
  });

  it("rejects invalid shapes, negative margins and bad validity windows", async () => {
    const invalid = await admin.agent
      .post(routes.pricing.list)
      .send(baseRule({ kind: "fixed", percentBps: 1_000, fixedMinor: 500 }));
    expect(invalid.status).toBe(400);

    const negative = await admin.agent
      .post(routes.pricing.list)
      .send(baseRule({ percentBps: -500 }));
    expect(negative.status).toBe(400);
    expect(negative.body.detail).toMatch(/negative margin/i);

    const negativeAllowed = await admin.agent.post(routes.pricing.list).send(
      baseRule({
        name: "Promo discount",
        scope: "hotel",
        scopeValue: "hotel-negative",
        percentBps: -500,
        allowNegativeMargin: true,
      }),
    );
    expect(negativeAllowed.status).toBe(201);
    expect(negativeAllowed.body.allowNegativeMargin).toBe(true);

    const badWindow = await admin.agent.post(routes.pricing.list).send(
      baseRule({
        validFrom: "2026-02-01T00:00:00.000Z",
        validUntil: "2026-01-01T00:00:00.000Z",
      }),
    );
    expect(badWindow.status).toBe(400);

    const invalidTiers = await admin.agent.post(routes.pricing.list).send(
      baseRule({
        kind: "tiered",
        percentBps: null,
        tiers: [
          { fromNetMinor: 0, toNetMinor: 10_000, percentBps: 500 },
          { fromNetMinor: 9_000, toNetMinor: null, percentBps: 800 },
        ],
      }),
    );
    expect(invalidTiers.status).toBe(400);
  });

  it("previews precedence and draft rules without persisting them", async () => {
    const marketRule = await admin.agent.post(routes.pricing.list).send(
      baseRule({
        name: "UK market preview",
        scopeValue: "UK",
        priority: 10,
        percentBps: 1_000,
        enabled: true,
      }),
    );
    expect(marketRule.status).toBe(201);

    const preview = await admin.agent.post(routes.pricing.preview).send({
      netAmountMinor: 10_000,
      taxesMinor: 2_000,
      feesMinor: 500,
      checkIn: "2026-07-01",
      checkOut: "2026-07-03",
      computedAt: "2026-06-01T12:00:00.000Z",
      context: { market: "UK", hotelId: "hotel-1" },
      draftRule: baseRule({
        name: "Hotel draft override",
        scope: "hotel",
        scopeValue: "hotel-1",
        percentBps: 2_000,
        displayPolicy: { taxes: "included", fees: "separate" },
      }),
    });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({
      appliedRuleName: "Hotel draft override",
      snapshot: {
        version: 2,
        currency: "GBP",
        nights: 2,
        subtotalMinor: 12_000,
        taxesMinor: 2_000,
        feesMinor: 500,
        totalMinor: 12_500,
        computedAt: "2026-06-01T12:00:00.000Z",
        rounding: { mode: "half-up", currencyExponent: 2, incrementMinor: 1 },
        pricing: {
          netAmountMinor: 10_000,
          marginMinor: 2_000,
          appliedRuleId: "draft-preview",
          computedFrom: "supplier_net",
          display: { taxes: "included", fees: "separate" },
        },
      },
    });
    expect(preview.body.snapshot.pricing.ruleTrace).toContainEqual(
      expect.objectContaining({
        ruleId: "draft-preview",
        outcome: "applied",
        reason: "applied",
      }),
    );

    // The draft rule is not persisted.
    expect(
      (await admin.agent.get(routes.pricing.list).query({ scope: "hotel" })).body.data,
    ).toHaveLength(1);
  });
});
