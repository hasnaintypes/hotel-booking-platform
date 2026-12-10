import type { BookingWithPayments } from "../../../database/repositories/bookings.repository";
import type { HotelRecord } from "../../../database/repositories/hotels.repository";
import { DEFAULT_BRANDING, formatDate, formatMoney, type Branding } from "../templates";

export type VoucherView = {
  branding: Branding;
  guestName: string;
  reference: string;
  hotelName: string;
  hotelAddress?: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guestCount: number;
  totalMinor: number;
  currency: string;
  issuedAt: string;
};

const nightsBetween = (checkIn: Date, checkOut: Date): number =>
  Math.max(1, Math.round((checkOut.getTime() - checkIn.getTime()) / 86_400_000));

/**
 * Builds the voucher from persisted snapshots only. Never re-quotes: the guest sees the same stay,
 * guest count and total that were frozen when the booking was created.
 */
export function buildVoucherView(
  { booking }: BookingWithPayments,
  hotel:
    Pick<HotelRecord, "name" | "addressLine1" | "addressLine2" | "city" | "country"> | undefined,
  now = new Date(),
): VoucherView {
  const address = [
    hotel?.addressLine1,
    hotel?.addressLine2,
    hotel ? `${hotel.city}, ${hotel.country}` : undefined,
  ]
    .filter(Boolean)
    .join(", ");

  return {
    branding: DEFAULT_BRANDING,
    guestName:
      [booking.guestFirstName, booking.guestLastName].filter(Boolean).join(" ").trim() || "Guest",
    reference: booking.publicReference,
    hotelName: hotel?.name ?? "Your hotel",
    ...(address ? { hotelAddress: address } : {}),
    checkIn: booking.checkIn.toISOString(),
    checkOut: booking.checkOut.toISOString(),
    nights: nightsBetween(booking.checkIn, booking.checkOut),
    guestCount: booking.adultCount + booking.childCount,
    totalMinor: booking.totalAmountMinor,
    currency: booking.currencyCode,
    issuedAt: now.toISOString(),
  };
}

export function renderVoucherHtml(view: VoucherView): string {
  const { branding } = view;
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f4f6f5;font-family:Arial,Helvetica,sans-serif;color:#17251f;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;">
      <tr>
        <td style="background:${branding.color};padding:24px;">
          <span style="color:#ffffff;font-size:12px;letter-spacing:2px;text-transform:uppercase;">Booking voucher</span>
          <div style="color:#ffffff;font-size:22px;font-weight:700;margin-top:6px;">${escape(view.hotelName)}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:24px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            ${row("Guest", view.guestName)}
            ${row("Reference", view.reference)}
            ${row("Stay", `${formatDate(view.checkIn)} – ${formatDate(view.checkOut)}`)}
            ${row("Nights", String(view.nights))}
            ${row("Guests", String(view.guestCount))}
            ${view.hotelAddress ? row("Address", view.hotelAddress) : ""}
            ${row("Total", formatMoney(view.totalMinor, view.currency))}
          </table>
          <p style="margin:24px 0 0;color:#5b6b64;font-size:12px;line-height:1.6;">
            Present this voucher at check-in. Issued ${formatDate(view.issuedAt)} by ${escape(branding.name)}.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

const row = (label: string, value: string): string =>
  `<tr><td style="padding:6px 0;color:#5b6b64;font-size:14px;">${escape(label)}</td>` +
  `<td style="padding:6px 0;color:#17251f;font-size:14px;text-align:right;font-weight:600;">${escape(value)}</td></tr>`;

const escape = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
