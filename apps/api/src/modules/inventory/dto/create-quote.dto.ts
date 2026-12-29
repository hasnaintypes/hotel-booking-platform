import { createZodDto } from "nestjs-zod";
import { createQuoteRequestSchema } from "@hotel-booking/contracts";

/** `POST /api/v1/quotes` — revalidate a persisted offer, optionally accepting a price change. */
export class CreateQuoteDto extends createZodDto(createQuoteRequestSchema) {}
