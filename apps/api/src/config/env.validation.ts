import { parseSupplierCredentialKeyring } from "./supplier-credential-keys";

const REQUIRED_ENV_VARS = [
  "JWT_SECRET_KEY",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
  "STRIPE_API_KEY",
  "STRIPE_WEBHOOK_SECRET",
] as const;

/** Optional whole-number settings and the range each may take: [name, min, max]. */
const INTEGER_SETTINGS: Array<[string, number, number]> = [
  ["BOOKING_MAX_NIGHTS", 1, 365],
  ["OFFER_TTL_MINUTES", 1, 1_440],
  ["QUOTE_RECHECK_THRESHOLD_SECONDS", 0, 86_400],
  ["QUOTE_CHECK_TIMEOUT_MS", 100, 120_000],
  ["SEARCH_PER_SUPPLIER_BUDGET_MS", 1, 60_000],
  ["SEARCH_GLOBAL_BUDGET_MS", 1, 120_000],
  ["SEARCH_MAX_SUPPLIERS", 1, 100],
  ["SEARCH_MAX_HOTELS", 1, 100],
  ["SEARCH_CACHE_TTL_MS", 0, 600_000],
  ["SEARCH_CACHE_MAX_ENTRIES", 1, 10_000],
  ["PAYMENT_CLAIM_TIMEOUT_MS", 1_000, 300_000],
  ["STRIPE_WEBHOOK_TOLERANCE_SECONDS", 0, 3_600],
  ["STRIPE_WEBHOOK_FAILURE_ALERT_THRESHOLD", 1, 100],
  ["IDEMPOTENCY_TTL_HOURS", 24, 72],
  ["IDEMPOTENCY_LOCK_TIMEOUT_MS", 1_000, 300_000],
  ["BCRYPT_COST", 4, 15],
  ["AUTH_RATE_LIMIT", 1, 10_000],
  ["AUTH_MAX_FAILED_LOGINS", 1, 100],
  ["AI_DAILY_QUOTA", 1, 10_000],
  ["AI_PER_MINUTE_LIMIT", 1, 600],
  ["AI_REQUEST_DEADLINE_MS", 1_000, 120_000],
  ["DATABASE_POOL_MAX", 1, 100],
  ["DATABASE_STATEMENT_TIMEOUT_MS", 100, 120_000],
  ["DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS", 100, 600_000],
  ["DATABASE_LOCK_TIMEOUT_MS", 100, 120_000],
  ["JOB_OUTBOX_POLL_MS", 100, 60_000],
  ["JOB_OUTBOX_BATCH_SIZE", 1, 500],
  ["JOB_OUTBOX_MAX_ATTEMPTS", 1, 100],
  ["JOB_OUTBOX_RETRY_DELAY_MS", 100, 600_000],
  ["JOB_OUTBOX_RETRY_DELAY_MAX_MS", 100, 3_600_000],
  ["JOB_OUTBOX_LOCK_TIMEOUT_MS", 1_000, 3_600_000],
  ["JOB_RETRY_LIMIT", 0, 100],
  ["JOB_RETRY_DELAY_SECONDS", 0, 3_600],
  ["JOB_RETRY_DELAY_MAX_SECONDS", 0, 86_400],
  ["JOB_EXPIRE_SECONDS", 1, 86_400],
  ["JOB_DELETE_AFTER_SECONDS", 0, 31_536_000],
  ["JOB_LOCAL_CONCURRENCY", 1, 100],
  ["JOB_POLL_INTERVAL_SECONDS", 1, 300],
  ["JOB_SHUTDOWN_TIMEOUT_MS", 1_000, 300_000],
  ["JOB_RETENTION_DAYS", 1, 3_650],
  ["JOB_PAYMENT_HOLD_MINUTES", 1, 43_200],
  ["JOB_AUTHORIZED_STALE_MINUTES", 1, 43_200],
  ["JOB_CONFIRMING_STALE_MINUTES", 1, 43_200],
  ["JOB_CANCELLING_STALE_MINUTES", 1, 43_200],
  ["JOB_SWEEP_BATCH_SIZE", 1, 1_000],
  ["JOB_RECONCILE_LOOKBACK_HOURS", 1, 720],
  ["JOB_RECONCILE_BATCH_SIZE", 1, 1_000],
  ["JOB_MISSING_PROVIDER_GRACE_MINUTES", 1, 43_200],
  ["JOB_LEDGER_LOOKBACK_DAYS", 1, 3_650],
  ["JOB_LEDGER_BATCH_SIZE", 1, 10_000],
  ["JOB_SUPPLIER_RECONCILE_STALE_MINUTES", 1, 43_200],
  ["JOB_SUPPLIER_RECONCILE_BATCH_SIZE", 1, 1_000],
  ["JOB_SUPPLIER_RECONCILE_TIMEOUT_MS", 100, 120_000],
  ["SUPPLIER_KILL_SWITCH_CACHE_TTL_MS", 0, 600_000],
  // Number of reverse-proxy hops in front of the API. `app.set("trust proxy", ...)` uses it to
  // read X-Forwarded-* from the right hop; 0 means the API is exposed directly.
  ["TRUST_PROXY", 0, 10],
  ["SMTP_PORT", 1, 65_535],
  ["VOUCHER_TTL_MINUTES", 1, 525_600],
  ["UNSUBSCRIBE_TTL_DAYS", 1, 3_650],
  ["NOTIFICATION_RETRY_LIMIT", 0, 100],
  ["NOTIFICATION_RETRY_DELAY_SECONDS", 0, 3_600],
  ["SESSION_IDLE_TIMEOUT_MINUTES", 1, 1_440],
  ["SESSION_ABSOLUTE_TIMEOUT_HOURS", 1, 8_760],
  ["PASSWORD_RESET_TTL_MINUTES", 5, 1_440],
  ["EMAIL_VERIFICATION_TTL_HOURS", 1, 168],
  ["PRIVACY_REQUEST_COMPLETION_HOURS", 1, 720],
];

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"];
const LOG_FORMATS = ["json", "pretty"];
const NODE_ENV_VALUES = ["development", "test", "production"];
const MAIL_TRANSPORTS = ["sandbox", "smtp", "resend"] as const;
const LOCAL_DATABASE_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);
const PUBLIC_URL_VARS = ["FRONTEND_URL", "ADMIN_URL", "BACKEND_URL"] as const;
// A bare parent domain, optionally written with the leading dot browsers accept.
const COOKIE_DOMAIN_PATTERN =
  /^\.?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
