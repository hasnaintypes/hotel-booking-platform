import { z } from "zod";
import { cursorPageSchema } from "./pagination";
import { isoDateTimeSchema, uuidSchema } from "./primitives";

/**
 * One append-only audit row as the admin console reads it. `before`/`after` are redacted summaries
 * of the change, not the whole database row; an entity id is text so any audited table can use the
 * same log.
 */
export const auditLogEntrySchema = z.object({
  id: uuidSchema,
  actorUserId: uuidSchema.nullable(),
  actorRole: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  reason: z.string().nullable(),
  requestId: z.string().nullable(),
  ip: z.string().nullable(),
  createdAt: isoDateTimeSchema,
});

export const auditLogPageSchema = cursorPageSchema(auditLogEntrySchema);

export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;
export type AuditLogPage = z.infer<typeof auditLogPageSchema>;
