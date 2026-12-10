import { Controller, Get, Param, Query, Res } from "@nestjs/common";
import { ApiProduces, ApiResponse } from "@nestjs/swagger";
import type { Response } from "express";
import { UuidPipe } from "../../common/pipes/uuid.pipe";
import { VoucherQueryDto } from "./dto/voucher-query.dto";
import { VoucherService } from "./voucher/voucher.service";

/**
 * `GET /api/v1/bookings/:id/voucher` — public on purpose: the signed, expiring token in the link is
 * the credential, so the guest can open the voucher from an email without signing in.
 */
@Controller("bookings")
export class VoucherController {
  constructor(private readonly vouchers: VoucherService) {}

  @Get(":id/voucher")
  @ApiProduces("application/pdf", "text/html")
  @ApiResponse({
    status: 200,
    description: "The voucher rendered from the booking snapshot",
    content: {
      "application/pdf": { schema: { type: "string", format: "binary" } },
      "text/html": { schema: { type: "string" } },
    },
  })
  @ApiResponse({ status: 403, description: "The token is invalid, tampered with or expired" })
  @ApiResponse({ status: 404, description: "No booking exists for the token" })
  async voucher(
    @Param("id", UuidPipe) id: string,
    @Query() query: VoucherQueryDto,
    @Res() response: Response,
  ): Promise<void> {
    const voucher = await this.vouchers.render(id, query.token, query.format);
    response.setHeader("content-type", voucher.contentType);
    response.setHeader("content-disposition", `inline; filename="${voucher.filename}"`);
    response.setHeader("cache-control", "private, no-store");
    response.send(voucher.body);
  }
}
