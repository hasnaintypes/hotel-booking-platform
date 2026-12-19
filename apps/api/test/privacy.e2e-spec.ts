import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  auditLog,
  authTokens,
  bookings,
  credentials as credentialsTable,
  emailSuppressions,
  hotels,
  ledgerEntries,
  notificationDeliveries,
  notificationPreferences,
  oauthAccounts,
  outboxEvents,
  payments,
  privacyRequests,
  reviews,
  sessions,
  users,
  type Database,
} from "@hotel-booking/db";
import {
  accountDeletionResponseSchema,
  dataExportResponseSchema,
  parseJobPayload,
  privacyDeletionSummarySchema,
  type PrivacyJobPayload,
} from "@hotel-booking/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DATABASE } from "../src/database/postgres.database";
import { PrivacyRepository } from "../src/database/repositories/privacy.repository";
import { PrivacyService } from "../src/modules/privacy/privacy.service";
import { createTestApp, type TestApp } from "./support/create-app";
import { anonymous, insertBooking, insertHotel, registerUser, withEnv } from "./support/helpers";
import { routes } from "./support/routes";

const COMPLETION_WINDOW_HOURS = 6;

describe("privacy export and deletion", () => {
  let t: TestApp;
  let restoreEnv: (() => void) | undefined;

  const db = () => t.app.get<Database>(DATABASE);
  const privacy = () => t.app.get(PrivacyService);
  const repository = () => t.app.get(PrivacyRepository);

  beforeAll(async () => {
    restoreEnv = withEnv({ PRIVACY_REQUEST_COMPLETION_HOURS: String(COMPLETION_WINDOW_HOURS) });
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
    restoreEnv?.();
  });

  beforeEach(async () => {
    await db().delete(outboxEvents);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const privacyJobs = async (topic: "privacy.export" | "privacy.deletion") => {
    const rows = await db().select().from(outboxEvents).where(eq(outboxEvents.topic, topic));
    return rows.map((row) => ({
      row,
      payload: parseJobPayload(row.topic, row.payload) as PrivacyJobPayload,
    }));
  };

  const auditRows = (action: string, entityId: string) =>
    db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));

  it("requires authentication on both privacy routes", async () => {
    expect((await anonymous(t).get(routes.privacy.dataExport)).status).toBe(401);
    expect((await anonymous(t).delete(routes.privacy.deleteAccount)).status).toBe(401);
  });

  it("queues an export once, completes it into machine-readable data without hashes, and returns it", async () => {
    const { agent, credentials, user } = await registerUser(t);
    await db().delete(outboxEvents);

    const hotel = await insertHotel(t, user._id, { name: "Export Inn" });
    const booking = await insertBooking(t, user._id, hotel.id, {
      email: credentials.email,
      firstName: credentials.firstName,
      lastName: credentials.lastName,
    });

    const requested = await agent.get(routes.privacy.dataExport);
    expect(requested.status).toBe(202);
    const pending = dataExportResponseSchema.parse(requested.body);
    expect(pending).toMatchObject({
      kind: "export",
      status: "pending",
      completedAt: null,
      data: null,
      completionWindowHours: COMPLETION_WINDOW_HOURS,
    });

    const jobs = await privacyJobs("privacy.export");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.payload.privacyRequestId).toBe(pending.id);
    expect(Object.keys(jobs[0]!.payload).sort()).toEqual(["privacyRequestId", "requestId"]);

    const requestedAudit = await auditRows("privacy.export_requested", pending.id);
    expect(requestedAudit).toHaveLength(1);
    expect(requestedAudit[0]).toMatchObject({
      actorUserId: user._id,
      entityType: "privacy_request",
      after: { kind: "export", status: "pending" },
    });

    // A second click while pending returns the same request and queues no duplicate job.
    const repeat = await agent.get(routes.privacy.dataExport);
    expect(repeat.status).toBe(202);
    expect(repeat.body.id).toBe(pending.id);
    expect(await privacyJobs("privacy.export")).toHaveLength(1);

    await privacy().runExport(pending.id);

    const completed = await agent.get(routes.privacy.dataExport);
    expect(completed.status).toBe(200);
    const body = dataExportResponseSchema.parse(completed.body);
    expect(body.status).toBe("completed");
    expect(body.completedAt).toBeTypeOf("string");
    expect(body.data).not.toBeNull();

    const data = body.data as Record<string, unknown>;
    const profile = data.profile as Record<string, unknown>;
    expect(profile.email).toBe(credentials.email);
    expect(profile.firstName).toBe(credentials.firstName);

    const exportCredentials = data.credentials as Record<string, unknown>;
    expect(exportCredentials.hasPassword).toBe(true);
    expect("passwordHash" in exportCredentials).toBe(false);

    const sessionRows = data.sessions as Array<Record<string, unknown>>;
    expect(sessionRows).toHaveLength(1);
    expect("tokenHash" in sessionRows[0]!).toBe(false);
    expect(JSON.stringify(data)).not.toContain("tokenHash");
    expect(JSON.stringify(data)).not.toContain("passwordHash");
    expect(JSON.stringify(data)).not.toMatch(/\$2[aby]\$/);

    const bookingRows = data.bookings as Array<Record<string, unknown>>;
    expect(bookingRows.map((row) => row.id)).toContain(booking.id);
    expect(bookingRows[0]).toMatchObject({ guestEmail: credentials.email });
    const paymentRows = data.payments as Array<Record<string, unknown>>;
    expect(paymentRows).toHaveLength(1);
    expect(paymentRows[0]).toMatchObject({ bookingId: booking.id });
    const hotelRows = data.hotels as Array<Record<string, unknown>>;
    expect(hotelRows.map((row) => row.id)).toContain(hotel.id);
    const requestRows = data.privacyRequests as Array<Record<string, unknown>>;
    expect(requestRows.map((row) => row.id)).toContain(pending.id);

    const completedAudit = await auditRows("privacy.export_completed", pending.id);
    expect(completedAudit).toHaveLength(1);
    expect(completedAudit[0]).toMatchObject({
      actorUserId: null,
      actorRole: "system",
      entityType: "privacy_request",
      after: { kind: "export", status: "completed" },
    });

    // Running the job again is a no-op and does not duplicate the completion audit.
    await privacy().runExport(pending.id);
    expect(await auditRows("privacy.export_completed", pending.id)).toHaveLength(1);

    // Re-reading the completed export returns the stored result without enqueuing new work.
    const again = await agent.get(routes.privacy.dataExport);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(pending.id);
    expect(await privacyJobs("privacy.export")).toHaveLength(1);
  });

  it("records a failed export attempt and allows a fresh request", async () => {
    const { agent } = await registerUser(t);
    await db().delete(outboxEvents);

    const requested = await agent.get(routes.privacy.dataExport);
    expect(requested.status).toBe(202);
    const firstId = String(requested.body.id);

    vi.spyOn(repository(), "collectExportData").mockRejectedValueOnce(
      new Error("export storage down"),
    );
    await expect(privacy().runExport(firstId)).rejects.toThrow("export storage down");

    const failed = await repository().findById(firstId);
    expect(failed).toMatchObject({
      status: "failed",
      error: "export storage down",
      result: null,
      completedAt: null,
    });

    const retried = await agent.get(routes.privacy.dataExport);
    expect(retried.status).toBe(202);
    expect(retried.body.id).not.toBe(firstId);
    expect(retried.body.status).toBe("pending");
    expect(await privacyJobs("privacy.export")).toHaveLength(2);
  });

  it("anonymises the account on deletion, retains financial records under legal hold, and revokes access", async () => {
    const { agent, credentials, user } = await registerUser(t);
    await db().delete(outboxEvents);

    const hotel = await insertHotel(t, user._id, { name: "Retained Inn" });
    await db()
      .update(hotels)
      .set({
        contactEmail: credentials.email,
        contactPhone: "+44 20 7946 0000",
        addressLine1: "1 Private Street",
        addressLine2: "Flat 2",
      })
      .where(eq(hotels.id, hotel.id));

    const booking = await insertBooking(t, user._id, hotel.id, {
      email: credentials.email.toUpperCase(),
      firstName: "Alice",
      lastName: "Private",
      phone: "+44 7700 900000",
      specialRequests: "Late check-in",
      totalCost: 240,
    });
    const [payment] = await db()
      .select()
      .from(payments)
      .where(eq(payments.bookingId, booking.id))
      .limit(1);
    await db()
      .insert(ledgerEntries)
      .values({
        bookingId: booking.id,
        paymentId: payment!.id,
        entryType: "charge",
        sourceKey: `payment:${payment!.id}:charge`,
        amountMinor: 24_000,
        currencyCode: "GBP",
      });

    await db()
      .insert(oauthAccounts)
      .values({
        userId: user._id,
        provider: "google",
        providerAccountId: `google-${randomUUID()}`,
        email: credentials.email,
      });
    await db().insert(reviews).values({
      bookingId: booking.id,
      userId: user._id,
      hotelId: hotel.id,
      rating: 5,
      comment: "A lovely stay",
      cleanliness: 5,
      service: 5,
      location: 5,
      value: 5,
      amenities: 5,
    });
    await db().insert(emailSuppressions).values({
      email: credentials.email.toLowerCase(),
      reason: "email.bounced",
    });
    await db()
      .insert(notificationDeliveries)
      .values({
        messageKey: `booking:confirmed:${booking.id}`,
        template: "booking_confirmation",
        recipient: credentials.email,
        userId: user._id,
        bookingId: booking.id,
        status: "sent",
      });
    await agent.patch(routes.notifications.preferences).send({ marketingOptIn: true }).expect(200);

    // Produce a stored export first so deletion has a previous export result to clear.
    const exportRequest = await agent.get(routes.privacy.dataExport);
    expect(exportRequest.status).toBe(202);
    await privacy().runExport(String(exportRequest.body.id));

    const requested = await agent.delete(routes.privacy.deleteAccount);
    expect(requested.status).toBe(202);
    const pending = accountDeletionResponseSchema.parse(requested.body);
    expect(pending).toMatchObject({
      kind: "deletion",
      status: "pending",
      completedAt: null,
      summary: null,
      completionWindowHours: COMPLETION_WINDOW_HOURS,
    });
    expect(pending.id).not.toBe(exportRequest.body.id);

    const jobs = await privacyJobs("privacy.deletion");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.payload.privacyRequestId).toBe(pending.id);

    const requestedAudit = await auditRows("privacy.deletion_requested", pending.id);
    expect(requestedAudit).toHaveLength(1);
    expect(requestedAudit[0]).toMatchObject({
      actorUserId: user._id,
      entityType: "privacy_request",
      after: { kind: "deletion", status: "pending" },
    });

    // A repeat deletion request while pending returns the same row and queues nothing new.
    const repeated = await agent.delete(routes.privacy.deleteAccount);
    expect(repeated.status).toBe(202);
    expect(repeated.body.id).toBe(pending.id);
    expect(await privacyJobs("privacy.deletion")).toHaveLength(1);

    await privacy().runDeletion(pending.id);

    // A redelivered deletion job is a no-op.
    await privacy().runDeletion(pending.id);
    expect(await auditRows("privacy.deletion_completed", pending.id)).toHaveLength(1);

    const storedDeletion = await repository().findById(pending.id);
    expect(storedDeletion?.status).toBe("completed");
    expect(storedDeletion?.completedAt).toBeInstanceOf(Date);
    const summary = privacyDeletionSummarySchema.parse(storedDeletion?.result);
    expect(summary.legalHoldApplied).toBe(true);
    expect(summary.retained).toEqual({ bookings: 1, payments: 1, ledgerEntries: 1 });
    expect(summary.anonymised).toEqual({
      user: 1,
      sessions: 1,
      authTokens: 1,
      credentials: 1,
      oauthAccounts: 1,
      notificationPreferences: 1,
      memberships: 0,
      reviews: 1,
      emailSuppressions: 1,
      notificationDeliveries: 1,
      bookings: 1,
      hotels: 1,
      previousExportResultsCleared: 1,
    });

    const completedAudit = await auditRows("privacy.deletion_completed", pending.id);
    expect(completedAudit).toHaveLength(1);
    expect(completedAudit[0]).toMatchObject({
      actorUserId: null,
      actorRole: "system",
      entityType: "privacy_request",
      after: { kind: "deletion", status: "completed", legalHoldApplied: true },
    });

    // The account row survives as a non-identifying placeholder for financial foreign keys.
    const [account] = await db().select().from(users).where(eq(users.id, user._id));
    expect(account).toMatchObject({
      id: user._id,
      email: `deleted-${user._id}@deleted.invalid`,
      firstName: null,
      lastName: null,
      phone: null,
      image: null,
      emailVerifiedAt: null,
      role: "user",
      status: "suspended",
    });

    // Financial records remain, but personal fields on them are cleared.
    const [retainedBooking] = await db().select().from(bookings).where(eq(bookings.id, booking.id));
    expect(retainedBooking).toMatchObject({
      guestFirstName: null,
      guestLastName: null,
      guestEmail: null,
      guestPhone: null,
      specialRequests: null,
    });
    expect(
      await db().select().from(payments).where(eq(payments.bookingId, booking.id)),
    ).toHaveLength(1);
    expect(
      await db().select().from(ledgerEntries).where(eq(ledgerEntries.bookingId, booking.id)),
    ).toHaveLength(1);
    const [retainedHotel] = await db().select().from(hotels).where(eq(hotels.id, hotel.id));
    expect(retainedHotel).toMatchObject({
      contactEmail: null,
      contactPhone: null,
      addressLine1: null,
      addressLine2: null,
    });

    // Personal auxiliary rows are gone or anonymised.
    expect(await db().select().from(sessions).where(eq(sessions.userId, user._id))).toHaveLength(0);
    expect(
      await db().select().from(authTokens).where(eq(authTokens.userId, user._id)),
    ).toHaveLength(0);
    expect(
      await db().select().from(credentialsTable).where(eq(credentialsTable.userId, user._id)),
    ).toHaveLength(0);
    expect(
      await db().select().from(oauthAccounts).where(eq(oauthAccounts.userId, user._id)),
    ).toHaveLength(0);
    expect(
      await db()
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, user._id)),
    ).toHaveLength(0);
    expect(await db().select().from(reviews).where(eq(reviews.userId, user._id))).toHaveLength(0);
    expect(
      await db()
        .select()
        .from(emailSuppressions)
        .where(sql`lower(${emailSuppressions.email}) = lower(${credentials.email})`),
    ).toHaveLength(0);
    const [delivery] = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.messageKey, `booking:confirmed:${booking.id}`));
    expect(delivery?.recipient).toBe(`deleted-${user._id}@deleted.invalid`);

    // The earlier export payload is cleared, while its request row remains for accountability.
    const [previousExport] = await db()
      .select()
      .from(privacyRequests)
      .where(eq(privacyRequests.id, String(exportRequest.body.id)));
    expect(previousExport?.status).toBe("completed");
    expect(previousExport?.result).toBeNull();

    // The deleted session can no longer reach the account or ask for an export.
    expect((await agent.get(routes.users.me)).status).toBe(401);
    expect((await agent.get(routes.privacy.dataExport)).status).toBe(401);
    expect((await agent.delete(routes.privacy.deleteAccount)).status).toBe(401);

    // The old credentials cannot sign in.
    const login = await anonymous(t)
      .post(routes.auth.login)
      .send({ email: credentials.email, password: credentials.password });
    expect(login.status).toBe(400);
  });
});
