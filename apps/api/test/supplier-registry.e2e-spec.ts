import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { supplierCredentials, type Database } from "@hotel-booking/db";
import type { SupplierAdapter, SupplierHealth } from "@hotel-booking/supplier-kit";
import { DATABASE } from "../src/database/postgres.database";
import { SupplierAdapterRegistry } from "../src/modules/suppliers/supplier-adapter.registry";
import { createTestApp, type TestApp } from "./support/create-app";
import { anonymous, registerAdmin, registerUser } from "./support/helpers";
import { routes } from "./support/routes";

const fakeAdapter = (healthCheck: () => Promise<SupplierHealth>): SupplierAdapter =>
  ({
    supplierId: "fake",
    capabilities: {
      operations: [],
      markets: [],
      currencies: [],
      confirmationModes: [],
    },
    healthCheck,
  }) as unknown as SupplierAdapter;

describe("supplier registry admin API", () => {
  let t: TestApp;
  let admin: Awaited<ReturnType<typeof registerAdmin>>;
  let guest: Awaited<ReturnType<typeof registerUser>>;
  let supplierId: string;
  let rotatedCredentialId: string;
  let rotatedVersionTwoId: string;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await registerAdmin(t);
    guest = await registerUser(t);
  });

  afterAll(async () => {
    await t.close();
  });

  it("requires admin supplier permissions for every registry route", async () => {
    expect((await anonymous(t).get(routes.suppliers.list)).status).toBe(401);
    expect((await guest.agent.get(routes.suppliers.list)).status).toBe(403);
    expect(
      (
        await guest.agent.post(routes.suppliers.list).send({
          key: "guest-supplier",
          name: "Guest",
          adapterKind: "fake-kind",
        })
      ).status,
    ).toBe(403);
    expect((await guest.agent.get(routes.suppliers.byId(randomUUID()))).status).toBe(403);
  });

  it("creates, lists, filters and rejects duplicate supplier keys", async () => {
    const created = await admin.agent.post(routes.suppliers.list).send({
      key: "acme-test",
      name: "Acme Test",
      adapterKind: "fake-kind",
      enabled: false,
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      key: "acme-test",
      name: "Acme Test",
      adapterKind: "fake-kind",
      enabled: false,
      configurations: [],
      credentials: [],
    });
    supplierId = created.body.id;

    expect((await admin.agent.get(routes.suppliers.list)).body.data).toHaveLength(1);
    expect(
      (await admin.agent.get(routes.suppliers.list).query({ q: "acme" })).body.data,
    ).toHaveLength(1);
    expect(
      (await admin.agent.get(routes.suppliers.list).query({ q: "bee" })).body.data,
    ).toHaveLength(0);
    expect(
      (await admin.agent.get(routes.suppliers.list).query({ enabled: "false" })).body.data,
    ).toHaveLength(1);
    expect(
      (await admin.agent.get(routes.suppliers.list).query({ enabled: "true" })).body.data,
    ).toHaveLength(0);

    const duplicate = await admin.agent.post(routes.suppliers.list).send({
      key: "acme-test",
      name: "Duplicate",
      adapterKind: "fake-kind",
    });
    expect(duplicate.status).toBe(409);

    const invalidKey = await admin.agent.post(routes.suppliers.list).send({
      key: "Bad Key!",
      name: "Bad",
      adapterKind: "fake-kind",
    });
    expect(invalidKey.status).toBe(400);
  });

  it("updates a supplier, rejects an empty update and returns 404 for unknown ids", async () => {
    const updated = await admin.agent
      .patch(routes.suppliers.byId(supplierId))
      .send({ name: "Acme Updated", enabled: true });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ name: "Acme Updated", enabled: true });

    expect((await admin.agent.patch(routes.suppliers.byId(supplierId)).send({})).status).toBe(400);
    expect((await admin.agent.get(routes.suppliers.byId(randomUUID()))).status).toBe(404);
    expect((await admin.agent.get(routes.suppliers.byId("not-a-uuid"))).status).toBe(400);
  });

  it("upserts environment configurations and refuses live mode while blockers exist", async () => {
    const production = await admin.agent
      .patch(routes.suppliers.config(supplierId, "production"))
      .send({ enabled: true, markets: ["UK"], currencies: ["GBP"], settings: {} });
    expect(production.status).toBe(200);
    expect(production.body).toMatchObject({
      environment: "production",
      enabled: true,
      liveMode: false,
      liveModeReady: false,
    });
    expect(production.body.liveModeBlockers).toEqual(
      expect.arrayContaining([
        "adapter_not_registered",
        "no_active_credentials",
        "missing_guard:reconciliationEnabled",
        "missing_guard:killSwitchReady",
        "missing_guard:mutationLedgerReady",
      ]),
    );

    const blocked = await admin.agent
      .patch(routes.suppliers.config(supplierId, "production"))
      .send({ liveMode: true });
    expect(blocked.status).toBe(412);
    expect(blocked.body.code).toBe("PRECONDITION_FAILED");
    expect(blocked.body.detail).toMatch(/Live mode is blocked/);
    expect(blocked.body.detail).toContain("no_active_credentials");

    const sandboxLive = await admin.agent
      .patch(routes.suppliers.config(supplierId, "sandbox"))
      .send({ enabled: true, liveMode: true });
    expect(sandboxLive.status).toBe(412);
    expect(sandboxLive.body.detail).toMatch(/only available for production/);

    const sandbox = await admin.agent.patch(routes.suppliers.config(supplierId, "sandbox")).send({
      enabled: true,
      markets: ["UK"],
      currencies: ["GBP"],
      settings: { searchMode: "sandbox" },
    });
    expect(sandbox.status).toBe(200);
    expect(sandbox.body.liveModeBlockers).toContain("environment_not_production");

    const invalidEnvironment = await admin.agent
      .patch(routes.suppliers.config(supplierId, "staging"))
      .send({ enabled: true });
    expect(invalidEnvironment.status).toBe(400);

    const detail = await admin.agent.get(routes.suppliers.byId(supplierId)).expect(200);
    expect(detail.body.configurations).toHaveLength(2);
  });

  it("rotates encrypted credentials, stores no plaintext and returns metadata only", async () => {
    const first = await admin.agent
      .post(routes.suppliers.rotateCredential(supplierId))
      .send({ environment: "production", name: "apiSecret", value: "first-secret-value" });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      supplierId,
      environment: "production",
      name: "apiSecret",
      status: "active",
      version: 1,
    });
    expect(JSON.stringify(first.body)).not.toContain("first-secret-value");
    expect(first.body).not.toHaveProperty("ciphertext");
    expect(first.body).not.toHaveProperty("iv");
    expect(first.body).not.toHaveProperty("authTag");
    rotatedCredentialId = first.body.id;

    const rotated = await admin.agent
      .post(routes.suppliers.rotateCredential(supplierId))
      .send({ environment: "production", name: "apiSecret", value: "second-secret-value" });
    expect(rotated.status).toBe(200);
    expect(rotated.body).toMatchObject({ status: "active", version: 2 });
    expect(JSON.stringify(rotated.body)).not.toContain("second-secret-value");
    rotatedVersionTwoId = rotated.body.id;

    const detail = await admin.agent.get(routes.suppliers.byId(supplierId)).expect(200);
    expect(detail.body.credentials).toHaveLength(2);
    expect(JSON.stringify(detail.body)).not.toContain("secret-value");
    expect(detail.body.credentials).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: rotatedCredentialId, status: "retired", version: 1 }),
        expect.objectContaining({ id: rotatedVersionTwoId, status: "active", version: 2 }),
      ]),
    );

    const rows = await t.app
      .get<Database>(DATABASE)
      .select()
      .from(supplierCredentials)
      .where(eq(supplierCredentials.id, rotatedVersionTwoId));
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.ciphertext).not.toContain("second-secret-value");
    expect(row.keyId).toBe("dev-local-key");
    expect(row.iv.length).toBeGreaterThan(0);
    expect(row.authTag.length).toBeGreaterThan(0);

    const alreadyRetired = await admin.agent
      .post(routes.suppliers.retireCredential(supplierId, rotatedCredentialId))
      .send({});
    expect(alreadyRetired.status).toBe(409);
  });

  it("records a down health check when no adapter is registered for the kind", async () => {
    const response = await admin.agent
      .post(routes.suppliers.healthCheck(supplierId, "production"))
      .send();
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      healthStatus: "down",
      lastHealthError: 'No adapter is registered for kind "fake-kind"',
    });
    expect(response.body.lastHealthCheckAt).toEqual(expect.any(String));
  });

  it("enables production live mode only when every guard passes and protects the last credential", async () => {
    const registry = t.app.get(SupplierAdapterRegistry);
    const healthCheck = vi.fn(async (): Promise<SupplierHealth> => ({
      status: "ok",
      checkedAt: new Date(),
    }));
    const factory = vi.fn(() => fakeAdapter(healthCheck));
    registry.register("fake-kind", factory);

    const settings = await admin.agent
      .patch(routes.suppliers.config(supplierId, "production"))
      .send({
        settings: {
          reconciliationEnabled: true,
          killSwitchReady: true,
          mutationLedgerReady: true,
        },
      });
    expect(settings.status).toBe(200);
    expect(settings.body.liveModeBlockers).toEqual([]);
    expect(settings.body.liveModeReady).toBe(true);

    const live = await admin.agent
      .patch(routes.suppliers.config(supplierId, "production"))
      .send({ liveMode: true });
    expect(live.status).toBe(200);
    expect(live.body).toMatchObject({ liveMode: true, liveModeReady: true, liveModeBlockers: [] });

    const health = await admin.agent
      .post(routes.suppliers.healthCheck(supplierId, "production"))
      .send();
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ healthStatus: "ok", lastHealthError: null });
    expect(healthCheck).toHaveBeenCalledTimes(1);

    const adapter = await registry.getAdapter(supplierId, "production");
    expect(adapter.supplierId).toBe("fake");
    expect(factory).toHaveBeenLastCalledWith(
      expect.objectContaining({
        supplier: expect.objectContaining({ id: supplierId, key: "acme-test" }),
        configuration: expect.objectContaining({
          supplierId: "acme-test",
          environment: "production",
          settings: {
            reconciliationEnabled: true,
            killSwitchReady: true,
            mutationLedgerReady: true,
          },
        }),
        credentials: { apiSecret: "second-secret-value" },
      }),
    );
    const sandboxAdapter = await registry.getAdapter(supplierId, "sandbox");
    expect(sandboxAdapter.supplierId).toBe("fake");

    const retireLast = await admin.agent
      .post(routes.suppliers.retireCredential(supplierId, rotatedVersionTwoId))
      .send({ reason: "Trying to remove the only live credential" });
    expect(retireLast.status).toBe(412);
    expect(retireLast.body.detail).toMatch(/last active credential/);

    const disable = await admin.agent
      .patch(routes.suppliers.config(supplierId, "production"))
      .send({ enabled: false, liveMode: false });
    expect(disable.status).toBe(200);
    expect(disable.body).toMatchObject({ enabled: false, liveMode: false });

    const retired = await admin.agent
      .post(routes.suppliers.retireCredential(supplierId, rotatedVersionTwoId))
      .send({ reason: "Retired after live mode was disabled" });
    expect(retired.status).toBe(200);
    expect(retired.body.status).toBe("retired");
    expect(retired.body.retiredAt).toEqual(expect.any(String));
  });

  it("clears configuration switches when the supplier is disabled and audits every change", async () => {
    const before = await admin.agent.get(routes.suppliers.byId(supplierId)).expect(200);
    expect(
      before.body.configurations.find(
        (configuration: { environment: string }) => configuration.environment === "sandbox",
      ),
    ).toMatchObject({ enabled: true, liveMode: false });

    const disabled = await admin.agent
      .patch(routes.suppliers.byId(supplierId))
      .send({ enabled: false });
    expect(disabled.status).toBe(200);
    expect(disabled.body.enabled).toBe(false);
    expect(
      disabled.body.configurations.every(
        (configuration: { enabled: boolean; liveMode: boolean }) =>
          !configuration.enabled && !configuration.liveMode,
      ),
    ).toBe(true);

    const audit = await admin.agent
      .get(routes.auditLog)
      .query({ entityType: "supplier", entityId: supplierId })
      .expect(200);
    const actions = audit.body.data.map((entry: { action: string }) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "supplier.created",
        "supplier.updated",
        "supplier.config_updated",
        "supplier.health_checked",
      ]),
    );

    const credentialAudit = await admin.agent
      .get(routes.auditLog)
      .query({ entityType: "supplier_credential" })
      .expect(200);
    const credentialActions = credentialAudit.body.data.map(
      (entry: { action: string }) => entry.action,
    );
    expect(credentialActions).toEqual(
      expect.arrayContaining(["supplier.credential_rotated", "supplier.credential_retired"]),
    );
    expect(JSON.stringify(credentialAudit.body)).not.toContain("secret-value");
  });

  it("paginates suppliers with a keyset cursor", async () => {
    await admin.agent
      .post(routes.suppliers.list)
      .send({ key: "beta-test", name: "Beta", adapterKind: "fake-kind" })
      .expect(201);
    await admin.agent
      .post(routes.suppliers.list)
      .send({ key: "gamma-test", name: "Gamma", adapterKind: "fake-kind" })
      .expect(201);

    const first = await admin.agent.get(routes.suppliers.list).query({ limit: "2" }).expect(200);
    expect(first.body.data).toHaveLength(2);
    expect(first.body.pageInfo.hasMore).toBe(true);
    expect(first.body.pageInfo.nextCursor).toEqual(expect.any(String));

    const second = await admin.agent
      .get(routes.suppliers.list)
      .query({ limit: "2", cursor: first.body.pageInfo.nextCursor })
      .expect(200);
    expect(second.body.data).toHaveLength(1);
    expect(second.body.pageInfo.hasMore).toBe(false);

    const ids = new Set([
      ...first.body.data.map((supplier: { id: string }) => supplier.id),
      ...second.body.data.map((supplier: { id: string }) => supplier.id),
    ]);
    expect(ids.size).toBe(3);

    const wrongScope = await admin.agent
      .get(routes.suppliers.list)
      .query({ cursor: first.body.pageInfo.nextCursor.replace(/^./, "x") })
      .expect(400);
    expect(wrongScope.body.code).toBe("VALIDATION_FAILED");
  });
});
