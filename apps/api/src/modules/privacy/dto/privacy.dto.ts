import { createZodDto } from "nestjs-zod";
import { accountDeletionResponseSchema, dataExportResponseSchema } from "@hotel-booking/contracts";

/** `GET /api/v1/me/data-export`. */
export class DataExportResponseDto extends createZodDto(dataExportResponseSchema) {}

/** `DELETE /api/v1/me`. */
export class AccountDeletionResponseDto extends createZodDto(accountDeletionResponseSchema) {}
