import { Injectable } from "@nestjs/common";
import type { AuditLogEntry, CursorPage } from "@hotel-booking/contracts";
import { anchorOf, pageOf, pageSize } from "../../common/pagination/cursor-page";
import { readTimestampCursor } from "../../common/pagination/sorted-cursor";
import { AuditRepository } from "../../database/repositories/audit.repository";
import { toAuditLogResponse } from "./audit-response";
import type { AuditLogListQueryDto } from "./dto/audit-log.dto";

/** One scope tag per sort; a cursor minted for the audit list is rejected anywhere else. */
const AUDIT_SCOPE = "audit:list";

@Injectable()
export class AuditService {
  constructor(private readonly audit: AuditRepository) {}

  async list(query: AuditLogListQueryDto): Promise<CursorPage<AuditLogEntry>> {
    const limit = pageSize(query);
    const rows = await this.audit.list(
      {
        action: query.action,
        entityType: query.entityType,
        entityId: query.entityId,
        actorUserId: query.actorUserId,
        from: query.from,
        to: query.to,
      },
      { limit, cursor: readTimestampCursor(query.cursor, AUDIT_SCOPE) },
    );

    const page = pageOf(rows, limit, AUDIT_SCOPE, anchorOf);
    return {
      // The row carries its cursor key for the anchor only; it is not part of the resource.
      data: page.data.map(({ cursorKey: _cursorKey, ...row }) => toAuditLogResponse(row)),
      pageInfo: page.pageInfo,
    };
  }
}
