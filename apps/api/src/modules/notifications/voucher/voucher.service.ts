import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { BookingsRepository } from "../../../database/repositories/bookings.repository";
import { HotelsRepository } from "../../../database/repositories/hotels.repository";
import { signToken, tokenPayload, verifyToken } from "../tokens";
import { buildVoucherView, renderVoucherHtml } from "./voucher-view";
import { renderVoucherPdf } from "./voucher-pdf";

export type VoucherResponse = {
  filename: string;
  contentType: "text/html" | "application/pdf";
  body: Buffer;
};

export type VoucherAttachment = {
  filename: string;
  contentType: "application/pdf";
  content: Buffer;
};

@Injectable()
export class VoucherService {
  constructor(
    private readonly bookings: BookingsRepository,
    private readonly hotels: HotelsRepository,
    private readonly config: ConfigService,
  ) {}

  private get signingSecret(): string | undefined {
    return this.config.get<string>("voucher.signingSecret");
  }

  private get ttlSeconds(): number {
    return (this.config.get<number>("voucher.ttlMinutes") ?? 10_080) * 60;
  }

  createToken(bookingId: string): string | undefined {
    const secret = this.signingSecret;
    if (!secret) return undefined;
    return signToken(tokenPayload(bookingId, this.ttlSeconds), secret);
  }

  /** The signed, human-clickable link embedded in the confirmation email. */
  createVoucherUrl(bookingId: string): string | undefined {
    const token = this.createToken(bookingId);
    if (!token) return undefined;
    const base = this.config.get<string>("backendUrl") ?? "http://localhost:5001";
    return `${base}/api/v1/bookings/${bookingId}/voucher?token=${encodeURIComponent(token)}&format=pdf`;
  }

  async render(bookingId: string, token: string, format: "html" | "pdf"): Promise<VoucherResponse> {
    const secret = this.signingSecret;
    if (!secret) {
      throw new ServiceUnavailableException("Voucher links are not configured");
    }

    const verified = verifyToken(token, secret);
    if (!verified || verified.subject !== bookingId) {
      throw new ForbiddenException("Invalid or expired voucher link");
    }

    const view = await this.viewFor(bookingId);
    if (format === "html") {
      return {
        filename: `voucher-${view.reference}.html`,
        contentType: "text/html",
        body: Buffer.from(renderVoucherHtml(view), "utf8"),
      };
    }

    return {
      filename: `voucher-${view.reference}.pdf`,
      contentType: "application/pdf",
      body: await renderVoucherPdf(view),
    };
  }

  /** Builds the PDF attached to the confirmation email. No bearer token is embedded. */
  async buildAttachment(bookingId: string): Promise<VoucherAttachment> {
    const view = await this.viewFor(bookingId);
    return {
      filename: `voucher-${view.reference}.pdf`,
      contentType: "application/pdf",
      content: await renderVoucherPdf(view),
    };
  }

  private async viewFor(bookingId: string) {
    const record = await this.bookings.findById(bookingId);
    if (!record) throw new NotFoundException("Booking not found");
    const hotel = await this.hotels.findById(record.booking.hotelId);
    return buildVoucherView(record, hotel);
  }
}
