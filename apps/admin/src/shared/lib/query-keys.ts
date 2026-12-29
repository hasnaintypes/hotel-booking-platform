export const adminKeys = {
  currentUser: ["admin", "current-user"] as const,
  users: ["admin", "users"] as const,
  hotels: ["admin", "hotels"] as const,
  reviews: ["admin", "reviews"] as const,
  bookings: ["admin", "bookings"] as const,
  reconciliation: ["admin", "reconciliation"] as const,
  insights: ["admin", "insights"] as const,
  rollups: ["admin", "rollups"] as const,
  auditLog: ["admin", "audit-log"] as const,
  suppliers: ["admin", "suppliers"] as const,
  pricing: ["admin", "pricing"] as const,
  system: ["admin", "system"] as const,
  systemHealth: () => [...adminKeys.system, "health"] as const,
  systemJobs: () => [...adminKeys.system, "jobs"] as const,
  systemDeadLetters: () => [...adminKeys.system, "dead-letter"] as const,
  bookingDetail: (id: string) => [...adminKeys.bookings, "detail", id] as const,
  bookingsList: (filters: Record<string, unknown>) =>
    [...adminKeys.bookings, "list", filters] as const,
  reviewsList: () => [...adminKeys.reviews, "list"] as const,
  auditLogList: (filters: Record<string, unknown>) =>
    [...adminKeys.auditLog, "list", filters] as const,
  reconciliationList: (filters: Record<string, unknown>) =>
    [...adminKeys.reconciliation, "list", filters] as const,
  suppliersList: (filters: Record<string, unknown>) =>
    [...adminKeys.suppliers, "list", filters] as const,
  supplierDetail: (id: string) => [...adminKeys.suppliers, "detail", id] as const,
  supplierKillSwitches: () => [...adminKeys.suppliers, "kill-switches"] as const,
  pricingList: (filters: Record<string, unknown>) =>
    [...adminKeys.pricing, "list", filters] as const,
};
