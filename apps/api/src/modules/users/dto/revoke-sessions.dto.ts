import { createZodDto } from "nestjs-zod";
import { revokeSessionsResponseSchema } from "@hotel-booking/contracts";

/** `POST /api/v1/admin/users/:id/revoke-sessions`. */
export class RevokeSessionsResponseDto extends createZodDto(revokeSessionsResponseSchema) {}
