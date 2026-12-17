/** Window for the per-IP and per-account limits on sign-in and registration. */
export const AUTH_RATE_LIMIT_TTL_MS = 15 * 60 * 1000;

const AUTH_LIMIT = () => {
  const configured = Number(process.env.AUTH_RATE_LIMIT);
  return Number.isInteger(configured) && configured >= 1 ? configured : 10;
};

/**
 * Limits for authentication routes: one per client IP and one per account (the signed-in user,
 * or the submitted email address before authentication). The count is read on each request from
 * AUTH_RATE_LIMIT (default 10 per 15 minutes) so tests can change it.
 */
export const authRateLimit = {
  default: {
    limit: AUTH_LIMIT,
    ttl: AUTH_RATE_LIMIT_TTL_MS,
  },
  account: {
    limit: AUTH_LIMIT,
    ttl: AUTH_RATE_LIMIT_TTL_MS,
  },
};

/** Per-IP and per-account limits for search and browsing routes. */
export const SEARCH_RATE_LIMIT = {
  default: { limit: 120, ttl: 15 * 60 * 1000 },
  account: { limit: 120, ttl: 15 * 60 * 1000 },
};

/** Per-IP and per-account limits for booking creation and cancellation. */
export const BOOKING_RATE_LIMIT = {
  default: { limit: 30, ttl: 15 * 60 * 1000 },
  account: { limit: 30, ttl: 15 * 60 * 1000 },
};

/** Per-IP and per-account limits for offer creation. */
export const OFFER_RATE_LIMIT = {
  default: { limit: 60, ttl: 15 * 60 * 1000 },
  account: { limit: 60, ttl: 15 * 60 * 1000 },
};
