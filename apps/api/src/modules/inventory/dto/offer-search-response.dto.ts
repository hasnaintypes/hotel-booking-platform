import { createZodDto } from "nestjs-zod";
import { offerSearchResponseSchema } from "@hotel-booking/contracts";

/** `GET /api/v1/offers` — assembled, paginated quotes plus supplier fan-out status. */
export class OfferSearchResponseDto extends createZodDto(offerSearchResponseSchema) {}
