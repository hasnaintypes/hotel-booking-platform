import type { AuditLogEntry } from "@hotel-booking/contracts";
import type { AuditRecord } from "../../database/repositories/audit.repository";

const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** Maps a stored audit row to the wire shape: dates become ISO strings, json stays an object. */
export function toAuditLogResponse(row: AuditRecord): AuditLogEntry {
  return {
    id: row.id,
    actorUserId: row.actorUserId,
    actorRole: row.actorRole,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    before: objectOf(row.before),
    after: objectOf(row.after),
    reason: row.reason,
    requestId: row.requestId,
    ip: row.ip,
    createdAt: row.createdAt.toISOString(),
  };
}
