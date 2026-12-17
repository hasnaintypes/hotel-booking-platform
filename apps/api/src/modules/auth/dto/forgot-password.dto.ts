import { createZodDto } from "nestjs-zod";
import {
  forgotPasswordRequestSchema,
  forgotPasswordResponseSchema,
} from "@hotel-booking/contracts";

/** `POST /api/v1/auth/forgot-password`. */
export class ForgotPasswordDto extends createZodDto(forgotPasswordRequestSchema) {}

/** Always the same generic body, whether or not the address is registered. */
export class ForgotPasswordResponseDto extends createZodDto(forgotPasswordResponseSchema) {}
