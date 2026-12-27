import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { featureFlags, supplierEffects, type Database } from "@hotel-booking/db";
import { buildCancellationPolicy } from "@hotel-booking/pricing";
import {
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  type SupplierAdapter,
  type SupplierBookRequest,
  type SupplierBooking,
  type SupplierCallContext,
  type SupplierCancelRequest,
  type SupplierCancelResult,
} from "@hotel-booking/supplier-kit";
import { DATABASE } from "../src/database/postgres.database";
import { SupplierEffectReconciliationService } from "../src/modules/suppliers/supplier-effect-reconciliation.service";
import { SupplierEffectsService } from "../src/modules/suppliers/supplier-effects.service";
import { SupplierAdapterRegistry } from "../src/modules/suppliers/supplier-adapter.registry";
import { createTestApp, type TestApp } from "./support/create-app";
import { anonymous, registerAdmin, registerUser } from "./support/helpers";
import { routes } from "./support/routes";

const MINUTE = 60_000;

const offer = (supplierId: string) => ({
  supplierId,
  hotelId: "hotel-1",
  rateKey: { token: "opaque-rate-token", expiresAt: new Date("2026-12-27T12:00:00.000Z") },
  checkIn: "2027-01-10",
  checkOut: "2027-01-12",
  occupancy: { adultCount: 2, childCount: 0 },
  boardBasis: "breakfast" as const,
  price: { currency: "GBP" as const, netAmountMinor: 20000, taxesMinor: 2000, feesMinor: 500 },
  cancellationPolicy: buildCancellationPolicy({
    source: "supplier",
    freeCancelHoursBeforeArrival: 48,
    penalty: { type: "nights", nights: 1 },
  }),
  expiresAt: new Date("2026-12-27T12:00:00.000Z"),
});

const bookRequest = (clientReference: string): SupplierBookRequest => ({
  offer: offer("effect-adapter"),
  guest: {
    firstName: "Gus",
    lastName: "Guest",
    email: `${clientReference}@example.test`,
  },
  clientReference,
});

const confirmedBooking = (clientReference: string): SupplierBooking => ({
  supplierReference: `sup-${clientReference}`,
  clientReference,
  status: "confirmed",
  confirmationMode: "instant",
});

