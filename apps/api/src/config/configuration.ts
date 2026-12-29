const stripTrailingSlash = (value?: string) => (value ? value.replace(/\/$/, "") : value);

export const configuration = () => {
  const port = parseInt(process.env.PORT || "5001", 10);

  const nodeEnv = process.env.NODE_ENV || "development";
  const isProduction = nodeEnv === "production";
  const cookieSecure =
    process.env.SESSION_COOKIE_SECURE === undefined
      ? isProduction
      : process.env.SESSION_COOKIE_SECURE === "true";
  const cookieSameSite = (process.env.SESSION_COOKIE_SAME_SITE ??
    (isProduction ? "none" : "lax")) as "lax" | "strict" | "none";

  return {
    nodeEnv,
    // Attached to traces and error reports so a deployment can be identified. Operators set this
    // to the git tag or image tag they deployed.
    release: process.env.APP_RELEASE ?? "development",
    sentry: {
      // Error tracking is off unless a DSN is configured.
      dsn: process.env.SENTRY_DSN,
    },
    logging: {
      level:
        process.env.LOG_LEVEL ??
        (nodeEnv === "production" ? "info" : nodeEnv === "test" ? "silent" : "debug"),
      format: (process.env.LOG_FORMAT ?? (nodeEnv === "development" ? "pretty" : "json")) as
        "json" | "pretty",
      service: "hotel-booking-api",
      environment: nodeEnv,
    },
    port,
    // Reverse-proxy hops in front of the API. 0 means it is exposed directly; the local compose
    // stack sets 1 (the published port), and a typical PaaS has one load balancer.
    trustProxy: parseInt(process.env.TRUST_PROXY || "1", 10),
    // Set to the shared parent domain (for example `.example.com`) when the web app and API live on
    // sibling subdomains, so the session cookie is first-party instead of cross-site.
    cookieDomain: process.env.COOKIE_DOMAIN || undefined,
    metrics: {
      // When set, `/metrics` requires `Authorization: Bearer <token>`. In production an unset token
      // disables the endpoint entirely.
      token: process.env.METRICS_TOKEN,
    },
    apiDocs: {
      // On outside production; in production only when ENABLE_API_DOCS=true (and then admin-only).
      enabled:
        process.env.ENABLE_API_DOCS !== undefined
          ? process.env.ENABLE_API_DOCS === "true"
          : nodeEnv !== "production",
    },
    frontendUrl: stripTrailingSlash(process.env.FRONTEND_URL) || "http://localhost:5174",
    adminUrl: stripTrailingSlash(process.env.ADMIN_URL) || "http://localhost:5175",
    backendUrl: stripTrailingSlash(process.env.BACKEND_URL) || `http://localhost:${port}`,
    database: {
      url: process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/hotel_booking",
      maxConnections: parseInt(process.env.DATABASE_POOL_MAX || "10", 10),
      statementTimeoutMs: parseInt(process.env.DATABASE_STATEMENT_TIMEOUT_MS || "5000", 10),
      idleInTransactionTimeoutMs: parseInt(
        process.env.DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS || "10000",
        10,
      ),
      lockTimeoutMs: parseInt(process.env.DATABASE_LOCK_TIMEOUT_MS || "3000", 10),
    },
    jwt: {
      // Used only to sign the short-lived OAuth state token; sessions are opaque database rows.
      secret: process.env.JWT_SECRET_KEY,
    },
    session: {
      cookieName: process.env.SESSION_COOKIE_NAME || "session_id",
      cookieDomain: process.env.COOKIE_DOMAIN || undefined,
      cookieSecure,
      cookieSameSite,
      idleTimeoutMinutes: parseInt(process.env.SESSION_IDLE_TIMEOUT_MINUTES || "30", 10),
      absoluteTimeoutHours: parseInt(process.env.SESSION_ABSOLUTE_TIMEOUT_HOURS || "168", 10),
      passwordResetTtlMinutes: parseInt(process.env.PASSWORD_RESET_TTL_MINUTES || "45", 10),
      emailVerificationTtlHours: parseInt(process.env.EMAIL_VERIFICATION_TTL_HOURS || "24", 10),
    },
    google: {
      clientId: process.env.GOOGLE_ID,
      clientSecret: process.env.GOOGLE_SECRET,
    },
    cloudinary: {
      cloudName: process.env.CLOUDINARY_CLOUD_NAME,
      apiKey: process.env.CLOUDINARY_API_KEY,
      apiSecret: process.env.CLOUDINARY_API_SECRET,
      // Keeps each environment's uploads apart so test images never mix with production ones.
      folder: process.env.CLOUDINARY_FOLDER || `hotel-booking/${nodeEnv}`,
      tags: ["hotel-booking", nodeEnv],
    },
    stripe: {
      apiKey: process.env.STRIPE_API_KEY,
      // Optional override for the Stripe API origin, used by the Playwright suite to point the
      // SDK at the repo-local mock. Refused when NODE_ENV=production.
      apiBase: process.env.STRIPE_API_BASE,
      // Signing secret for the `/webhooks/stripe` endpoint (whsec_...). Required so the endpoint
      // can never run without signature verification.
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
      // Reject signatures whose timestamp is older than this; Stripe retries with a fresh
      // signature, so a tight window is safe and blocks replayed payloads.
      webhookToleranceSeconds: parseInt(process.env.STRIPE_WEBHOOK_TOLERANCE_SECONDS || "300", 10),
      // Consecutive processing failures for one event before an alert-level log line.
      webhookFailureAlertThreshold: parseInt(
        process.env.STRIPE_WEBHOOK_FAILURE_ALERT_THRESHOLD || "5",
        10,
      ),
    },
    mail: {
      // `sandbox` records messages in memory and never contacts a provider. A production
      // deployment must configure a real transport; env validation refuses a sandbox there.
      transport: (process.env.MAIL_TRANSPORT ??
        (nodeEnv === "production" ? "resend" : "sandbox")) as "sandbox" | "smtp" | "resend",
      from: process.env.MAIL_FROM || "Hotel Booking Platform <no-reply@example.test>",
      replyTo: process.env.MAIL_REPLY_TO || undefined,
      locale: process.env.MAIL_LOCALE || "en",
      smtp: {
        host: process.env.SMTP_HOST,
        port: parseInt(process.env.SMTP_PORT || "1025", 10),
        secure: process.env.SMTP_SECURE === "true",
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
      resend: {
        apiKey: process.env.RESEND_API_KEY,
      },
      // Shared HMAC secret for `POST /webhooks/email/:provider`. When unset the endpoint refuses
      // requests with 503 instead of accepting an unverified event.
      webhookSecret: process.env.EMAIL_WEBHOOK_SECRET,
      retryLimit: parseInt(process.env.NOTIFICATION_RETRY_LIMIT || "5", 10),
      retryDelaySeconds: parseInt(process.env.NOTIFICATION_RETRY_DELAY_SECONDS || "30", 10),
    },
    voucher: {
      // Development falls back to a fixed local secret so the compose stack works out of the box;
      // production requires an explicit secret (env.validation.ts).
      signingSecret:
        process.env.VOUCHER_SIGNING_SECRET ??
        (nodeEnv === "production" ? undefined : "development-voucher-signing-secret"),
      ttlMinutes: parseInt(process.env.VOUCHER_TTL_MINUTES || "10080", 10),
    },
    unsubscribe: {
      signingSecret:
        process.env.UNSUBSCRIBE_SIGNING_SECRET ??
        (nodeEnv === "production" ? undefined : "development-unsubscribe-signing-secret"),
      ttlDays: parseInt(process.env.UNSUBSCRIBE_TTL_DAYS || "365", 10),
    },
    auth: {
      // Failed sign-ins per account before it is locked for 15 minutes.
      maxFailedLogins: parseInt(process.env.AUTH_MAX_FAILED_LOGINS || "5", 10),
    },
    privacy: {
      // Target window for the background worker to complete a data export or account deletion.
      completionWindowHours: parseInt(process.env.PRIVACY_REQUEST_COMPLETION_HOURS || "24", 10),
    },
    booking: {
      maxNights: parseInt(process.env.BOOKING_MAX_NIGHTS || "30", 10),
    },
    suppliers: {
      // JSON map of key id to base64 32-byte key for AES-256-GCM credentials. Production requires
      // explicit keys and an active key id; local development uses a fixed fallback key.
      credentialKeys: process.env.SUPPLIER_CREDENTIAL_KEYS,
      activeCredentialKeyId: process.env.SUPPLIER_CREDENTIAL_ACTIVE_KEY_ID,
      // How long an engaged kill switch is cached for the mutation fast path. Allowed states are
      // still verified against PostgreSQL before a new supplier mutation.
      killSwitchCacheTtlMs: parseInt(process.env.SUPPLIER_KILL_SWITCH_CACHE_TTL_MS || "5000", 10),
    },
    inventory: {
      // How long a frozen quote can be booked before the guest must request a new one.
      offerTtlMinutes: parseInt(process.env.OFFER_TTL_MINUTES || "15", 10),
      // How old an active quote may be before booking re-checks it with the provider.
      quoteRecheckThresholdSeconds: parseInt(
        process.env.QUOTE_RECHECK_THRESHOLD_SECONDS || "300",
        10,
      ),
      // Per-call deadline for a supplier checkRate before the quote API answers 502.
      quoteCheckTimeoutMs: parseInt(process.env.QUOTE_CHECK_TIMEOUT_MS || "10000", 10),
    },
    search: {
      // Concurrent supplier fan-out budgets. A per-supplier deadline is always capped by the
      // global deadline so one hanging supplier cannot hold the whole search response.
      perSupplierBudgetMs: parseInt(process.env.SEARCH_PER_SUPPLIER_BUDGET_MS || "4000", 10),
      globalBudgetMs: parseInt(process.env.SEARCH_GLOBAL_BUDGET_MS || "6000", 10),
      maxSuppliers: parseInt(process.env.SEARCH_MAX_SUPPLIERS || "10", 10),
      maxHotels: parseInt(process.env.SEARCH_MAX_HOTELS || "20", 10),
      // In-memory assembled-result cache keyed by user + stay query. 0 disables caching.
      cacheTtlMs: parseInt(process.env.SEARCH_CACHE_TTL_MS || "30000", 10),
      cacheMaxEntries: parseInt(process.env.SEARCH_CACHE_MAX_ENTRIES || "200", 10),
    },
    payment: {
      // Lease held while a capture/refund/creation provider call is in flight.
      claimTimeoutMs: parseInt(process.env.PAYMENT_CLAIM_TIMEOUT_MS || "30000", 10),
    },
    idempotency: {
      // How long a stored response can be replayed before the key expires.
      ttlHours: parseInt(process.env.IDEMPOTENCY_TTL_HOURS || "48", 10),
      // Lease held by an in-flight request; a crash releases it after this long.
      lockTimeoutMs: parseInt(process.env.IDEMPOTENCY_LOCK_TIMEOUT_MS || "30000", 10),
    },
    jobs: {
      workerEnabled: process.env.RUN_WORKER === "true",
      schema: process.env.PGBOSS_SCHEMA || "pgboss",
      outboxPollIntervalMs: parseInt(process.env.JOB_OUTBOX_POLL_MS || "1000", 10),
      outboxBatchSize: parseInt(process.env.JOB_OUTBOX_BATCH_SIZE || "25", 10),
      outboxMaxAttempts: parseInt(process.env.JOB_OUTBOX_MAX_ATTEMPTS || "10", 10),
      outboxRetryDelayMs: parseInt(process.env.JOB_OUTBOX_RETRY_DELAY_MS || "5000", 10),
      outboxRetryDelayMaxMs: parseInt(process.env.JOB_OUTBOX_RETRY_DELAY_MAX_MS || "300000", 10),
      outboxLockTimeoutMs: parseInt(process.env.JOB_OUTBOX_LOCK_TIMEOUT_MS || "60000", 10),
      retryLimit: parseInt(process.env.JOB_RETRY_LIMIT || "3", 10),
      retryDelaySeconds: parseInt(process.env.JOB_RETRY_DELAY_SECONDS || "5", 10),
      retryDelayMaxSeconds: parseInt(process.env.JOB_RETRY_DELAY_MAX_SECONDS || "300", 10),
      expireInSeconds: parseInt(process.env.JOB_EXPIRE_SECONDS || "900", 10),
      deleteAfterSeconds: parseInt(process.env.JOB_DELETE_AFTER_SECONDS || "604800", 10),
      localConcurrency: parseInt(process.env.JOB_LOCAL_CONCURRENCY || "5", 10),
      pollingIntervalSeconds: parseInt(process.env.JOB_POLL_INTERVAL_SECONDS || "2", 10),
      deadLetterSuffix: process.env.JOB_DEAD_LETTER_SUFFIX || ".dead-letter",
      shutdownTimeoutMs: parseInt(process.env.JOB_SHUTDOWN_TIMEOUT_MS || "30000", 10),
      retentionDays: parseInt(process.env.JOB_RETENTION_DAYS || "30", 10),
      paymentHoldMinutes: parseInt(process.env.JOB_PAYMENT_HOLD_MINUTES || "30", 10),
      // A stuck booking is retried once it has been in its state for this long. Authorized and
      // confirming book work that should take seconds; cancelling waits longer for a refund.
      authorizedStaleMinutes: parseInt(process.env.JOB_AUTHORIZED_STALE_MINUTES || "15", 10),
      confirmingStaleMinutes: parseInt(process.env.JOB_CONFIRMING_STALE_MINUTES || "15", 10),
      cancellingStaleMinutes: parseInt(process.env.JOB_CANCELLING_STALE_MINUTES || "60", 10),
      sweepBatchSize: parseInt(process.env.JOB_SWEEP_BATCH_SIZE || "100", 10),
      // Stripe comparison window and how long a local attempt may exist without a provider id.
      reconcileLookbackHours: parseInt(process.env.JOB_RECONCILE_LOOKBACK_HOURS || "48", 10),
      reconcileBatchSize: parseInt(process.env.JOB_RECONCILE_BATCH_SIZE || "200", 10),
      missingProviderGraceMinutes: parseInt(
        process.env.JOB_MISSING_PROVIDER_GRACE_MINUTES || "60",
        10,
      ),
      // Nightly ledger audit over recent bookings.
      ledgerLookbackDays: parseInt(process.env.JOB_LEDGER_LOOKBACK_DAYS || "30", 10),
      ledgerBatchSize: parseInt(process.env.JOB_LEDGER_BATCH_SIZE || "1000", 10),
      // Supplier effect reconciliation: unknown outcomes plus pending rows older than the threshold.
      supplierReconcileStaleMinutes: parseInt(
        process.env.JOB_SUPPLIER_RECONCILE_STALE_MINUTES || "10",
        10,
      ),
      supplierReconcileBatchSize: parseInt(
        process.env.JOB_SUPPLIER_RECONCILE_BATCH_SIZE || "100",
        10,
      ),
      supplierReconcileTimeoutMs: parseInt(
        process.env.JOB_SUPPLIER_RECONCILE_TIMEOUT_MS || "10000",
        10,
      ),
      schedules: {
        expiry: process.env.JOB_EXPIRY_CRON || "*/5 * * * *",
        reconcile: process.env.JOB_RECONCILE_CRON || "*/15 * * * *",
        sweep: process.env.JOB_SWEEP_CRON || "*/10 * * * *",
        ledger: process.env.JOB_LEDGER_CRON || "0 3 * * *",
        cleanup: process.env.JOB_CLEANUP_CRON || "0 * * * *",
        supplierReconcile: process.env.JOB_SUPPLIER_RECONCILE_CRON || "*/5 * * * *",
      },
    },
    ai: {
      enabled: process.env.AI_ASSIST_ENABLED === "true",
      groqApiKey: process.env.GROQ_API_KEY,
      groqModel: process.env.GROQ_MODEL,
      openaiApiKey: process.env.OPENAI_API_KEY,
      openaiModel: process.env.OPENAI_MODEL,
      openrouterApiKey: process.env.OPENROUTER_API_KEY,
      openrouterModel: process.env.OPENROUTER_MODEL,
      // Per user. Counters are in memory, so they reset when the server restarts.
      dailyQuota: parseInt(process.env.AI_DAILY_QUOTA || "20", 10),
      perMinuteLimit: parseInt(process.env.AI_PER_MINUTE_LIMIT || "5", 10),
      // One deadline for the whole request, however many providers are tried.
      deadlineMs: parseInt(process.env.AI_REQUEST_DEADLINE_MS || "30000", 10),
    },
  };
};

export type AppConfig = ReturnType<typeof configuration>;
