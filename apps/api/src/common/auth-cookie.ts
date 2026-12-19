export const DEFAULT_SESSION_COOKIE_NAME = "session_id";

/** Cookies set by earlier releases; logout clears these too so stale browsers are cleaned up. */
export const LEGACY_AUTH_COOKIE_NAME = "auth_token";

/** Holds the Google sign-in `state` and PKCE verifier between leaving for Google and coming back. */
export const OAUTH_STATE_COOKIE_NAME = "oauth_state";
