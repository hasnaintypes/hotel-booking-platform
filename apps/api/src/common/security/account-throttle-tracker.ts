import { Injectable } from "@nestjs/common";
import { SessionService } from "../session/session.service";

type ThrottleRequest = {
  user?: { userId?: string };
  headers?: Record<string, string | string[] | undefined>;
  cookies?: Record<string, string>;
  body?: unknown;
  ip?: string;
};

const asEmail = (body: unknown): string | undefined => {
  if (!body || typeof body !== "object") return undefined;
  const email = (body as { email?: unknown }).email;
  if (typeof email !== "string") return undefined;
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 && normalized.length <= 254 ? normalized : undefined;
};

/**
 * Chooses the account dimension for the `account` throttler: the signed-in user when a live
 * session token is present, otherwise a lowercase email from the request body (sign-in,
 * registration, password recovery), falling back to the client IP. The session lookup is
 * read-only and does not slide the idle timer.
 */
@Injectable()
export class AccountThrottleTracker {
  constructor(private readonly sessions: SessionService) {}

  async track(request: ThrottleRequest): Promise<string> {
    const token = this.sessions.extractToken(request);
    if (token) {
      const userId: string | undefined = await this.sessions.resolveUserId(token);
      if (userId) return `user:${userId}`;
    }
    if (typeof request.user?.userId === "string" && request.user.userId.length > 0) {
      return `user:${request.user.userId}`;
    }
    const email = asEmail(request.body);
    if (email) return `email:${email}`;
    return `ip:${request.ip ?? "unknown"}`;
  }
}
