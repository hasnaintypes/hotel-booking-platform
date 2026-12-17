import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { formatDate, formatMoney } from "../templates";
import type { VoucherView } from "./voucher-view";

/** Pure-JS PDF built from the same view model as the HTML voucher. */
export async function renderVoucherPdf(view: VoucherView): Promise<Buffer> {
  const document = await PDFDocument.create();
  document.setTitle(`Booking voucher ${view.reference}`);
  document.setAuthor(view.branding.name);

  const page = document.addPage([595.28, 841.89]); // A4 portrait
  const font = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const margin = 56;
  let y = page.getHeight() - margin;

  page.drawText("BOOKING VOUCHER", {
    x: margin,
    y,
    size: 10,
    font: bold,
    color: rgb(0.36, 0.42, 0.39),
  });
  y -= 26;
  page.drawText(ascii(view.hotelName), {
    x: margin,
    y,
    size: 20,
    font: bold,
    color: rgb(0.09, 0.15, 0.12),
  });
  y -= 36;

  const rows: Array<[string, string]> = [
    ["Guest", view.guestName],
    ["Reference", view.reference],
    ["Stay", `${formatDate(view.checkIn)} - ${formatDate(view.checkOut)}`],
    ["Nights", String(view.nights)],
    ["Guests", String(view.guestCount)],
    ...(view.hotelAddress ? ([["Address", view.hotelAddress]] as Array<[string, string]>) : []),
    ["Total", formatMoney(view.totalMinor, view.currency)],
  ];

  for (const [label, value] of rows) {
    page.drawText(ascii(label), {
      x: margin,
      y,
      size: 11,
      font,
      color: rgb(0.36, 0.42, 0.39),
    });
    page.drawText(ascii(value), {
      x: margin + 140,
      y,
      size: 11,
      font: bold,
      color: rgb(0.09, 0.15, 0.12),
    });
    y -= 22;
  }

  y -= 18;
  page.drawText(
    ascii(
      `Present this voucher at check-in. Issued ${formatDate(view.issuedAt)} by ${view.branding.name}.`,
    ),
    {
      x: margin,
      y,
      size: 9,
      font,
      color: rgb(0.36, 0.42, 0.39),
    },
  );

  const bytes = await document.save();
  return Buffer.from(bytes);
}

/** Standard PDF fonts are WinAnsi; replace anything outside it rather than failing the send. */
function ascii(value: string): string {
  return value.replace(/[^\x20-\x7E]/g, "?");
}
