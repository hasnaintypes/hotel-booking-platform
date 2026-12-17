import { Inject, Injectable } from "@nestjs/common";
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import {
  authTokens,
  bookingEvents,
  bookings,
  credentials,
  emailSuppressions,
  hotels,
  ledgerEntries,
  memberships,
  notificationDeliveries,
  notificationPreferences,
  oauthAccounts,
  payments,
  privacyRequests,
  reviews,
  sessions,
  users,
  type Database,
  type PrivacyRequest,
  type Transaction,
  type User,
} from "@hotel-booking/db";
import type { PrivacyDeletionSummary, PrivacyRequestKind } from "@hotel-booking/contracts";
import { isUuid } from "../../common/utils/uuid";
import { DATABASE } from "../postgres.database";
import type { DatabaseExecutor } from "../executor";

function toJsonSafe(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        toJsonSafe(entry),
      ]),
    );
  }
  return value;
}

const countOf = (rows: Array<{ count: number }>): number => Number(rows[0]?.count ?? 0);

/**
 * Storage and job-side queries for data-subject export and account deletion. Personal data is
 * read once for the export payload; deletion retains financial records under a legal hold and
 * anonymises every other field that identifies the account in place, so foreign keys and the
 * append-only ledger/booking-event history remain valid.
 */
