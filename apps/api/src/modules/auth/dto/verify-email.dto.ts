import { createZodDto } from "nestjs-zod";
import { verifyEmailRequestSchema, verifyEmailResponseSchema } from "@hotel-booking/contracts";

/** `POST /api/v1/auth/verify-email`. */
export class VerifyEmailDto extends createZodDto(verifyEmailRequestSchema) {}

export class VerifyEmailResponseDto extends createZodDto(verifyEmailResponseSchema) {}
