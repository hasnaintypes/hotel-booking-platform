import { describe, expect, it } from "vitest";
import {
  renderBookingCancelled,
  renderBookingConfirmation,
  renderEmailVerification,
  renderMarketing,
  renderPasswordReset,
  renderPaymentFailed,
  resolveLocale,
} from "./index";
import { renderVoucherHtml, type VoucherView } from "../voucher/voucher-view";

const checkIn = "2026-03-14T15:00:00.000Z";
const checkOut = "2026-03-17T11:00:00.000Z";

/**
 * The templates are the user-visible contract: these snapshots fail when copy, layout or the
 * escaping of guest-supplied values changes, so a content edit is a deliberate diff.
 */
describe("email templates", () => {
  it("renders the booking confirmation with the signed voucher link", () => {
    const email = renderBookingConfirmation({
      guestName: "Grace Hopper",
      reference: "HB-2026-0001",
      hotelName: "Harbour House",
      checkIn,
      checkOut,
      nights: 3,
      guestCount: 2,
      totalMinor: 42_000,
      currency: "GBP",
      voucherUrl: "https://api.example.test/api/v1/bookings/abc/voucher?token=signed",
    });

    expect(email).toMatchSnapshot();
  });

  it("renders a cancelled booking with a refund and the cancellation reason", () => {
    const email = renderBookingCancelled({
      guestName: "Grace Hopper",
      reference: "HB-2026-0002",
      hotelName: "Harbour House",
      checkIn,
      checkOut,
      refundMinor: 10_000,
      currency: "GBP",
      reason: "Plans changed",
    });

    expect(email).toMatchSnapshot();
  });

  it("renders a cancellation with no refund due", () => {
    const email = renderBookingCancelled({
      guestName: "Grace Hopper",
      reference: "HB-2026-0003",
      hotelName: "Harbour House",
      checkIn,
      checkOut,
      refundMinor: 0,
      currency: "GBP",
    });

    expect(email.subject).toContain("HB-2026-0003");
    expect(email.text).toContain("No refund is due");
  });

  it("renders a payment failure with the retry link", () => {
    const email = renderPaymentFailed({
      guestName: "Grace Hopper",
      reference: "HB-2026-0004",
      hotelName: "Harbour House",
      amountMinor: 42_000,
      currency: "GBP",
      reason: "Card declined",
      retryUrl: "https://app.example.test/bookings/HB-2026-0004",
    });

    expect(email).toMatchSnapshot();
  });

  it("renders the password reset", () => {
    const email = renderPasswordReset({
      name: "Grace",
      resetUrl: "https://app.example.test/reset?token=abc",
      expiresMinutes: 30,
    });

    expect(email).toMatchSnapshot();
  });

  it("renders the email verification", () => {
    const email = renderEmailVerification({
      name: "Grace",
      verifyUrl: "https://app.example.test/verify?token=abc",
      expiresMinutes: 60,
    });

    expect(email).toMatchSnapshot();
  });

  it("renders marketing with a working unsubscribe button", () => {
    const email = renderMarketing({
      name: "Grace",
      subject: "Spring escapes",
      heading: "Book a spring escape",
      body: "Rooms from £99 a night.",
      unsubscribeUrl: "https://app.example.test/unsubscribe?token=abc",
    });

    expect(email).toMatchSnapshot();
    expect(email.html).toContain("https://app.example.test/unsubscribe?token=abc");
  });

  it("escapes guest-supplied values instead of emitting markup", () => {
    const email = renderBookingConfirmation({
      guestName: "<script>alert(1)</script>",
      reference: "HB-2026-0005",
      hotelName: 'Harbour "House"',
      checkIn,
      checkOut,
      nights: 1,
      guestCount: 1,
      totalMinor: 1_000,
      currency: "GBP",
    });

    expect(email.html).not.toContain("<script>alert(1)</script>");
    expect(email.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(email.html).toContain("Harbour &quot;House&quot;");
  });

  it("falls back to English for unknown or regional locales", () => {
    expect(resolveLocale(undefined)).toBe("en");
    expect(resolveLocale("fr")).toBe("en");
    expect(resolveLocale("en-GB")).toBe("en");
    expect(resolveLocale("EN")).toBe("en");
  });
});

describe("voucher view", () => {
  const view: VoucherView = {
    branding: {
      name: "Hotel Booking Platform",
      color: "#1f4d3a",
      supportEmail: "support@example.test",
    },
    guestName: "Grace Hopper",
    reference: "HB-2026-0006",
    hotelName: "Harbour House",
    hotelAddress: "1 Quay Street, Bristol, United Kingdom",
    checkIn,
    checkOut,
    nights: 3,
    guestCount: 2,
    totalMinor: 42_000,
    currency: "GBP",
    issuedAt: "2026-02-01T10:00:00.000Z",
  };

  it("renders the HTML voucher from the persisted snapshot", () => {
    const html = renderVoucherHtml(view);
    expect(html).toMatchSnapshot();
    expect(html).toContain(view.reference);
  });

  it("escapes every voucher field", () => {
    const html = renderVoucherHtml({ ...view, guestName: "<b>Grace</b>" });
    expect(html).not.toContain("<b>Grace</b>");
    expect(html).toContain("&lt;b&gt;Grace&lt;/b&gt;");
  });
});