@Injectable()
export class PrivacyRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async findLatest(userId: string, kind: PrivacyRequestKind): Promise<PrivacyRequest | undefined> {
    if (!isUuid(userId)) return undefined;
    const [row] = await this.db
      .select()
      .from(privacyRequests)
      .where(and(eq(privacyRequests.userId, userId), eq(privacyRequests.kind, kind)))
      .orderBy(desc(privacyRequests.requestedAt), desc(privacyRequests.id))
      .limit(1);
    return row;
  }

  async findPending(userId: string, kind: PrivacyRequestKind): Promise<PrivacyRequest | undefined> {
    if (!isUuid(userId)) return undefined;
    const [row] = await this.db
      .select()
      .from(privacyRequests)
      .where(
        and(
          eq(privacyRequests.userId, userId),
          eq(privacyRequests.kind, kind),
          eq(privacyRequests.status, "pending"),
        ),
      )
      .limit(1);
    return row;
  }

  async findById(id: string, executor: DatabaseExecutor = this.db): Promise<PrivacyRequest | undefined> {
    if (!isUuid(id)) return undefined;
    const [row] = await executor
      .select()
      .from(privacyRequests)
      .where(eq(privacyRequests.id, id))
      .limit(1);
    return row;
  }

  async findByUserIdAndId(
    userId: string,
    id: string,
    executor: DatabaseExecutor = this.db,
  ): Promise<PrivacyRequest | undefined> {
    if (!isUuid(userId) || !isUuid(id)) return undefined;
    const [row] = await executor
      .select()
      .from(privacyRequests)
      .where(and(eq(privacyRequests.id, id), eq(privacyRequests.userId, userId)))
      .limit(1);
    return row;
  }

  async lockById(
    tx: Transaction,
    id: string,
  ): Promise<PrivacyRequest | undefined> {
    if (!isUuid(id)) return undefined;
    const [row] = await tx
      .select()
      .from(privacyRequests)
      .where(eq(privacyRequests.id, id))
      .for("update")
      .limit(1);
    return row;
  }

  /**
   * Creates a pending request unless one of the same kind is already pending. The partial unique
   * index makes this safe under concurrent clicks: the second insert is a no-op and returns the
   * existing pending row.
   */
  async createPending(
    executor: DatabaseExecutor,
    userId: string,
    kind: PrivacyRequestKind,
  ): Promise<{ request: PrivacyRequest; created: boolean }> {
    const [inserted] = await executor
      .insert(privacyRequests)
      .values({ userId, kind })
      .onConflictDoNothing()
      .returning();
    if (inserted) return { request: inserted, created: true };

    const [existing] = await executor
      .select()
      .from(privacyRequests)
      .where(
        and(
          eq(privacyRequests.userId, userId),
          eq(privacyRequests.kind, kind),
          eq(privacyRequests.status, "pending"),
        ),
      )
      .limit(1);
    if (!existing) {
      throw new Error("Pending privacy request could not be created or found");
    }
    return { request: existing, created: false };
  }

  async markCompleted(
    executor: DatabaseExecutor,
    id: string,
    result: Record<string, unknown>,
  ): Promise<PrivacyRequest | undefined> {
    const now = new Date();
    const [row] = await executor
      .update(privacyRequests)
      .set({
        status: "completed",
        completedAt: now,
        result,
        error: null,
        updatedAt: now,
      })
      .where(and(eq(privacyRequests.id, id), inArray(privacyRequests.status, ["pending", "failed"])))
      .returning();
    return row;
  }

  async markFailed(id: string, error: string): Promise<void> {
    await this.db
      .update(privacyRequests)
      .set({
        status: "failed",
        error: error.slice(0, 2_000),
        updatedAt: new Date(),
      })
      .where(and(eq(privacyRequests.id, id), inArray(privacyRequests.status, ["pending", "failed"])));
  }

  /** Reads the signed-in account's data without credential or token hashes. */
  async collectExportData(userId: string): Promise<Record<string, unknown>> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new Error("Account not found");

    const [
      credentialRows,
      oauthRows,
      sessionRows,
      preferenceRows,
      bookingRows,
      reviewRows,
      hotelRows,
      requestRows,
    ] = await Promise.all([
      this.db
        .select({
          passwordUpdatedAt: credentials.passwordUpdatedAt,
          createdAt: credentials.createdAt,
          updatedAt: credentials.updatedAt,
          passwordHash: credentials.passwordHash,
        })
        .from(credentials)
        .where(eq(credentials.userId, userId))
        .limit(1),
      this.db
        .select({
          id: oauthAccounts.id,
          provider: oauthAccounts.provider,
          providerAccountId: oauthAccounts.providerAccountId,
          email: oauthAccounts.email,
          createdAt: oauthAccounts.createdAt,
          updatedAt: oauthAccounts.updatedAt,
        })
        .from(oauthAccounts)
        .where(eq(oauthAccounts.userId, userId))
        .orderBy(asc(oauthAccounts.createdAt), asc(oauthAccounts.id)),
      this.db
        .select({
          id: sessions.id,
          userAgent: sessions.userAgent,
          ip: sessions.ip,
          createdAt: sessions.createdAt,
          lastSeenAt: sessions.lastSeenAt,
          idleExpiresAt: sessions.idleExpiresAt,
          expiresAt: sessions.expiresAt,
          revokedAt: sessions.revokedAt,
          revokedReason: sessions.revokedReason,
        })
        .from(sessions)
        .where(eq(sessions.userId, userId))
        .orderBy(asc(sessions.createdAt), asc(sessions.id)),
      this.db
        .select({
          marketingOptIn: notificationPreferences.marketingOptIn,
          unsubscribedAt: notificationPreferences.unsubscribedAt,
          updatedAt: notificationPreferences.updatedAt,
        })
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, userId))
        .limit(1),
      this.db
        .select()
        .from(bookings)
        .where(
          or(
            eq(bookings.ownerUserId, userId),
            eq(bookings.createdByUserId, userId),
            sql`lower(${bookings.guestEmail}) = lower(${user.email})`,
          ),
        )
        .orderBy(asc(bookings.createdAt), asc(bookings.id)),
      this.db
        .select()
        .from(reviews)
        .where(eq(reviews.userId, userId))
        .orderBy(asc(reviews.createdAt), asc(reviews.id)),
      this.db
        .select()
        .from(hotels)
        .where(or(eq(hotels.ownerUserId, userId), eq(hotels.createdByUserId, userId)))
        .orderBy(asc(hotels.createdAt), asc(hotels.id)),
      this.db
        .select({
          id: privacyRequests.id,
          kind: privacyRequests.kind,
          status: privacyRequests.status,
          requestedAt: privacyRequests.requestedAt,
          completedAt: privacyRequests.completedAt,
        })
        .from(privacyRequests)
        .where(eq(privacyRequests.userId, userId))
        .orderBy(asc(privacyRequests.requestedAt), asc(privacyRequests.id)),
    ]);

    const bookingIds = bookingRows.map((booking) => booking.id);
    const [paymentRows, eventRows] = bookingIds.length
      ? await Promise.all([
          this.db
            .select({
              id: payments.id,
              bookingId: payments.bookingId,
              provider: payments.provider,
              providerPaymentId: payments.providerPaymentId,
              idempotencyKey: payments.idempotencyKey,
              amountMinor: payments.amountMinor,
              capturedAmountMinor: payments.capturedAmountMinor,
              currencyCode: payments.currencyCode,
              status: payments.status,
              captureMethod: payments.captureMethod,
              originalPaymentId: payments.originalPaymentId,
              failureCode: payments.failureCode,
              failureMessage: payments.failureMessage,
              createdAt: payments.createdAt,
              updatedAt: payments.updatedAt,
            })
            .from(payments)
            .where(inArray(payments.bookingId, bookingIds))
            .orderBy(asc(payments.createdAt), asc(payments.id)),
          this.db
            .select()
            .from(bookingEvents)
            .where(inArray(bookingEvents.bookingId, bookingIds))
            .orderBy(asc(bookingEvents.createdAt), asc(bookingEvents.id)),
        ])
      : [[], []];

    const credential = credentialRows[0];
    const preference = preferenceRows[0];

    return toJsonSafe({
      generatedAt: new Date().toISOString(),
      profile: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        image: user.image,
        phone: user.phone,
        role: user.role,
        status: user.status,
        emailVerifiedAt: user.emailVerifiedAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
      credentials: credential
        ? {
            hasPassword: credential.passwordHash !== null,
            passwordUpdatedAt: credential.passwordUpdatedAt,
            createdAt: credential.createdAt,
            updatedAt: credential.updatedAt,
          }
        : null,
      oauthAccounts: oauthRows,
      sessions: sessionRows,
      notificationPreferences: preference ?? null,
      bookings: bookingRows,
      payments: paymentRows,
      bookingEvents: eventRows,
      reviews: reviewRows,
      hotels: hotelRows,
      privacyRequests: requestRows,
    }) as Record<string, unknown>;
  }

  async lockUserForUpdate(tx: Transaction, userId: string): Promise<User | undefined> {
    if (!isUuid(userId)) return undefined;
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .for("update")
      .limit(1);
    return user;
  }

  /**
   * Anonymises the account in one transaction while retaining bookings, payments and ledger rows.
   * The user row is kept (suspended, with non-identifying placeholder values) so financial rows
   * and append-only history keep their foreign keys without pointing at a person.
   */
  async anonymiseAccount(
    tx: Transaction,
    user: User,
    deletedEmail: string,
  ): Promise<PrivacyDeletionSummary> {
    const email = user.email;
    const now = new Date();

    const retainedBookings = await tx
      .update(bookings)
      .set({
        guestFirstName: null,
        guestLastName: null,
        guestEmail: null,
        guestPhone: null,
        specialRequests: null,
        updatedAt: now,
      })
      .where(
        or(
          eq(bookings.ownerUserId, user.id),
          eq(bookings.createdByUserId, user.id),
          sql`lower(${bookings.guestEmail}) = lower(${email})`,
        ),
      )
      .returning({ id: bookings.id });

    const bookingIds = retainedBookings.map((row) => row.id);
    const paymentsCount = bookingIds.length
      ? countOf(
          await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(payments)
            .where(inArray(payments.bookingId, bookingIds)),
        )
      : 0;
    const ledgerCount = bookingIds.length
      ? countOf(
          await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(ledgerEntries)
            .where(inArray(ledgerEntries.bookingId, bookingIds)),
        )
      : 0;

    const anonymisedHotels = await tx
      .update(hotels)
      .set({
        contactEmail: null,
        contactPhone: null,
        addressLine1: null,
        addressLine2: null,
        updatedAt: now,
      })
      .where(or(eq(hotels.ownerUserId, user.id), eq(hotels.createdByUserId, user.id)))
      .returning({ id: hotels.id });

    const anonymisedDeliveries = await tx
      .update(notificationDeliveries)
      .set({ recipient: deletedEmail, updatedAt: now })
      .where(
        or(
          eq(notificationDeliveries.userId, user.id),
          sql`lower(${notificationDeliveries.recipient}) = lower(${email})`,
        ),
      )
      .returning({ id: notificationDeliveries.id });

    const deletedSessions = await tx
      .delete(sessions)
      .where(eq(sessions.userId, user.id))
      .returning({ id: sessions.id });
    const deletedAuthTokens = await tx
      .delete(authTokens)
      .where(eq(authTokens.userId, user.id))
      .returning({ id: authTokens.id });
    const deletedCredentials = await tx
      .delete(credentials)
      .where(eq(credentials.userId, user.id))
      .returning({ userId: credentials.userId });
    const deletedOAuth = await tx
      .delete(oauthAccounts)
      .where(eq(oauthAccounts.userId, user.id))
      .returning({ id: oauthAccounts.id });
    const deletedPreferences = await tx
      .delete(notificationPreferences)
      .where(eq(notificationPreferences.userId, user.id))
      .returning({ userId: notificationPreferences.userId });
    const deletedMemberships = await tx
      .delete(memberships)
      .where(eq(memberships.userId, user.id))
      .returning({ userId: memberships.userId });
    const deletedReviews = await tx
      .delete(reviews)
      .where(eq(reviews.userId, user.id))
      .returning({ id: reviews.id });
    const deletedSuppressions = await tx
      .delete(emailSuppressions)
      .where(sql`lower(${emailSuppressions.email}) = lower(${email})`)
      .returning({ email: emailSuppressions.email });

    const clearedExports = await tx
      .update(privacyRequests)
      .set({ result: null, updatedAt: now })
      .where(
        and(
          eq(privacyRequests.userId, user.id),
          eq(privacyRequests.kind, "export"),
          isNotNull(privacyRequests.result),
        ),
      )
      .returning({ id: privacyRequests.id });

    const anonymisedUsers = await tx
      .update(users)
      .set({
        email: deletedEmail,
        firstName: null,
        lastName: null,
        phone: null,
        image: null,
        emailVerifiedAt: null,
        role: "user",
        status: "suspended",
        updatedAt: now,
      })
      .where(eq(users.id, user.id))
      .returning({ id: users.id });

    return {
      legalHoldApplied: true,
      retained: {
        bookings: retainedBookings.length,
        payments: paymentsCount,
        ledgerEntries: ledgerCount,
      },
      anonymised: {
        user: anonymisedUsers.length,
        sessions: deletedSessions.length,
        authTokens: deletedAuthTokens.length,
        credentials: deletedCredentials.length,
        oauthAccounts: deletedOAuth.length,
        notificationPreferences: deletedPreferences.length,
        memberships: deletedMemberships.length,
        reviews: deletedReviews.length,
        emailSuppressions: deletedSuppressions.length,
        notificationDeliveries: anonymisedDeliveries.length,
        bookings: retainedBookings.length,
        hotels: anonymisedHotels.length,
        previousExportResultsCleared: clearedExports.length,
      },
    };
  }

  async listByUser(userId: string): Promise<PrivacyRequest[]> {
    if (!isUuid(userId)) return [];
    return this.db
      .select()
      .from(privacyRequests)
      .where(eq(privacyRequests.userId, userId))
      .orderBy(asc(privacyRequests.requestedAt), asc(privacyRequests.id));
  }
}
