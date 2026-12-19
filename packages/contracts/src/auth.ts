import { z } from "zod";
import { COMMON_PASSWORD_MESSAGE, isCommonPassword } from "./passwords";
import { uuidSchema } from "./primitives";
import { newPasswordSchema } from "./users";

/**
 * `POST /api/v1/auth/login`. The session token is delivered as an opaque cookie and stripped from
 * the body, so the account here is a small subset of `publicUserSchema` and uses `id` rather than
 * `_id`.
 */
export const loginResponseSchema = z.object({
  userId: uuidSchema,
  message: z.literal("Login successful"),
  user: z.object({
    id: uuidSchema,
    email: z.string(),
    firstName: z.string(),
    lastName: z.string(),
  }),
});

export type LoginResponse = z.infer<typeof loginResponseSchema>;

/**
 * Opaque session and single-use credential tokens: 32 random bytes, base64url encoded, so they are
 * 43 URL-safe characters. The API validates the shape before any database lookup.
 */
export const OPAQUE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const opaqueTokenSchema = z.string().regex(OPAQUE_TOKEN_PATTERN, "Invalid token format");

export const FORGOT_PASSWORD_MESSAGE =
  "If that email is registered, a password reset link has been sent.";
export const RESET_PASSWORD_MESSAGE =
  "Your password has been reset. Please sign in with your new password.";
export const VERIFY_EMAIL_MESSAGE = "Your email address has been verified.";

/** `POST /api/v1/auth/forgot-password`. Always answers with the same generic message. */
export const forgotPasswordRequestSchema = z.object({
  email: z.email(),
});

export const forgotPasswordResponseSchema = z.object({
  message: z.literal(FORGOT_PASSWORD_MESSAGE),
});

/** `POST /api/v1/auth/reset-password`. The token comes from the emailed link. */
export const resetPasswordRequestSchema = z
  .object({
    token: opaqueTokenSchema,
    password: newPasswordSchema,
  })
  .superRefine((value, ctx) => {
    if (typeof value.password !== "string") return;
    if (!isCommonPassword(value.password)) return;
    ctx.addIssue({ code: "custom", path: ["password"], message: COMMON_PASSWORD_MESSAGE });
  });

export const resetPasswordResponseSchema = z.object({
  message: z.literal(RESET_PASSWORD_MESSAGE),
});

/** `POST /api/v1/auth/verify-email`. The token comes from the emailed link. */
export const verifyEmailRequestSchema = z.object({
  token: opaqueTokenSchema,
});

export const verifyEmailResponseSchema = z.object({
  message: z.literal(VERIFY_EMAIL_MESSAGE),
});

/** `POST /api/v1/admin/users/:id/revoke-sessions`. */
export const revokeSessionsResponseSchema = z.object({
  revoked: z.number().int().nonnegative(),
});

export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;
export type ForgotPasswordResponse = z.infer<typeof forgotPasswordResponseSchema>;
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;
export type ResetPasswordResponse = z.infer<typeof resetPasswordResponseSchema>;
export type VerifyEmailRequest = z.infer<typeof verifyEmailRequestSchema>;
export type VerifyEmailResponse = z.infer<typeof verifyEmailResponseSchema>;
export type RevokeSessionsResponse = z.infer<typeof revokeSessionsResponseSchema>;
