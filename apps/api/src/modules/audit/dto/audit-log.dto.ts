import { createZodDto } from "nestjs-zod";
import { auditLogListQuerySchema, auditLogPageSchema } from "@hotel-booking/contracts";

/** Filters for `GET /api/v1/admin/audit-log`; every one is optional and exact-match. */
export class AuditLogListQueryDto extends createZodDto(auditLogListQuerySchema) {}

/** One cursor page of append-only audit rows. */
export class AuditLogPageDto extends createZodDto(auditLogPageSchema) {}
