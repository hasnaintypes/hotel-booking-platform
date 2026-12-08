import { createZodDto } from "nestjs-zod";
import {
  deadLetterActionResultSchema,
  deadLetterListSchema,
  discardDeadLetterRequestSchema,
} from "@hotel-booking/contracts";

/** `GET /api/v1/admin/system/dead-letter`. */
export class DeadLetterListDto extends createZodDto(deadLetterListSchema) {}

/** The result of retrying or discarding one dead-letter job. */
export class DeadLetterActionResultDto extends createZodDto(deadLetterActionResultSchema) {}

/** `DELETE /api/v1/admin/system/dead-letter/:queue/:id`; discarding needs a written reason. */
export class DiscardDeadLetterDto extends createZodDto(discardDeadLetterRequestSchema) {}
