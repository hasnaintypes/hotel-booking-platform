import { resolveLocale, t } from "./catalogue";
import { renderLayout } from "./layout";
import {
  DEFAULT_BRANDING,
  formatDate,
  formatMoney,
  type CancelledEmailView,
  type ConfirmationEmailView,
  type MarketingEmailView,
  type PasswordResetEmailView,
  type PaymentFailedEmailView,
  type RenderedEmail,
  type VerificationEmailView,
} from "./types";

const guestCountLabel = (count: number): string => `${count} ${count === 1 ? "guest" : "guests"}`;

export function renderBookingConfirmation(view: ConfirmationEmailView): RenderedEmail {
  const locale = resolveLocale(view.locale);
  const branding = view.branding ?? DEFAULT_BRANDING;
  return renderLayout({
    branding,
    locale,
    subject: t(locale, "confirmation.subject", { reference: view.reference }),
    heading: t(locale, "confirmation.heading"),
    intro: t(locale, "confirmation.intro", {
      name: view.guestName,
      hotel: view.hotelName,
    }),
    rows: [
      { label: t(locale, "confirmation.reference"), value: view.reference },
      {
        label: t(locale, "confirmation.stay"),
        value: `${formatDate(view.checkIn)} – ${formatDate(view.checkOut)} (${view.nights} ${view.nights === 1 ? "night" : "nights"})`,
      },
      { label: t(locale, "confirmation.guests"), value: guestCountLabel(view.guestCount) },
      {
        label: t(locale, "confirmation.total"),
        value: formatMoney(view.totalMinor, view.currency),
      },
    ],
    ...(view.voucherUrl
      ? {
          button: {
            label: t(locale, "confirmation.voucherCta"),
            url: view.voucherUrl,
          },
        }
      : {}),
    notes: [t(locale, "confirmation.voucher"), t(locale, "confirmation.outro")],
  });
}

export function renderBookingCancelled(view: CancelledEmailView): RenderedEmail {
  const locale = resolveLocale(view.locale);
  const branding = view.branding ?? DEFAULT_BRANDING;
  const refund =
    view.refundMinor > 0
      ? formatMoney(view.refundMinor, view.currency)
      : t(locale, "cancelled.refundNone");
  return renderLayout({
    branding,
    locale,
    subject: t(locale, "cancelled.subject", { reference: view.reference }),
    heading: t(locale, "cancelled.heading"),
    intro: t(locale, "cancelled.intro", {
      name: view.guestName,
      reference: view.reference,
      hotel: view.hotelName,
    }),
    rows: [
      { label: t(locale, "confirmation.reference"), value: view.reference },
      {
        label: t(locale, "confirmation.stay"),
        value: `${formatDate(view.checkIn)} – ${formatDate(view.checkOut)}`,
      },
      { label: t(locale, "cancelled.refund"), value: refund },
    ],
    ...(view.reason ? { paragraphs: [`"${view.reason}"`] } : {}),
    notes: [t(locale, "cancelled.outro")],
  });
}

export function renderPaymentFailed(view: PaymentFailedEmailView): RenderedEmail {
  const locale = resolveLocale(view.locale);
  const branding = view.branding ?? DEFAULT_BRANDING;
  return renderLayout({
    branding,
    locale,
    subject: t(locale, "paymentFailed.subject", { reference: view.reference }),
    heading: t(locale, "paymentFailed.heading"),
    intro: t(locale, "paymentFailed.intro", {
      name: view.guestName,
      reference: view.reference,
      hotel: view.hotelName,
    }),
    rows: [
      { label: t(locale, "confirmation.reference"), value: view.reference },
      {
        label: t(locale, "paymentFailed.amount"),
        value: formatMoney(view.amountMinor, view.currency),
      },
      ...(view.reason ? [{ label: t(locale, "paymentFailed.reason"), value: view.reason }] : []),
    ],
    ...(view.retryUrl
      ? {
          button: {
            label: t(locale, "paymentFailed.cta"),
            url: view.retryUrl,
          },
        }
      : {}),
    notes: [t(locale, "paymentFailed.retry")],
  });
}

export function renderPasswordReset(view: PasswordResetEmailView): RenderedEmail {
  const locale = resolveLocale(view.locale);
  const branding = view.branding ?? DEFAULT_BRANDING;
  return renderLayout({
    branding,
    locale,
    subject: t(locale, "passwordReset.subject", { brand: branding.name }),
    heading: t(locale, "passwordReset.heading"),
    intro: t(locale, "passwordReset.intro", { name: view.name }),
    button: { label: t(locale, "passwordReset.cta"), url: view.resetUrl },
    notes: [
      t(locale, "passwordReset.expires", { minutes: view.expiresMinutes }),
      t(locale, "passwordReset.ignore"),
    ],
  });
}

export function renderEmailVerification(view: VerificationEmailView): RenderedEmail {
  const locale = resolveLocale(view.locale);
  const branding = view.branding ?? DEFAULT_BRANDING;
  return renderLayout({
    branding,
    locale,
    subject: t(locale, "verification.subject", { brand: branding.name }),
    heading: t(locale, "verification.heading"),
    intro: t(locale, "verification.intro", { name: view.name }),
    button: { label: t(locale, "verification.cta"), url: view.verifyUrl },
    notes: [
      t(locale, "verification.expires", { minutes: view.expiresMinutes }),
      t(locale, "verification.ignore"),
    ],
  });
}

export function renderMarketing(view: MarketingEmailView): RenderedEmail {
  const locale = resolveLocale(view.locale);
  const branding = view.branding ?? DEFAULT_BRANDING;
  return renderLayout({
    branding,
    locale,
    subject: t(locale, "marketing.subject", { subject: view.subject }),
    heading: t(locale, "marketing.heading", { heading: view.heading }),
    intro: view.body,
    button: { label: t(locale, "marketing.unsubscribe"), url: view.unsubscribeUrl },
    notes: [t(locale, "marketing.reason", { brand: branding.name })],
  });
}

export { DEFAULT_BRANDING };
export * from "./types";
export { resolveLocale, supportedLocales } from "./catalogue";
