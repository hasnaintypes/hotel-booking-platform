import { Inject, Injectable } from "@nestjs/common";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { sessions, users, type Database, type Session } from "@hotel-booking/db";
import { DATABASE } from "../postgres.database";
import type { DatabaseExecutor } from "../executor";

export type NewSessionRecord = {
  tokenHash: string;
  userId: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  idleExpiresAt: Date;
  expiresAt: Date;
};

export type ActiveSessionUser = {
  sessionId: string;
  userId: string;
  role: "user" | "admin";
};

/**
 * Opaque session storage. Every lookup is by token hash; revocation is a timestamp on the row.
 * `findActive` touches `last_seen_at` and slides the idle expiry in the same statement that checks
 * it, so an expired or revoked session can never refresh itself.
 */
@Injectable()
export class SessionsRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async create(input: NewSessionRecord, executor: DatabaseExecutor = this.db): Promise<Session> {
    const [row] = await executor
      .insert(sessions)
      .values({
        tokenHash: input.tokenHash,
        userId: input.userId,
        userAgent: input.userAgent,
        ip: input.ip,
        createdAt: input.createdAt,
        lastSeenAt: input.lastSeenAt,
        idleExpiresAt: input.idleExpiresAt,
        expiresAt: input.expiresAt,
      })
      .returning();
    return row;
  }

  async findActiveByTokenHash(
    tokenHash: string,
    now: Date,
    idleExpiresAt: Date,
  ): Promise<ActiveSessionUser | undefined> {
    const [row] = await this.db
      .update(sessions)
      .set({
        lastSeenAt: now,
        idleExpiresAt: sql`least(${idleExpiresAt.toISOString()}::timestamptz, ${sessions.expiresAt})`,
      })
      .from(users)
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          eq(sessions.userId, users.id),
          isNull(sessions.revokedAt),
          gt(sessions.idleExpiresAt, now),
          gt(sessions.expiresAt, now),
          eq(users.status, "active"),
        ),
      )
      .returning({ sessionId: sessions.id, userId: users.id, role: users.role });

    return row as ActiveSessionUser | undefined;
  }

  /**
   * Read-only session lookup used by rate limiting: returns the user id for a live session
   * without touching `last_seen_at`, so throttling never slides the idle timeout.
   */
  async findActiveUserIdByTokenHash(
    tokenHash: string,
    now: Date,
  ): Promise<string | undefined> {
    const [row] = await this.db
      .select({ userId: sessions.userId })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gt(sessions.idleExpiresAt, now),
          gt(sessions.expiresAt, now),
          eq(users.status, "active"),
        ),
      )
      .limit(1);
    return row?.userId;
  }

  async revokeByTokenHash(
    tokenHash: string,
    now: Date,
    reason: string,
    executor: DatabaseExecutor = this.db,
  ): Promise<number> {
    const rows = await executor
      .update(sessions)
      .set({ revokedAt: now, revokedReason: reason })
      .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return rows.length;
  }

  async revokeAllForUser(
    userId: string,
    now: Date,
    reason: string,
    executor: DatabaseExecutor = this.db,
  ): Promise<number> {
    const rows = await executor
      .update(sessions)
      .set({ revokedAt: now, revokedReason: reason })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return rows.length;
  }
}
