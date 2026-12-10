import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Compact signed token: `payload.signature`, where the signature is a base64url HMAC-SHA256 over
 * the payload. The payload itself carries its own expiry (`<id>.<unix-seconds>`), so verification
 * never needs a token table and a leaked token stops working on its own.
 */
export function signToken(payload: string, secret: string): string {
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export type VerifiedToken = {
  /** Everything before the final dot. */
  payload: string;
  /** The `<id>` part of the payload, when the payload is `id.exp`. */
  subject: string;
  expiresAt: Date;
};

/**
 * Verifies the signature before parsing the payload, so a tampered token never reaches business
 * logic. Returns null for a malformed, mis-signed or expired token; callers choose the HTTP shape.
 */
export function verifyToken(token: string, secret: string, now = new Date()): VerifiedToken | null {
  const split = token.lastIndexOf(".");
  if (split <= 0 || split === token.length - 1) return null;

  const payload = token.slice(0, split);
  const provided = token.slice(split + 1);
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  if (!safeEqual(provided, expected)) return null;

  const separator = payload.lastIndexOf(".");
  if (separator <= 0) return null;
  const subject = payload.slice(0, separator);
  const expires = Number(payload.slice(separator + 1));
  if (!Number.isSafeInteger(expires) || expires <= 0) return null;

  const expiresAt = new Date(expires * 1_000);
  if (expiresAt.getTime() <= now.getTime()) return null;
  return { payload, subject, expiresAt };
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** `id.exp` for a bearer link that must expire without a database lookup. */
export function tokenPayload(subject: string, ttlSeconds: number, now = new Date()): string {
  const expires = Math.floor(now.getTime() / 1_000) + Math.max(1, Math.floor(ttlSeconds));
  return `${subject}.${expires}`;
}
