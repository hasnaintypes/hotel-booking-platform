/**
 * Every user-visible string in the email templates. `en` is the only shipped locale; adding a
 * locale means adding a catalogue with the same keys, and an unknown locale falls back to English
 * instead of rendering raw keys.
 */
export const supportedLocales = ["en"] as const;
export type NotificationLocale = (typeof supportedLocales)[number];

export type MessageKey = keyof (typeof catalogues)["en"];

const en = {
  "layout.footer": "This message was sent by {brand}. Please do not reply to this address.",
  "layout.support": "Need help? Contact {email}.",

  "confirmation.subject": "Booking {reference} is confirmed",
  "confirmation.heading": "Your stay is confirmed",
  "confirmation.intro": "Thank you, {name}. Your booking at {hotel} is confirmed.",
  "confirmation.reference": "Booking reference",
  "confirmation.stay": "Stay",
  "confirmation.guests": "Guests",
  "confirmation.total": "Total",
  "confirmation.voucher": "Your voucher is attached to this email and is also available online.",
  "confirmation.voucherCta": "View your voucher",
  "confirmation.outro": "We look forward to welcoming you.",

  "cancelled.subject": "Booking {reference} has been cancelled",
  "cancelled.heading": "Booking cancelled",
  "cancelled.intro": "Hello {name}. Booking {reference} at {hotel} has been cancelled.",
  "cancelled.refund": "Refund",
  "cancelled.refundNone": "No refund is due under the cancellation policy for this booking.",
  "cancelled.outro": "If this was unexpected, contact us and we will investigate.",

  "paymentFailed.subject": "Payment failed for booking {reference}",
  "paymentFailed.heading": "We could not take your payment",
  "paymentFailed.intro":
    "Hello {name}. The payment for booking {reference} at {hotel} did not go through.",
  "paymentFailed.reason": "Reason",
  "paymentFailed.amount": "Amount",
  "paymentFailed.retry":
    "Your booking is still on hold. Retry the payment from your booking page before the hold expires.",
  "paymentFailed.cta": "Retry payment",

  "passwordReset.subject": "Reset your {brand} password",
  "passwordReset.heading": "Reset your password",
  "passwordReset.intro": "Hello {name}. Use the button below to choose a new password.",
  "passwordReset.expires": "This link expires in {minutes} minutes.",
  "passwordReset.cta": "Reset password",
  "passwordReset.ignore":
    "If you did not request a password reset, you can ignore this email; your password has not changed.",

  "verification.subject": "Verify your {brand} email address",
  "verification.heading": "Verify your email",
  "verification.intro": "Hello {name}. Confirm this address to finish setting up your account.",
  "verification.expires": "This link expires in {minutes} minutes.",
  "verification.cta": "Verify email",
  "verification.ignore": "If you did not create an account, you can ignore this email.",

  "marketing.subject": "{subject}",
  "marketing.heading": "{heading}",
  "marketing.unsubscribe": "Unsubscribe from marketing email",
  "marketing.reason":
    "You are receiving this because you opted in to marketing email from {brand}.",
} as const;

const catalogues = { en } as const;

export const DEFAULT_LOCALE: NotificationLocale = "en";

/** Accepts a regional tag such as `en-GB` when the base language is shipped. */
export function resolveLocale(locale: string | undefined): NotificationLocale {
  const base = (locale ?? "").toLowerCase().split("-")[0];
  return (supportedLocales as readonly string[]).includes(base)
    ? (base as NotificationLocale)
    : DEFAULT_LOCALE;
}

export function t(
  locale: NotificationLocale,
  key: MessageKey,
  vars: Record<string, string | number> = {},
): string {
  const template: string = catalogues[locale]?.[key] ?? catalogues[DEFAULT_LOCALE][key];
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}
