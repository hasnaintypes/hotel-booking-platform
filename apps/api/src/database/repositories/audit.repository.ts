import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { auditLog, type AuditLog, type Database, type Transaction } from "@hotel-booking/db";
import {
  currentRequestId,
  currentRequestIp,
  currentRequestRole,
  currentRequestUserId,
} from "../../common/logging/request-context";
import type { CursorRow } from "../../common/pagination/cursor-page";
import { afterDesc, timestampCursorKey } from "../../common/pagination/cursor-sql";
import { DATABASE } from "../postgres.database";

/** Who caused an audited change: an operator, a guest, or a named background worker. */
export type AuditActor = {
  /**
   * The operator or guest who caused the change. Omit to use the active request's user; pass
   * `null` for work that has no user (a webhook or a named background job).
   */
  userId?: string | null;
  /** The role to record; when omitted the active request's role is used. */
  role?: string | null;
  /** Set for system work so `actor_role` says `system` rather than being unknown. */
  systemName?: string;
};

export type AuditRecordInput = {
  actor: AuditActor;
  /** Namespaced verb, for example `booking.status_changed`. */
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
};

export type AuditListFilters = {
  action?: string;
  entityType?: string;
  entityId?: string;
  actorUserId?: string;
  from?: string;
  to?: string;
};

export type AuditPageParams = {
  limit: number;
  cursor?: { key: string; id: string };
};

export type AuditRecord = AuditLog;

/** Any handle an audited write can run on: the pool or the transaction that owns the change. */
export type AuditExecutor = Database | Transaction;

/**
 * The operator audit trail. The table is append-only at the database level (a trigger rejects
 * UPDATE, DELETE and TRUNCATE); this repository only ever inserts and reads. Every write takes the
 * executor of the business transaction it belongs to, so an action and its audit row commit or roll
 * back together.
 */
@Injectable()
export class AuditRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async record(executor: AuditExecutor, input: AuditRecordInput): Promise<void> {
    const actorUserId =
      input.actor.userId === undefined ? (currentRequestUserId() ?? null) : input.actor.userId;
    const actorRole =
      input.actor.role ??
      (input.actor.systemName || !actorUserId ? "system" : (currentRequestRole() ?? null));

    await executor.insert(auditLog).values({
      actorUserId,
      actorRole,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      before: input.before ?? null,
      after: input.after ?? null,
      reason: input.reason ?? null,
      requestId: currentRequestId() ?? null,
      ip: currentRequestIp() ?? null,
    });
  }

  /** Newest first, one keyset page at a time. Exact filters keep the query index-friendly. */
  async list(
    filters: AuditListFilters,
    params: AuditPageParams,
  ): Promise<CursorRow<AuditRecord>[]> {
    const conditions: SQL[] = [];
    if (filters.action) conditions.push(eq(auditLog.action, filters.action));
    if (filters.entityType) conditions.push(eq(auditLog.entityType, filters.entityType));
    if (filters.entityId) conditions.push(eq(auditLog.entityId, filters.entityId));
    if (filters.actorUserId) conditions.push(eq(auditLog.actorUserId, filters.actorUserId));
    if (filters.from) conditions.push(gte(auditLog.createdAt, new Date(filters.from)));
    if (filters.to) conditions.push(lte(auditLog.createdAt, new Date(filters.to)));
    if (params.cursor) {
      conditions.push(afterDesc(auditLog.createdAt, auditLog.id, params.cursor, "timestamptz"));
    }

    const rows = await this.db
      .select({
        entry: auditLog,
        cursorKey: timestampCursorKey(auditLog.createdAt),
      })
      .from(auditLog)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(params.limit + 1);

    return rows.map(({ entry, cursorKey }) => ({ ...entry, cursorKey }));
  }
}
