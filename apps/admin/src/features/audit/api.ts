import apiClient from "@hotel-booking/api-client";
import type { AuditLogEntry, AuditLogListQuery, CursorPage } from "@hotel-booking/contracts";

/** One cursor page of the append-only audit trail, filtered by whatever the operator supplied. */
export const fetchAuditLog = async (
  filters: AuditLogListQuery = {},
): Promise<CursorPage<AuditLogEntry>> => {
  const response = await apiClient.get("/api/v1/admin/audit-log", {
    params: Object.fromEntries(
      Object.entries(filters).filter(([, value]) => value !== undefined && value !== ""),
    ),
  });
  return response.data;
};
