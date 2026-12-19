import { Inject, Injectable } from "@nestjs/common";
import type { ThrottlerStorage } from "@nestjs/throttler";
import { sql } from "drizzle-orm";
import type { Database } from "@hotel-booking/db";
import { DATABASE } from "../../database/postgres.database";

type ThrottlerStorageRecord = Awaited<ReturnType<ThrottlerStorage["increment"]>>;

type IncrementRow = {
  total_hits: number;
  time_to_expire: number;
  is_blocked: boolean;
  time_to_block_expire: number;
};

/**
 * PostgreSQL-backed throttler storage. Each key is one row and every increment is a single atomic
 * `INSERT ... ON CONFLICT DO UPDATE`, so limits hold across any number of API instances sharing
 * the database. Expiry uses the database clock (`now()`), avoiding skew between instances.
 */
@Injectable()
export class DatabaseThrottlerStorage implements ThrottlerStorage {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    _throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const ttlMs = Math.max(1, Math.ceil(ttl));
    const blockMs = Math.max(0, Math.ceil(blockDuration));
    const maxHits = Math.max(1, Math.floor(limit));

    const result = await this.db.execute(sql`
      insert into "rate_limit_hits" (
        "key",
        "total_hits",
        "expires_at",
        "block_expires_at",
        "updated_at"
      )
      values (
        ${key},
        1,
        now() + (${ttlMs}::double precision * interval '1 millisecond'),
        null,
        now()
      )
      on conflict ("key") do update set
        "total_hits" = case
          when "rate_limit_hits"."block_expires_at" is not null
            and "rate_limit_hits"."block_expires_at" > now()
            then "rate_limit_hits"."total_hits"
          when "rate_limit_hits"."block_expires_at" is not null
            and "rate_limit_hits"."block_expires_at" <= now()
            then 1
          when "rate_limit_hits"."expires_at" <= now()
            then 1
          else "rate_limit_hits"."total_hits" + 1
        end,
        "expires_at" = case
          when "rate_limit_hits"."block_expires_at" is not null
            and "rate_limit_hits"."block_expires_at" > now()
            then "rate_limit_hits"."expires_at"
          when "rate_limit_hits"."block_expires_at" is not null
            and "rate_limit_hits"."block_expires_at" <= now()
            then now() + (${ttlMs}::double precision * interval '1 millisecond')
          when "rate_limit_hits"."expires_at" <= now()
            then now() + (${ttlMs}::double precision * interval '1 millisecond')
          else "rate_limit_hits"."expires_at"
        end,
        "block_expires_at" = case
          when "rate_limit_hits"."block_expires_at" is not null
            and "rate_limit_hits"."block_expires_at" > now()
            then "rate_limit_hits"."block_expires_at"
          when "rate_limit_hits"."block_expires_at" is not null
            and "rate_limit_hits"."block_expires_at" <= now()
            then null
          when "rate_limit_hits"."expires_at" <= now()
            then null
          when "rate_limit_hits"."total_hits" + 1 > ${maxHits}::int
            and ${blockMs}::int > 0
            then now() + (${blockMs}::double precision * interval '1 millisecond')
          else "rate_limit_hits"."block_expires_at"
        end,
        "updated_at" = now()
      returning
        "total_hits"::int as total_hits,
        greatest(
          1,
          ceil(extract(epoch from ("expires_at" - now())))
        )::int as time_to_expire,
        (
          "block_expires_at" is not null
          and "block_expires_at" > now()
        ) as is_blocked,
        case
          when "block_expires_at" is not null
            and "block_expires_at" > now()
            then greatest(
              0,
              ceil(extract(epoch from ("block_expires_at" - now())))
            )::int
          else 0
        end as time_to_block_expire
    `);

    const row = (result.rows as unknown as IncrementRow[])[0];
    return {
      totalHits: Number(row?.total_hits ?? 0),
      timeToExpire: Number(row?.time_to_expire ?? 1),
      isBlocked: Boolean(row?.is_blocked),
      timeToBlockExpire: Number(row?.time_to_block_expire ?? 0),
    };
  }

  /** Removes rows whose window and any active block have both ended. */
  async cleanupExpired(): Promise<number> {
    const result = await this.db.execute(sql`
      delete from "rate_limit_hits"
      where "expires_at" <= now()
        and ("block_expires_at" is null or "block_expires_at" <= now())
      returning "key"
    `);
    return result.rows.length;
  }
}