const COOKIE_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/;
const COOKIE_SAME_SITE_VALUES = ["lax", "strict", "none"] as const;
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const LOCAL_COOKIE_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** An absolute http(s) origin with no path, query or fragment. */
const assertOrigin = (name: string, raw: unknown, production: boolean) => {
  const value = String(raw);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(
      `Invalid ${name} "${value}". Use an absolute http(s) origin such as https://app.example.com.`,
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid ${name} "${value}". Only http and https origins are supported.`);
  }

  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error(`Invalid ${name} "${value}". Use an origin only (no path, query or fragment).`);
  }

  if (production && LOCAL_DATABASE_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `Invalid ${name} "${value}". A production deployment must use a public origin, not localhost.`,
    );
  }
};

export const validateEnv = (config: Record<string, unknown>) => {
  const missing = REQUIRED_ENV_VARS.filter((key) => !config[key]);

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables:\n${missing.map((key) => `   - ${key}`).join("\n")}`,
    );
  }

  const nodeEnv = config.NODE_ENV === undefined ? "development" : String(config.NODE_ENV);
  if (!NODE_ENV_VALUES.includes(nodeEnv)) {
    throw new Error(
      `Invalid NODE_ENV "${nodeEnv}". Allowed: ${NODE_ENV_VALUES.join(", ")}. Use production for ` +
        "staging and production so secure cookies and production defaults apply.",
    );
  }
  const isProduction = nodeEnv === "production";

  // A deployment must point at its own database. The localhost fallback in configuration.ts is a
  // development convenience only, and silently using it in production is a data-loss risk.
  if (config.DATABASE_URL !== undefined && config.DATABASE_URL !== "") {
    const raw = String(config.DATABASE_URL);
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error(
        `Invalid DATABASE_URL "${raw}". Use a postgres:// connection string with an explicit database name.`,
      );
    }
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
      throw new Error(`Invalid DATABASE_URL "${raw}". Only postgres:// URLs are supported.`);
    }
    if (!parsed.pathname || parsed.pathname === "/") {
      throw new Error(`Invalid DATABASE_URL "${raw}". The URL must name a database.`);
    }
    if (isProduction && LOCAL_DATABASE_HOSTS.has(parsed.hostname)) {
      throw new Error(
        `Invalid DATABASE_URL "${raw}". A production deployment must use its own database host, ` +
          "not localhost.",
      );
    }
  } else if (isProduction) {
    throw new Error(
      "Missing required environment variable: DATABASE_URL. Set it to the production database " +
        "connection string; there is no localhost fallback in production.",
    );
  }

  // Public origins are required in production and validated everywhere they are set, so a typo
  // fails at boot instead of producing broken CORS, OAuth redirects or Swagger servers.
  for (const name of PUBLIC_URL_VARS) {
    const value = config[name];
    if (value === undefined || value === "") {
      if (isProduction) {
        throw new Error(
          `Missing required environment variable: ${name}. Set it to the public origin for this ` +
            "deployment; there is no localhost fallback in production.",
        );
      }
      continue;
    }
    assertOrigin(name, value, isProduction);
  }

  const cookieDomain = config.COOKIE_DOMAIN;
  if (cookieDomain !== undefined && cookieDomain !== "") {
    const value = String(cookieDomain);
    if (!COOKIE_DOMAIN_PATTERN.test(value)) {
      throw new Error(
        `Invalid COOKIE_DOMAIN "${value}". Use a bare parent domain such as example.com or ` +
          ".example.com (no scheme, port, path or trailing dot).",
      );
    }
    if (isProduction) {
      const bare = value.replace(/^\./, "").toLowerCase();
      if (
        LOCAL_COOKIE_HOSTS.has(bare) ||
        bare.endsWith(".localhost") ||
        IPV4_PATTERN.test(bare) ||
        bare.includes(":")
      ) {
        throw new Error(
          `Invalid COOKIE_DOMAIN "${value}". A production deployment must use a public domain, ` +
            "not localhost or an IP address.",
        );
      }
    }
  }

  // Payments and bookings are not production-ready until milestone M2 (idempotent bookings with
  // server-side prices), so a production deployment must not be able to charge real cards.
  // This guard is removed when M2 completes.
  const stripeKey = String(config.STRIPE_API_KEY ?? "");
  if (config.NODE_ENV === "production" && /^(sk|rk)_live_/.test(stripeKey)) {
    throw new Error(
      "Refusing to start with NODE_ENV=production and a live Stripe key: payments and bookings " +
        "are not production-ready until milestone M2. Use a Stripe test key (sk_test_...).",
    );
  }

  // The Playwright suite points the Stripe SDK at a repo-local mock. That is a local-testing
  // convenience only: a deployed API must always call Stripe itself.
  const stripeApiBase = config.STRIPE_API_BASE;
  if (stripeApiBase !== undefined && stripeApiBase !== "") {
    if (config.NODE_ENV === "production") {
      throw new Error(
        "Refusing to start with NODE_ENV=production and STRIPE_API_BASE set: the override is " +
          "only for local end-to-end tests and must never reach a deployed API.",
      );
    }

    let parsedBase: URL;
    try {
      parsedBase = new URL(String(stripeApiBase));
    } catch {
      throw new Error(
        `Invalid STRIPE_API_BASE "${String(stripeApiBase)}". Use an http(s) origin such as ` +
          "http://localhost:12111.",
      );
    }

    if (parsedBase.protocol !== "http:" && parsedBase.protocol !== "https:") {
      throw new Error(
        `Invalid STRIPE_API_BASE "${String(stripeApiBase)}". Only http and https are supported.`,
      );
    }

    if (parsedBase.pathname !== "/" || parsedBase.search || parsedBase.hash) {
      throw new Error(
        `Invalid STRIPE_API_BASE "${String(stripeApiBase)}". Use an origin only (no path or query).`,
      );
    }
  }

  const runWorker = config.RUN_WORKER;
  if (runWorker !== undefined && runWorker !== "true" && runWorker !== "false") {
    throw new Error(`Invalid RUN_WORKER "${String(runWorker)}". Use "true" or "false"`);
  }

  const apiDocs = config.ENABLE_API_DOCS;
  if (apiDocs !== undefined && apiDocs !== "true" && apiDocs !== "false") {
    throw new Error(`Invalid ENABLE_API_DOCS "${String(apiDocs)}". Use "true" or "false"`);
  }

  const otelEnabled = config.OTEL_ENABLED;
  if (otelEnabled !== undefined && otelEnabled !== "true" && otelEnabled !== "false") {
    throw new Error(`Invalid OTEL_ENABLED "${String(otelEnabled)}". Use "true" or "false"`);
  }

  const sampleRatio = config.OTEL_TRACES_SAMPLER_ARG;
  if (sampleRatio !== undefined && sampleRatio !== "") {
    const ratio = Number(sampleRatio);
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
      throw new Error(
        `Invalid OTEL_TRACES_SAMPLER_ARG "${String(sampleRatio)}". Use a number from 0 to 1`,
      );
    }
  }

  const sentryDsn = config.SENTRY_DSN;
  if (sentryDsn !== undefined && sentryDsn !== "" && !/^https?:\/\//.test(String(sentryDsn))) {
    throw new Error(`Invalid SENTRY_DSN "${String(sentryDsn)}". Use the https DSN from Sentry.`);
  }

  // Mail transport. Sandbox is allowed locally and in tests; a deployed API must use a real
  // provider, and each transport requires the settings it needs.
  const mailTransport = String(
    config.MAIL_TRANSPORT ?? (isProduction ? "resend" : "sandbox"),
  ) as (typeof MAIL_TRANSPORTS)[number];
  if (!MAIL_TRANSPORTS.includes(mailTransport)) {
    throw new Error(
      `Invalid MAIL_TRANSPORT "${mailTransport}". Allowed: ${MAIL_TRANSPORTS.join(", ")}`,
    );
  }
  if (isProduction && mailTransport === "sandbox") {
    throw new Error(
      "Refusing to start with NODE_ENV=production and MAIL_TRANSPORT=sandbox. Configure smtp or " +
        "resend so guests receive booking mail.",
    );
  }
  if (mailTransport === "smtp" && !config.SMTP_HOST) {
    throw new Error("Missing required environment variable: SMTP_HOST (MAIL_TRANSPORT=smtp)");
  }
  if (mailTransport === "resend" && !config.RESEND_API_KEY) {
    throw new Error(
      "Missing required environment variable: RESEND_API_KEY (MAIL_TRANSPORT=resend)",
    );
  }

  // Signed voucher and unsubscribe links are bearer credentials; production must supply its own
  // high-entropy secrets rather than using the development fallback.
  if (isProduction) {
    for (const name of ["VOUCHER_SIGNING_SECRET", "UNSUBSCRIBE_SIGNING_SECRET"] as const) {
      const value = String(config[name] ?? "");
      if (value.length < 32) {
        throw new Error(
          `Missing or weak required environment variable: ${name}. Use at least 32 characters ` +
            "(for example `openssl rand -hex 32`).",
        );
      }
    }
  }

  // Supplier credentials are encrypted at rest with AES-256-GCM. A production deployment must
  // provide its own keyring; local development gets a fixed fallback key. Parsing never echoes
  // key material in errors.
  parseSupplierCredentialKeyring({
    raw: config.SUPPLIER_CREDENTIAL_KEYS,
    activeKeyId: config.SUPPLIER_CREDENTIAL_ACTIVE_KEY_ID,
    nodeEnv,
  });

  for (const [name, min, max] of INTEGER_SETTINGS) {
    const value = config[name];
    if (value === undefined || value === "") continue;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      throw new Error(
        `Invalid ${name} "${String(value)}". Use a whole number from ${min} to ${max}`,
      );
    }
  }

  // Session cookie settings. Defaults are secure in production (SameSite=None requires Secure),
  // and prefix rules (`__Host-`, `__Secure-`) are enforced so a misconfigured deployment fails at
  // boot rather than issuing a cookie the browser silently rejects.
  const rawCookieName = config.SESSION_COOKIE_NAME;
  const cookieName =
    rawCookieName === undefined || rawCookieName === "" ? "session_id" : String(rawCookieName);
  if (cookieName.length > 256 || !COOKIE_NAME_PATTERN.test(cookieName)) {
    throw new Error(
      `Invalid SESSION_COOKIE_NAME "${cookieName}". Use cookie-name token characters only ` +
        "(letters, digits and ! # $ % & ' * + - . ^ _ ` | ~).",
    );
  }

  const rawCookieSecure = config.SESSION_COOKIE_SECURE;
  let cookieSecure = isProduction;
  if (rawCookieSecure !== undefined) {
    if (rawCookieSecure !== "true" && rawCookieSecure !== "false") {
      throw new Error(
        `Invalid SESSION_COOKIE_SECURE "${String(rawCookieSecure)}". Use "true" or "false".`,
      );
    }
    cookieSecure = rawCookieSecure === "true";
  }

  const rawSameSite = config.SESSION_COOKIE_SAME_SITE;
  const cookieSameSite =
    rawSameSite === undefined ? (isProduction ? "none" : "lax") : String(rawSameSite);
  if (
    !COOKIE_SAME_SITE_VALUES.includes(cookieSameSite as (typeof COOKIE_SAME_SITE_VALUES)[number])
  ) {
    throw new Error(
      `Invalid SESSION_COOKIE_SAME_SITE "${cookieSameSite}". Allowed: ` +
        COOKIE_SAME_SITE_VALUES.join(", "),
    );
  }
  if (isProduction && !cookieSecure) {
    throw new Error(
      "Invalid SESSION_COOKIE_SECURE: production requires secure session cookies (true).",
    );
  }
  if (cookieSameSite === "none" && !cookieSecure) {
    throw new Error(
      "Invalid SESSION_COOKIE_SAME_SITE: SameSite=None requires SESSION_COOKIE_SECURE=true.",
    );
  }
  if (cookieName.startsWith("__Host-")) {
    if (!cookieSecure) {
      throw new Error(
        "Invalid SESSION_COOKIE_NAME: a __Host- cookie requires SESSION_COOKIE_SECURE=true.",
      );
    }
    if (cookieDomain !== undefined && cookieDomain !== "") {
      throw new Error(
        "Invalid COOKIE_DOMAIN: a __Host- session cookie must not set a Domain attribute.",
      );
    }
  }
  if (cookieName.startsWith("__Secure-") && !cookieSecure) {
    throw new Error(
      "Invalid SESSION_COOKIE_NAME: a __Secure- cookie requires SESSION_COOKIE_SECURE=true.",
    );
  }

  const readInteger = (name: string, fallback: number) => {
    const raw = config[name];
    if (raw === undefined || raw === "") return fallback;
    return Number(raw);
  };
  const idleTimeoutMinutes = readInteger("SESSION_IDLE_TIMEOUT_MINUTES", 30);
  const absoluteTimeoutHours = readInteger("SESSION_ABSOLUTE_TIMEOUT_HOURS", 168);
  if (idleTimeoutMinutes > absoluteTimeoutHours * 60) {
    throw new Error(
      `Invalid SESSION_IDLE_TIMEOUT_MINUTES "${idleTimeoutMinutes}". The idle timeout must not ` +
        `exceed the absolute session lifetime (${absoluteTimeoutHours} hours).`,
    );
  }

  // BCRYPT_COST exists so tests can hash quickly. A production server must not be weakened by it.
  const bcryptCost = config.BCRYPT_COST;
  if (config.NODE_ENV === "production" && bcryptCost !== undefined && bcryptCost !== "") {
    if (Number(bcryptCost) < 12) {
      throw new Error(
        `BCRYPT_COST "${String(bcryptCost)}" is too low for production; use 12 or more`,
      );
    }
  }

  const level = config.LOG_LEVEL;
  if (level !== undefined && !LOG_LEVELS.includes(String(level))) {
    throw new Error(`Invalid LOG_LEVEL "${String(level)}". Allowed: ${LOG_LEVELS.join(", ")}`);
  }
  const format = config.LOG_FORMAT;
  if (format !== undefined && !LOG_FORMATS.includes(String(format))) {
    throw new Error(`Invalid LOG_FORMAT "${String(format)}". Allowed: ${LOG_FORMATS.join(", ")}`);
  }

  return config;
};
