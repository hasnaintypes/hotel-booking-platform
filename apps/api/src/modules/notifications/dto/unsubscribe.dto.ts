import { createZodDto } from "nestjs-zod";
import { unsubscribeRequestSchema, unsubscribeResponseSchema } from "@hotel-booking/contracts";

/** `POST /api/v1/notifications/unsubscribe`. */
export class UnsubscribeDto extends createZodDto(unsubscribeRequestSchema) {}

export class UnsubscribeResponseDto extends createZodDto(unsubscribeResponseSchema) {}
