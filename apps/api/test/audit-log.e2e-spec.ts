import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTransaction, type Database } from "@hotel-booking/db";
import { DATABASE } from "../src/database/postgres.database";
import { AuditRepository } from "../src/database/repositories/audit.repository";
import { ReconciliationRepository } from "../src/database/repositories/reconciliation.repository";
import { createTestApp, type TestApp } from "./support/create-app";
import {
  anonymous,
  insertBooking,
  insertHotel,
  registerAdmin,
  registerUser,
} from "./support/helpers";
import { routes } from "./support/routes";

describe("operator audit log", () => {
  let t: TestApp;
  let admin: Awaited<ReturnType<typeof registerAdmin>>;
  let guest: Awaited<ReturnType<typeof registerUser>>;
  let other: Awaited<ReturnType<typeof registerUser>>;
  let owner: Awaited<ReturnType<typeof registerUser>>;
  let hotelId: string;

  const listAudit = (query: Record<string, string>) =>
    admin.agent.get(routes.auditLog).query(query);

  beforeAll(async () => {
    t = await createTestApp();
    guest = await registerUser(t);
    other = await registerUser(t);
    owner = await registerUser(t);
    admin = await registerAdmin(t);
    hotelId = (await insertHotel(t, owner.user._id, { name: "Audit Log Inn" })).id;
  });

  afterAll(async () => {
    await t.close();
  });

  it("is admin-only and never exposes a write route", async () => {
    expect((await anonymous(t).get(routes.auditLog)).status).toBe(401);
    expect((await guest.agent.get(routes.auditLog)).status).toBe(403);

    const write = await admin.agent.post(routes.auditLog).send({ action: "forged" });
    expect(write.status).toBe(405);
  });

  it("records a role change with the acting admin, both roles and the request id", async () => {
    const response = await admin.agent
      .patch(routes.users.role(other.user._id))
      .send({ role: "admin" });
    expect(response.status).toBe(200);

    const audit = await listAudit({
      action: "user.role_changed",
      entityId: other.user._id,
    }).expect(200);

    expect(audit.body.data).toHaveLength(1);
    expect(audit.body.data[0]).toMatchObject({
      actorUserId: admin.user._id,
      actorRole: "admin",
      action: "user.role_changed",
      entityType: "user",
      entityId: other.user._id,
      before: { role: "user" },
      after: { role: "admin" },
    });
    expect(audit.body.data[0].requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it("records an admin hotel state change and filters by entity type", async () => {
    const response = await admin.agent
      .patch(routes.hotels.active(hotelId))
      .send({ isActive: false });
    expect(response.status).toBe(200);

    const audit = await listAudit({
      action: "hotel.status_changed",
      entityType: "hotel",
      entityId: hotelId,
    }).expect(200);

    expect(audit.body.data).toHaveLength(1);
    expect(audit.body.data[0]).toMatchObject({
      actorUserId: admin.user._id,
      actorRole: "admin",
      before: { status: "active" },
      after: { status: "inactive" },
    });
  });

  it("records a reconciliation close with its written resolution", async () => {
    const booking = await insertBooking(t, guest.user._id, hotelId, { status: "confirmed" });
    const finding = await t.app.get(ReconciliationRepository).record({
      dedupeKey: `audit-log:${randomUUID()}`,
      kind: "provider_missing",
      bookingId: booking.id,
      details: { local: "paid", provider: "missing" },
    });
    expect(finding).toBeDefined();

    const response = await admin.agent
      .patch(routes.reconciliation.discrepancy(finding!.id))
      .send({ status: "resolved", resolution: "Provider intent confirmed manually" });
    expect(response.status).toBe(200);

    const audit = await listAudit({
      action: "reconciliation.closed",
      entityId: finding!.id,
    }).expect(200);

    expect(audit.body.data).toHaveLength(1);
    expect(audit.body.data[0]).toMatchObject({
      actorUserId: admin.user._id,
      entityType: "reconciliation_discrepancy",
      reason: "Provider intent confirmed manually",
      after: { status: "resolved" },
    });
  });

  it("records every booking state change made by an admin cancellation", async () => {
    const booking = await insertBooking(t, guest.user._id, hotelId, {
      status: "confirmed",
      paymentStatus: "pending",
    });

    const response = await admin.agent
      .post(routes.bookings.adminCancel(booking.id))
      .set("Idempotency-Key", randomUUID())
      .send({ reason: "Guest asked to cancel" });
    expect(response.status).toBe(200);

    const audit = await listAudit({
      action: "booking.status_changed",
      entityId: booking.id,
    }).expect(200);

    const changes = (
      audit.body.data as Array<{ before: { status: string }; after: { status: string } }>
    )
      .map((row) => `${row.before.status}->${row.after.status}`)
      .sort();
    expect(changes).toEqual(["cancelling->cancelled", "confirmed->cancelling"]);
    expect(audit.body.data[0]).toMatchObject({
      actorUserId: admin.user._id,
      actorRole: "admin",
    });
  });

  it("records an admin mark-reviewed note without changing status", async () => {
    const booking = await insertBooking(t, guest.user._id, hotelId, { status: "needs_review" });

    const response = await admin.agent
      .post(routes.bookings.adminReview(booking.id))
      .send({ reason: "Supplier confirmed the hold" });
    expect(response.status).toBe(200);

    const audit = await listAudit({
      action: "booking.note_added",
      entityId: booking.id,
    }).expect(200);

    expect(audit.body.data).toHaveLength(1);
    expect(audit.body.data[0]).toMatchObject({
      actorUserId: admin.user._id,
      actorRole: "admin",
      entityType: "booking",
      reason: "Supplier confirmed the hold",
      before: { status: "needs_review" },
      after: { status: "needs_review" },
    });
  });

  it("records the transition a manual retry makes", async () => {
    const booking = await insertBooking(t, guest.user._id, hotelId, {
      status: "needs_review",
      paymentStatus: "pending",
    });

    const response = await admin.agent
      .post(routes.bookings.adminRetry(booking.id))
      .send({ reason: "Stripe shows the charge" });
    expect(response.status).toBe(200);

    const audit = await listAudit({
      action: "booking.status_changed",
      entityId: booking.id,
    }).expect(200);

    expect(
      (audit.body.data as Array<{ before: { status: string }; after: { status: string } }>).map(
        (row) => `${row.before.status}->${row.after.status}`,
      ),
    ).toContain("needs_review->confirming");
  });

  it("records an admin rollup capture as an admin action", async () => {
    const response = await admin.agent.post(routes.insights.rollups);
    expect(response.status).toBe(201);

    const audit = await listAudit({
      action: "analytics.rollup_created",
      entityId: response.body._id,
    }).expect(200);

    expect(audit.body.data).toHaveLength(1);
    expect(audit.body.data[0]).toMatchObject({
      actorUserId: admin.user._id,
      actorRole: "admin",
      entityType: "analytics_snapshot",
    });
  });

  it("leaves no audit row when the business transaction rolls back", async () => {
    const db = t.app.get<Database>(DATABASE);
    const audit = t.app.get(AuditRepository);
    const entityId = `rollback:${randomUUID()}`;

    await expect(
      withTransaction(db, async (tx) => {
        await audit.record(tx, {
          actor: { userId: null, systemName: "audit-test" },
          action: "test.rolled_back",
          entityType: "test",
          entityId,
        });
        throw new Error("business failure");
      }),
    ).rejects.toThrow("business failure");

    const auditRows = await listAudit({ entityId }).expect(200);
    expect(auditRows.body.data).toEqual([]);
  });

  it("pages newest first and honours the from/to bounds", async () => {
    const first = await listAudit({ entityType: "user", limit: "1" }).expect(200);
    expect(first.body.data).toHaveLength(1);
    expect(first.body.pageInfo.hasMore).toBe(true);

    const next = await listAudit({
      entityType: "user",
      limit: "1",
      cursor: first.body.pageInfo.nextCursor,
    }).expect(200);
    expect(next.body.data).toHaveLength(1);
    expect(next.body.data[0].id).not.toBe(first.body.data[0].id);

    const future = new Date(Date.now() + 60_000).toISOString();
    const empty = await listAudit({ from: future }).expect(200);
    expect(empty.body.data).toEqual([]);
  });

  it("rejects a malformed date filter and an unknown action filter yields an empty page", async () => {
    expect((await listAudit({ from: "not-a-date" })).status).toBe(400);

    const unknown = await listAudit({ action: "nothing.happened" }).expect(200);
    expect(unknown.body.data).toEqual([]);
  });

  it("keeps the audit table append-only at the database level", async () => {
    const db = t.app.get<Database>(DATABASE);

    const expectAppendOnly = async (statement: Parameters<typeof db.execute>[0]) => {
      let thrown: unknown;
      try {
        await db.execute(statement);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeDefined();
      const cause = (thrown as { cause?: { message?: string } }).cause;
      expect(cause?.message ?? (thrown as Error).message).toMatch(/append-only/i);
    };

    await expectAppendOnly(sql`update audit_log set action = 'tampered'`);
    await expectAppendOnly(sql`delete from audit_log`);
  });
});
