import { createZodDto } from "nestjs-zod";
import { offerSearchQuerySchema } from "@hotel-booking/contracts";

/**
 * `GET /api/v1/offers` query parameters: dated search across own inventory and eligible suppliers.
 */
export class SearchOffersQueryDto extends createZodDto(offerSearchQuerySchema) {}
