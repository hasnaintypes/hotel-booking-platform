import { createZodDto } from "nestjs-zod";
import { voucherQuerySchema } from "@hotel-booking/contracts";

/** `GET /api/v1/bookings/:id/voucher` — the signed token and the output format. */
export class VoucherQueryDto extends createZodDto(voucherQuerySchema) {}
