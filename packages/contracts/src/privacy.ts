import { z } from "zod";
import { isoDateTimeSchema, requestIdSchema, uuidSchema } from "./primitives";

/** The two data-subject requests an account holder can make. */
export const PRIVACY_REQUEST_KIND_VALUES = ["export", "deletion"] as const;

/** Lifecycle of a privacy request row; only `pending` rows count against the unique index. */
export const PRIVACY_REQUEST_STATUS_VALUES = ["pending", "completed", "failed"] as const;

export const privacyRequestKindSchema = z.enum(PRIVACY_REQUEST_KIND_VALUES);
export const privacyRequestStatusSchema = z.enum(PRIVACY_REQUEST_STATUS_VALUES);

export type PrivacyRequestKind = z.infer<typeof privacyRequestKindSchema>;
export type PrivacyRequestStatus = z.infer<typeof privacyRequestStatusSchema>;

/**
 * The job payload for `privacy.export` and `privacy.deletion`. The API records the request and
 * enqueues the job in one transaction; the worker re-reads the request row by id rather than
 * receiving any personal data through the queue.
 */
export const privacyJobPayloadSchema = z.strictObject({
  requestId: requestIdSchema.optional(),
  privacyRequestId: uuidSchema,
});

export type PrivacyJobPayload = z.infer<typeof privacyJobPayloadSchema>;

/** Common bookkeeping fields returned for either kind of request. */
export const privacyRequestSchema = z.object({
  id: uuidSchema,
  kind: privacyRequestKindSchema,
  status: privacyRequestStatusSchema,
  requestedAt: isoDateTimeSchema,
  completedAt: isoDateTimeSchema.nullable(),
  /** How long the API targets for the background worker to finish this request. */
  completionWindowHours: z.number().int().positive(),
});

export type PrivacyRequest = z.infer<typeof privacyRequestSchema>;

/**
 * `GET /api/v1/me/data-export`. `data` is the machine-readable export once the job has completed
 * and `null` while the request is still pending.
 */
export const dataExportResponseSchema = privacyRequestSchema.extend({
  kind: z.literal("export"),
  data: z.record(z.string(), z.unknown()).nullable(),
});

export type DataExportResponse = z.infer<typeof dataExportResponseSchema>;

/**
 * What an account deletion did. Financial records (bookings, payments, ledger entries) are
 * retained under a legal-hold exception; everything else is removed or anonymised in place.
 */
export const privacyDeletionSummarySchema = z.object({
  legalHoldApplied: z.literal(true),
  retained: z.object({
    bookings: z.number().int().nonnegative(),
    payments: z.number().int().nonnegative(),
    ledgerEntries: z.number().int().nonnegative(),
  }),
  anonymised: z.object({
    user: z.number().int().nonnegative(),
    sessions: z.number().int().nonnegative(),
    authTokens: z.number().int().nonnegative(),
    credentials: z.number().int().nonnegative(),
    oauthAccounts: z.number().int().nonnegative(),
    notificationPreferences: z.number().int().nonnegative(),
    memberships: z.number().int().nonnegative(),
    reviews: z.number().int().nonnegative(),
    emailSuppressions: z.number().int().nonnegative(),
    notificationDeliveries: z.number().int().nonnegative(),
    bookings: z.number().int().nonnegative(),
    hotels: z.number().int().nonnegative(),
    previousExportResultsCleared: z.number().int().nonnegative(),
  }),
});

export type PrivacyDeletionSummary = z.infer<typeof privacyDeletionSummarySchema>;

/**
 * `DELETE /api/v1/me`. `summary` is `null` while the deletion job is still pending and filled in
 * once the anonymisation transaction has committed.
 */
export const accountDeletionResponseSchema = privacyRequestSchema.extend({
  kind: z.literal("deletion"),
  summary: privacyDeletionSummarySchema.nullable(),
});

export type AccountDeletionResponse = z.infer<typeof accountDeletionResponseSchema>;
