import { Inject, Injectable } from "@nestjs/common";
import { and, eq, gt, isNull } from "drizzle-orm";
import { authTokens, type AuthToken, type Database } from "@hotel-booking/db";
import { DATABASE } from "../postgres.database";
import type { DatabaseExecutor } from "../executor";

export type AuthTokenPurpose = "password_reset" | "email_verification";

export type NewAuthTokenRecord = {
  tokenHash: string;
  purpose: AuthTokenPurpose;
  userId: string;
  email: string;
  expiresAt: Date;
};

/**
 * Single-use email credential tokens. Consumption is one atomic UPDATE with the unconsumed and
 * unexpired predicates in the WHERE clause, so two concurrent redemptions cannot both succeed.
 */
@Injectable()
export class AuthTokensRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async invalidateUnused(
    executor: DatabaseExecutor,
    userId: string,
    purpose: AuthTokenPurpose,
    now: Date,
  ): Promise<void> {
    await executor
      .update(authTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(authTokens.userId, userId),
          eq(authTokens.purpose, purpose),
          isNull(authTokens.usedAt),
        ),
      );
  }

  async create(executor: DatabaseExecutor, input: NewAuthTokenRecord): Promise<AuthToken> {
    const [row] = await executor
      .insert(authTokens)
      .values({
        tokenHash: input.tokenHash,
        purpose: input.purpose,
        userId: input.userId,
        email: input.email,
        expiresAt: input.expiresAt,
      })
      .returning();
    return row;
  }

  async consume(
    executor: DatabaseExecutor,
    tokenHash: string,
    purpose: AuthTokenPurpose,
    now: Date,
  ): Promise<AuthToken | undefined> {
    const [row] = await executor
      .update(authTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(authTokens.tokenHash, tokenHash),
          eq(authTokens.purpose, purpose),
          isNull(authTokens.usedAt),
          gt(authTokens.expiresAt, now),
        ),
      )
      .returning();
    return row;
  }
}
