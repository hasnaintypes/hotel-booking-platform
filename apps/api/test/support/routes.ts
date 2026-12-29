/**
 * Single source of route paths used by the tests, matching ADR-022. Tests reference paths only
 * through this file so the surface can keep moving without scattering literals.
 */
export const routes = {
  health: "/health/live",
  healthReady: "/health/ready",
  metrics: "/metrics",
  webhooks: {
    stripe: "/webhooks/stripe",
    email: (provider: string) => `/webhooks/email/${provider}`,
  },
  healthDetailed: "/api/v1/admin/system/health",
  jobs: "/api/v1/admin/system/jobs",
  system: {
    deadLetter: "/api/v1/admin/system/dead-letter",
    retryDeadLetter: (queue: string, id: string) =>
      `/api/v1/admin/system/dead-letter/${encodeURIComponent(queue)}/${id}/retry`,
    discardDeadLetter: (queue: string, id: string) =>
      `/api/v1/admin/system/dead-letter/${encodeURIComponent(queue)}/${id}`,
  },
  auditLog: "/api/v1/admin/audit-log",
  auth: {
    register: "/api/v1/auth/register",
    login: "/api/v1/auth/login",
    logout: "/api/v1/auth/logout",
    logoutAll: "/api/v1/auth/logout-all",
    forgotPassword: "/api/v1/auth/forgot-password",
    resetPassword: "/api/v1/auth/reset-password",
    verifyEmail: "/api/v1/auth/verify-email",
    google: "/api/v1/auth/oauth/google/authorize",
    googleCallback: "/api/v1/auth/oauth/google/callback",
  },
  users: {
    me: "/api/v1/me",
    list: "/api/v1/admin/users",
    role: (id: string) => `/api/v1/admin/users/${id}`,
    revokeSessions: (id: string) => `/api/v1/admin/users/${id}/revoke-sessions`,
  },
  notifications: {
    preferences: "/api/v1/notifications/preferences",
    unsubscribe: "/api/v1/notifications/unsubscribe",
  },
  privacy: {
    dataExport: "/api/v1/me/data-export",
    deleteAccount: "/api/v1/me",
  },
  hotels: {
    list: "/api/v1/hotels",
    suggest: "/api/v1/hotels/suggest",
    search: "/api/v1/hotels/search",
    byId: (id: string) => `/api/v1/hotels/${id}`,
    adminList: "/api/v1/admin/hotels",
    adminById: (id: string) => `/api/v1/admin/hotels/${id}`,
    active: (id: string) => `/api/v1/admin/hotels/${id}`,
  },
  offers: {
    create: "/api/v1/offers",
    search: "/api/v1/offers",
  },
  quotes: {
    create: "/api/v1/quotes",
  },
  bookings: {
    list: "/api/v1/admin/bookings",
    myBookings: "/api/v1/bookings",
    create: "/api/v1/bookings",
    byId: (id: string) => `/api/v1/bookings/${id}`,
    /** GET accepts a UUID or the public reference on the same parameter. */
    byReference: (reference: string) => `/api/v1/bookings/${reference}`,
    adminById: (id: string) => `/api/v1/admin/bookings/${id}`,
    cancel: (id: string) => `/api/v1/bookings/${id}/cancel`,
    voucher: (id: string) => `/api/v1/bookings/${id}/voucher`,
    adminCancel: (id: string) => `/api/v1/admin/bookings/${id}/cancel`,
    adminRetry: (id: string) => `/api/v1/admin/bookings/${id}/retry`,
    adminReview: (id: string) => `/api/v1/admin/bookings/${id}/review`,
    forHotel: (hotelId: string) => `/api/v1/manage/hotels/${hotelId}/bookings`,
  },
  reconciliation: {
    discrepancies: "/api/v1/admin/reconciliation/discrepancies",
    discrepancy: (id: string) => `/api/v1/admin/reconciliation/discrepancies/${id}`,
  },
  reviews: {
    create: (bookingId: string) => `/api/v1/bookings/${bookingId}/reviews`,
    list: "/api/v1/admin/reviews",
    byHotel: (hotelId: string) => `/api/v1/hotels/${hotelId}/reviews`,
    summary: (hotelId: string) => `/api/v1/hotels/${hotelId}/rating`,
  },
  insights: {
    dashboard: "/api/v1/admin/reports/overview",
    forecast: "/api/v1/admin/reports/forecast",
    systemStats: "/api/v1/admin/reports/system-stats",
    rollups: "/api/v1/admin/reports/rollups",
  },
  ai: { suggest: "/api/v1/manage/ai/suggestions" },
  suppliers: {
    list: "/api/v1/admin/suppliers",
    byId: (id: string) => `/api/v1/admin/suppliers/${id}`,
    config: (id: string, environment: string) =>
      `/api/v1/admin/suppliers/${id}/environments/${environment}`,
    healthCheck: (id: string, environment: string) =>
      `/api/v1/admin/suppliers/${id}/environments/${environment}/health-check`,
    rotateCredential: (id: string) => `/api/v1/admin/suppliers/${id}/credentials/rotate`,
    retireCredential: (id: string, credentialId: string) =>
      `/api/v1/admin/suppliers/${id}/credentials/${credentialId}/retire`,
  },
  supplierKillSwitches: {
    overview: "/api/v1/admin/supplier-kill-switches",
    global: "/api/v1/admin/supplier-kill-switches/global",
    supplier: (supplierId: string) =>
      `/api/v1/admin/supplier-kill-switches/suppliers/${supplierId}`,
  },
  pricing: {
    list: "/api/v1/admin/pricing-rules",
    preview: "/api/v1/admin/pricing-rules/preview",
    byId: (id: string) => `/api/v1/admin/pricing-rules/${id}`,
  },
  myHotels: {
    list: "/api/v1/manage/hotels",
    byId: (id: string) => `/api/v1/manage/hotels/${id}`,
    active: (id: string) => `/api/v1/manage/hotels/${id}/active`,
    images: (id: string) => `/api/v1/manage/hotels/${id}/images`,
    stats: (id: string) => `/api/v1/manage/hotels/${id}/stats`,
  },
  partner: { capabilities: "/api/v1/partner/capabilities" },
} as const;