describe("supplier effect ledger, reconciliation and kill switches (#72)", () => {
  let t: TestApp;
  let db: Database;
  let admin: Awaited<ReturnType<typeof registerAdmin>>;
  let guest: Awaited<ReturnType<typeof registerUser>>;
  let supplierId: string;
  let effects: SupplierEffectsService;
  let reconciliation: SupplierEffectReconciliationService;

  const clock = {
    current: new Date(),
    now(): Date {
      return new Date(clock.current);
    },
  };
  const advance = (minutes: number) => {
    clock.current = new Date(clock.current.getTime() + minutes * MINUTE);
  };

  const bookMock = vi.fn<(request: SupplierBookRequest) => Promise<SupplierBooking>>();
  const cancelMock = vi.fn<(request: SupplierCancelRequest) => Promise<SupplierCancelResult>>();
  const getBookingMock = vi.fn<
    (
      request: {
        clientReference?: string;
        supplierReference?: string;
      },
      context?: SupplierCallContext,
    ) => Promise<SupplierBooking | null>
  >();

  const adapter: SupplierAdapter = {
    supplierId: "effect-adapter",
    capabilities: {
      operations: ["searchAvailability", "checkRate", "book", "cancel", "getBooking"],
      markets: ["GB", "FR"],
      currencies: ["GBP", "EUR"],
      confirmationModes: ["instant", "on_request"],
    },
    searchAvailability: async () => [],
    checkRate: async () => ({ available: false, reason: "not used in effect tests" }),
    book: (request) => bookMock(request),
    cancel: (request) => cancelMock(request),
    getBooking: (request, context) => getBookingMock(request, context),
    fetchContent: async () => [],
    healthCheck: async () => ({ status: "ok", checkedAt: clock.now() }),
  };

  beforeAll(async () => {
    clock.current = new Date();
    t = await createTestApp({ clock });
    db = t.app.get<Database>(DATABASE);
    effects = t.app.get(SupplierEffectsService);
    reconciliation = t.app.get(SupplierEffectReconciliationService);
    admin = await registerAdmin(t);
    guest = await registerUser(t);
    t.app.get(SupplierAdapterRegistry).register("effect-kind", () => adapter);

    const created = await admin.agent.post(routes.suppliers.list).send({
      key: "effect-supplier",
      name: "Effect Supplier",
      adapterKind: "effect-kind",
      enabled: true,
    });
    expect(created.status).toBe(201);
    supplierId = created.body.id;
    const configured = await admin.agent
      .patch(routes.suppliers.config(supplierId, "sandbox"))
      .send({ enabled: true, markets: ["UK"], currencies: ["GBP"], settings: {} });
    expect(configured.status).toBe(200);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    clock.current = new Date();
    await db.delete(supplierEffects);
    await db.delete(featureFlags);
    bookMock.mockReset();
    cancelMock.mockReset();
    getBookingMock.mockReset();
    bookMock.mockImplementation(async (request) => confirmedBooking(request.clientReference));
    cancelMock.mockImplementation(async (request) => ({
      supplierReference: request.supplierReference,
      status: "cancelled",
    }));
    getBookingMock.mockResolvedValue(null);
  });

  it("records a succeeded book effect and replays it without a second supplier call", async () => {
    const request = bookRequest("client-book-1");
    const first = await effects.executeBook({
      idempotencyKey: "idem-book-1",
      supplierId,
      environment: "sandbox",
      request,
    });

    expect(first.kind).toBe("succeeded");
    if (first.kind !== "succeeded") throw new Error("expected success");
    expect(first.replayed).toBe(false);
    expect(first.externalRef).toBe("sup-client-book-1");
    expect(first.response).toMatchObject({ status: "confirmed" });
    expect(bookMock).toHaveBeenCalledTimes(1);

    const replay = await effects.executeBook({
      idempotencyKey: "idem-book-1",
      supplierId,
      environment: "sandbox",
      request,
    });
    expect(replay.kind).toBe("succeeded");
    if (replay.kind !== "succeeded") throw new Error("expected replay success");
    expect(replay.replayed).toBe(true);
    expect(replay.response).toEqual(first.response);
    expect(replay.externalRef).toBe(first.externalRef);
    expect(bookMock).toHaveBeenCalledTimes(1);

    const conflict = await effects.executeBook({
      idempotencyKey: "idem-book-1",
      supplierId,
      environment: "sandbox",
      request: {
        ...request,
        guest: { ...request.guest, email: "different@example.test" },
      },
    });
    expect(conflict.kind).toBe("conflict");
    expect(bookMock).toHaveBeenCalledTimes(1);

    const rows = await db
      .select()
      .from(supplierEffects)
      .where(eq(supplierEffects.idempotencyKey, "idem-book-1"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      effectType: "book",
      outcome: "succeeded",
      environment: "sandbox",
      clientReference: "client-book-1",
      externalRef: "sup-client-book-1",
      attempts: 1,
    });
  });

  it("fails a definitive supplier rejection and replays failure without calling the supplier again", async () => {
    bookMock.mockRejectedValueOnce(
      new SupplierDefinitiveError("Rate is no longer available", {
        operation: "book",
        supplierId: "effect-adapter",
        code: "rate_unavailable",
      }),
    );

    const first = await effects.executeBook({
      idempotencyKey: "idem-reject-1",
      supplierId,
      environment: "sandbox",
      request: bookRequest("client-reject-1"),
    });
    expect(first.kind).toBe("failed");
    if (first.kind !== "failed") throw new Error("expected recorded failure");
    expect(first.replayed).toBe(false);
    expect(bookMock).toHaveBeenCalledTimes(1);

    const replay = await effects.executeBook({
      idempotencyKey: "idem-reject-1",
      supplierId,
      environment: "sandbox",
      request: bookRequest("client-reject-1"),
    });
    expect(replay.kind).toBe("failed");
    if (replay.kind !== "failed") throw new Error("expected replayed failure");
    expect(replay.replayed).toBe(true);
    expect(bookMock).toHaveBeenCalledTimes(1);
  });

  it("leaves an ambiguous book unknown and reconciles it to confirmed via getBooking without rebooking", async () => {
    bookMock.mockRejectedValueOnce(
      new SupplierAmbiguousError("Timeout after send", {
        operation: "book",
        supplierId: "effect-adapter",
      }),
    );

    const request = bookRequest("client-ambiguous-1");
    const first = await effects.executeBook({
      idempotencyKey: "idem-ambiguous-1",
      supplierId,
      environment: "sandbox",
      request,
    });
    expect(first.kind).toBe("unknown");
    if (first.kind !== "unknown") throw new Error("expected unknown outcome");
    expect(first.replayed).toBe(false);
    expect(bookMock).toHaveBeenCalledTimes(1);

    const replay = await effects.executeBook({
      idempotencyKey: "idem-ambiguous-1",
      supplierId,
      environment: "sandbox",
      request,
    });
    expect(replay.kind).toBe("unknown");
    if (replay.kind !== "unknown") throw new Error("expected replayed unknown outcome");
    expect(replay.replayed).toBe(true);
    expect(bookMock).toHaveBeenCalledTimes(1);

    getBookingMock.mockResolvedValueOnce(confirmedBooking("client-ambiguous-1"));
    const summary = await reconciliation.reconcileUnresolved();
    expect(summary).toMatchObject({ checked: 1, resolved: 1, failed: 0, unresolved: 0 });
    expect(getBookingMock).toHaveBeenCalledWith(
      { clientReference: "client-ambiguous-1" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const resolved = await effects.executeBook({
      idempotencyKey: "idem-ambiguous-1",
      supplierId,
      environment: "sandbox",
      request,
    });
    expect(resolved.kind).toBe("succeeded");
    if (resolved.kind !== "succeeded") throw new Error("expected reconciled success");
    expect(resolved.replayed).toBe(true);
    expect(resolved.externalRef).toBe("sup-client-ambiguous-1");
    expect(bookMock).toHaveBeenCalledTimes(1);
    expect(getBookingMock).toHaveBeenCalledTimes(1);
  });

  it("reconciles crash-left stale pending effects and skips fresh pending rows", async () => {
    const staleUpdatedAt = new Date(clock.now().getTime() - 30 * MINUTE);
    const stale = await db
      .insert(supplierEffects)
      .values({
        idempotencyKey: "idem-pending-stale",
        effectType: "book",
        supplierId,
        environment: "sandbox",
        clientReference: "client-pending-stale",
        requestHash: "a".repeat(64),
        outcome: "pending",
        updatedAt: staleUpdatedAt,
      })
      .returning();
    const fresh = await db
      .insert(supplierEffects)
      .values({
        idempotencyKey: "idem-pending-fresh",
        effectType: "book",
        supplierId,
        environment: "sandbox",
        clientReference: "client-pending-fresh",
        requestHash: "b".repeat(64),
        outcome: "pending",
        attempts: 1,
      })
      .returning();

    getBookingMock.mockResolvedValueOnce(null);
    const first = await reconciliation.reconcileUnresolved();
    expect(first).toMatchObject({ checked: 1, resolved: 0, failed: 1, unresolved: 0 });

    const [staleRow] = await db
      .select()
      .from(supplierEffects)
      .where(eq(supplierEffects.id, stale[0]!.id));
    expect(staleRow).toMatchObject({ outcome: "failed", response: null, externalRef: null });
    expect(staleRow!.resolvedAt).not.toBeNull();

    const [freshRow] = await db
      .select()
      .from(supplierEffects)
      .where(eq(supplierEffects.id, fresh[0]!.id));
    expect(freshRow).toMatchObject({ outcome: "pending", resolvedAt: null });

    advance(11);
    getBookingMock.mockResolvedValueOnce(confirmedBooking("client-pending-fresh"));
    const second = await reconciliation.reconcileUnresolved();
    expect(second).toMatchObject({ checked: 1, resolved: 1, failed: 0, unresolved: 0 });

    const [resolvedFresh] = await db
      .select()
      .from(supplierEffects)
      .where(eq(supplierEffects.id, fresh[0]!.id));
    expect(resolvedFresh).toMatchObject({
      outcome: "succeeded",
      externalRef: "sup-client-pending-fresh",
    });
    expect(resolvedFresh!.resolvedAt).not.toBeNull();
  });

  it("leaves an effect unresolved when reconciliation cannot reach the supplier", async () => {
    bookMock.mockRejectedValueOnce(
      new SupplierAmbiguousError("Connection reset after send", { operation: "book" }),
    );
    await effects.executeBook({
      idempotencyKey: "idem-reconcile-error",
      supplierId,
      environment: "sandbox",
      request: bookRequest("client-reconcile-error"),
    });

    getBookingMock.mockRejectedValueOnce(new Error("supplier read timed out"));
    const summary = await reconciliation.reconcileUnresolved();
    expect(summary).toMatchObject({ checked: 1, resolved: 0, failed: 0, unresolved: 1 });

    const [row] = await db
      .select()
      .from(supplierEffects)
      .where(eq(supplierEffects.idempotencyKey, "idem-reconcile-error"));
    expect(row).toMatchObject({ outcome: "unknown", resolvedAt: null });
  });

  it("maps cancel pending and cancelled to succeeded and unknown to reconciliation", async () => {
    cancelMock.mockResolvedValueOnce({
      supplierReference: "sup-cancel-pending",
      status: "pending",
    });
    const pendingCancel = await effects.executeCancel({
      idempotencyKey: "idem-cancel-pending",
      supplierId,
      environment: "sandbox",
      clientReference: "client-cancel-pending",
      request: {
        supplierReference: "sup-cancel-pending",
        clientReference: "client-cancel-pending",
      },
    });
    expect(pendingCancel.kind).toBe("succeeded");
    expect(cancelMock).toHaveBeenCalledTimes(1);

    const pendingReplay = await effects.executeCancel({
      idempotencyKey: "idem-cancel-pending",
      supplierId,
      environment: "sandbox",
      clientReference: "client-cancel-pending",
      request: {
        supplierReference: "sup-cancel-pending",
        clientReference: "client-cancel-pending",
      },
    });
    expect(pendingReplay.kind).toBe("succeeded");
    if (pendingReplay.kind !== "succeeded") throw new Error("expected replayed cancel success");
    expect(pendingReplay.replayed).toBe(true);
    expect(cancelMock).toHaveBeenCalledTimes(1);

    cancelMock.mockResolvedValueOnce({
      supplierReference: "sup-cancel-unknown",
      status: "unknown",
    });
    const unknownCancel = await effects.executeCancel({
      idempotencyKey: "idem-cancel-unknown",
      supplierId,
      environment: "sandbox",
      clientReference: "client-cancel-unknown",
      request: {
        supplierReference: "sup-cancel-unknown",
        clientReference: "client-cancel-unknown",
      },
    });
    expect(unknownCancel.kind).toBe("unknown");

    getBookingMock.mockResolvedValueOnce({
      supplierReference: "sup-cancel-unknown",
      clientReference: "client-cancel-unknown",
      status: "cancelled",
    });
    const summary = await reconciliation.reconcileUnresolved();
    expect(summary).toMatchObject({ checked: 1, resolved: 1, failed: 0, unresolved: 0 });

    const [row] = await db
      .select()
      .from(supplierEffects)
      .where(eq(supplierEffects.idempotencyKey, "idem-cancel-unknown"));
    expect(row).toMatchObject({ effectType: "cancel", outcome: "succeeded" });
  });

  it("fails a cancel effect when reconciliation finds the booking still confirmed", async () => {
    cancelMock.mockRejectedValueOnce(
      new SupplierAmbiguousError("Cancel timed out", { operation: "cancel" }),
    );
    const unknown = await effects.executeCancel({
      idempotencyKey: "idem-cancel-timeout",
      supplierId,
      environment: "sandbox",
      clientReference: "client-cancel-timeout",
      request: {
        supplierReference: "sup-cancel-timeout",
        clientReference: "client-cancel-timeout",
      },
    });
    expect(unknown.kind).toBe("unknown");

    getBookingMock.mockResolvedValueOnce(confirmedBooking("client-cancel-timeout"));
    const summary = await reconciliation.reconcileUnresolved();
    expect(summary).toMatchObject({ checked: 1, resolved: 0, failed: 1, unresolved: 0 });

    const [row] = await db
      .select()
      .from(supplierEffects)
      .where(eq(supplierEffects.idempotencyKey, "idem-cancel-timeout"));
    expect(row).toMatchObject({ effectType: "cancel", outcome: "failed" });
  });

  it("blocks new mutations with the global and per-supplier kill switches while replays still work", async () => {
    expect((await anonymous(t).get(routes.supplierKillSwitches.overview)).status).toBe(401);
    expect((await guest.agent.get(routes.supplierKillSwitches.overview)).status).toBe(403);
    expect(
      (await guest.agent.patch(routes.supplierKillSwitches.global).send({ engaged: true })).status,
    ).toBe(403);

    const first = await effects.executeBook({
      idempotencyKey: "idem-kill-1",
      supplierId,
      environment: "sandbox",
      request: bookRequest("client-kill-1"),
    });
    expect(first.kind).toBe("succeeded");
    expect(bookMock).toHaveBeenCalledTimes(1);

    const engaged = await admin.agent
      .patch(routes.supplierKillSwitches.global)
      .send({ engaged: true, reason: "  provider outage  " });
    expect(engaged.status).toBe(200);
    expect(engaged.body).toMatchObject({
      key: "supplier.mutation_kill_switch",
      supplierId: null,
      engaged: true,
      reason: "provider outage",
    });
    expect(engaged.body.updatedAt).toEqual(expect.any(String));

    const overview = await admin.agent.get(routes.supplierKillSwitches.overview).expect(200);
    expect(overview.body.global).toMatchObject({ engaged: true, reason: "provider outage" });
    expect(overview.body.suppliers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          supplierId,
          supplierKey: "effect-supplier",
          supplierName: "Effect Supplier",
          effectiveEngaged: true,
          override: null,
        }),
      ]),
    );

    const blocked = await effects
      .executeBook({
        idempotencyKey: "idem-kill-2",
        supplierId,
        environment: "sandbox",
        request: bookRequest("client-kill-2"),
      })
      .catch((error: unknown) => error);
    expect(blocked).toBeInstanceOf(Error);
    expect((blocked as { status?: number }).status).toBe(412);
    expect((blocked as Error).message).toContain("supplier.mutation_kill_switch");
    expect(bookMock).toHaveBeenCalledTimes(1);
    const blockedRows = await db
      .select()
      .from(supplierEffects)
      .where(eq(supplierEffects.idempotencyKey, "idem-kill-2"));
    expect(blockedRows).toHaveLength(0);

    const replay = await effects.executeBook({
      idempotencyKey: "idem-kill-1",
      supplierId,
      environment: "sandbox",
      request: bookRequest("client-kill-1"),
    });
    expect(replay.kind).toBe("succeeded");
    if (replay.kind !== "succeeded") throw new Error("expected replayed success");
    expect(replay.replayed).toBe(true);
    expect(bookMock).toHaveBeenCalledTimes(1);

    const released = await admin.agent
      .patch(routes.supplierKillSwitches.global)
      .send({ engaged: false });
    expect(released.status).toBe(200);
    expect(released.body).toMatchObject({ engaged: false, reason: null });

    const perSupplier = await admin.agent
      .patch(routes.supplierKillSwitches.supplier(supplierId))
      .send({ engaged: true, reason: "supplier incident" });
    expect(perSupplier.status).toBe(200);
    expect(perSupplier.body).toMatchObject({
      supplierId,
      engaged: true,
      reason: "supplier incident",
    });

    const blockedBySupplier = await effects
      .executeBook({
        idempotencyKey: "idem-kill-3",
        supplierId,
        environment: "sandbox",
        request: bookRequest("client-kill-3"),
      })
      .catch((error: unknown) => error);
    expect((blockedBySupplier as { status?: number }).status).toBe(412);
    expect((blockedBySupplier as Error).message).toContain("supplier.mutation_kill_switch");
    expect(bookMock).toHaveBeenCalledTimes(1);

    await admin.agent
      .patch(routes.supplierKillSwitches.supplier(supplierId))
      .send({ engaged: false })
      .expect(200);

    const allowed = await effects.executeBook({
      idempotencyKey: "idem-kill-4",
      supplierId,
      environment: "sandbox",
      request: bookRequest("client-kill-4"),
    });
    expect(allowed.kind).toBe("succeeded");
    expect(bookMock).toHaveBeenCalledTimes(2);

    const audit = await admin.agent
      .get(routes.auditLog)
      .query({ entityType: "feature_flag" })
      .expect(200);
    const actions = audit.body.data.map((entry: { action: string }) => entry.action);
    expect(actions).toContain("feature_flag.updated");
    expect(JSON.stringify(audit.body)).toContain("provider outage");
  });

  it("validates kill switch requests and returns 404 for an unknown supplier", async () => {
    expect(
      (
        await admin.agent
          .patch(routes.supplierKillSwitches.global)
          .send({ engaged: true, reason: "no" })
      ).status,
    ).toBe(400);
    expect((await admin.agent.patch(routes.supplierKillSwitches.global).send({})).status).toBe(400);
    expect(
      (
        await admin.agent
          .patch(routes.supplierKillSwitches.supplier("11111111-1111-4111-8111-111111111111"))
          .send({ engaged: true })
      ).status,
    ).toBe(404);
    expect(
      (
        await admin.agent
          .patch(routes.supplierKillSwitches.supplier("not-a-uuid"))
          .send({ engaged: true })
      ).status,
    ).toBe(400);
  });
});
