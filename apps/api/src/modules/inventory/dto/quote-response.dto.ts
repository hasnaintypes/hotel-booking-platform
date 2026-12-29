import { createZodDto } from "nestjs-zod";
import { quoteResponseSchema } from "@hotel-booking/contracts";

/** `POST /api/v1/quotes` — the checked quote and any proposed new price for acceptance. */
export class QuoteResponseDto extends createZodDto(quoteResponseSchema) {}
