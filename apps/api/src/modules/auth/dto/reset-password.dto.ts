import { createZodDto } from "nestjs-zod";
import { resetPasswordRequestSchema, resetPasswordResponseSchema } from "@hotel-booking/contracts";

/** `POST /api/v1/auth/reset-password`. */
export class ResetPasswordDto extends createZodDto(resetPasswordRequestSchema) {}

export class ResetPasswordResponseDto extends createZodDto(resetPasswordResponseSchema) {}
