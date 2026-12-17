/** Shared types and formatting for every rendered email. */

export type Branding = {
  name: string;
  /** Hex colour used for the header and call-to-action buttons. */
  color: string;
  logoUrl?: string;
  supportEmail: string;
  websiteUrl?: string;
};

export const DEFAULT_BRANDING: Branding = {
  name: "Hotel Booking Platform",
  color: "#1f4d3a",
  supportEmail: "support@example.test",
  websiteUrl: "http://localhost:5174",
};

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
};

export type ConfirmationEmailView = {
  branding?: Branding;
  locale?: string;
  guestName: string;
  reference: string;
  hotelName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guestCount: number;
  totalMinor: number;
  currency: string;
  voucherUrl?: string;
};

export type CancelledEmailView = {
  branding?: Branding;
  locale?: string;
  guestName: string;
  reference: string;
  hotelName: string;
  checkIn: string;
  checkOut: string;
  refundMinor: number;
  currency: string;
  reason?: string;
};

export type PaymentFailedEmailView = {
  branding?: Branding;
  locale?: string;
  guestName: string;
  reference: string;
  hotelName: string;
  amountMinor: number;
  currency: string;
  reason?: string;
  retryUrl?: string;
};

export type PasswordResetEmailView = {
  branding?: Branding;
  locale?: string;
  name: string;
  resetUrl: string;
  expiresMinutes: number;
};

export type VerificationEmailView = {
  branding?: Branding;
  locale?: string;
  name: string;
  verifyUrl: string;
  expiresMinutes: number;
};

export type MarketingEmailView = {
  branding?: Branding;
  locale?: string;
  name: string;
  subject: string;
  heading: string;
  body: string;
  unsubscribeUrl: string;
};

/** `2026-03-14T00:00:00.000Z` and `2026-03-14` both render as `14 Mar 2026`. */
export function formatDate(value: string): string {
  const date = value.length === 10 ? new Date(`${value}T00:00:00.000Z`) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function formatMoney(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(amountMinor / 100);
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function guestName(
  first: string | null | undefined,
  last: string | null | undefined,
): string {
  const name = [first, last].filter(Boolean).join(" ").trim();
  return name || "guest";
}
