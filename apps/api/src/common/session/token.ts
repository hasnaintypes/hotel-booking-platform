import { createHash, randomBytes } from "node:crypto";

/** 32 random bytes, base64url encoded: 43 URL-safe characters. */
export const createOpaqueToken = (): string => randomBytes(32).toString("base64url");

/** Only this digest is stored; the raw token is never persisted. */
export const hashOpaqueToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");
