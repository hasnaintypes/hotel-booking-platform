import { z } from "zod";
import { isoDateTimeSchema, requestIdSchema, uuidSchema } from "./primitives";

/**
 * Where an email sits in the consent model. Transactional mail is the result of something the
 * recipient did (a booking, a payment, a password reset) and is always sent. Marketing mail is
 * optional and is suppressed when the recipient has opted out or unsubscribed.
 */
export const NOTIFICATION_CATEGORY_VALUES = ["transactional", "marketing"] as const;

/** Delivery state for a queued message. A terminal row is never sent again. */
export const NOTIFICATION_DELIVERY_STATUS_VALUES = [
  "pending",
  "sent",
  "failed",
  "bounced",
  "suppressed",
] as const;

/** Every template the notification layer can render. */
export const NOTIFICATION_TEMPLATE_VALUES = [
  "booking_confirmation",
  "booking_cancelled",
  "payment_failed",
  "password_reset",
  "email_verification",
  "marketing",
] as const;

export const notificationCategorySchema = z.enum(NOTIFICATION_CATEGORY_VALUES);
export const notificationDeliveryStatusSchema = z.enum(NOTIFICATION_DELIVERY_STATUS_VALUES);
export const notificationTemplateSchema = z.enum(NOTIFICATION_TEMPLATE_VALUES);

export type NotificationCategory = z.infer<typeof notificationCategorySchema>;
export type NotificationDeliveryStatus = z.infer<typeof notificationDeliveryStatusSchema>;
export type NotificationTemplate = z.infer<typeof notificationTemplateSchema>;

/**
 * The job payload for `notifications.email`. It carries the message key (the duplicate-suppression
 * identity), the template and the locale; the handler re-reads the booking or user data it needs
 * rather than storing rendered HTML in the queue or the database.
 */
export const notificationEmailJobSchema = z.strictObject({
  requestId: requestIdSchema.optional(),
  messageKey: z.string().min(1).max(200),
  template: notificationTemplateSchema,
  recipient: z.email().max(254),
  locale: z.string().min(2).max(35).default("en"),
  category: notificationCategorySchema.default("transactional"),
  bookingId: uuidSchema.optional(),
  userId: uuidSchema.optional(),
  /** Non-persisted template inputs for mail with no row to re-read (reset/verification). */
  data: z.record(z.string(), z.unknown()).optional(),
});

export type NotificationEmailJob = z.infer<typeof notificationEmailJobSchema>;

/** `GET /api/v1/bookings/:id/voucher`. The token is minted into confirmation emails. */
export const voucherQuerySchema = z.object({
  token: z.string().min(1).max(512),
  format: z.enum(["html", "pdf"]).default("pdf"),
});

export type VoucherQuery = z.infer<typeof voucherQuerySchema>;

/** `GET/PATCH /api/v1/notifications/preferences` for the signed-in recipient. */
export const notificationPreferencesSchema = z.object({
  marketingOptIn: z.boolean(),
  unsubscribedAt: isoDateTimeSchema.nullable(),
  updatedAt: isoDateTimeSchema,
});

export const updateNotificationPreferencesSchema = z.object({
  marketingOptIn: z.boolean(),
});

export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export type UpdateNotificationPreferences = z.infer<typeof updateNotificationPreferencesSchema>;

/** `POST /api/v1/notifications/unsubscribe` with the token from a marketing email. */
export const unsubscribeRequestSchema = z.object({
  token: z.string().min(1).max(512),
});

export const unsubscribeResponseSchema = z.object({
  unsubscribed: z.literal(true),
});

export type UnsubscribeRequest = z.infer<typeof unsubscribeRequestSchema>;
export type UnsubscribeResponse = z.infer<typeof unsubscribeResponseSchema>;

/**
 * The provider webhook is deliberately loose: it stores only what the bounce handler reads and
 * keeps provider-specific fields so the inbox row remains a faithful record.
 */
export const emailProviderEventSchema = z.looseObject({
  id: z.string(),
  type: z.string(),
  data: z.looseObject({
    email_id: z.string().optional(),
    recipient: z.string().optional(),
    to: z.array(z.string()).optional(),
    bounce: z
      .looseObject({
        type: z.string().optional(),
        message: z.string().optional(),
      })
      .optional(),
  }),
});

export const emailProviderWebhookAckSchema = z.object({
  received: z.literal(true),
  duplicate: z.boolean(),
});

export type EmailProviderEvent = z.infer<typeof emailProviderEventSchema>;
export type EmailProviderWebhookAck = z.infer<typeof emailProviderWebhookAckSchema>;
