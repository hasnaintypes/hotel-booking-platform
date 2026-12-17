import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { CookieOptions, Response } from "express";
import { isIP } from "node:net";
import { OPAQUE_TOKEN_PATTERN } from "@hotel-booking/contracts";
import {
  DEFAULT_SESSION_COOKIE_NAME,
  LEGACY_AUTH_COOKIE_NAME,
  OAUTH_STATE_COOKIE_NAME,
} from "../auth-cookie";
import { CLOCK, type Clock } from "../clock";
import { SessionsRepository } from "../../database/repositories/session.repository";
import type { DatabaseExecutor } from "../../database/executor";
import { createOpaqueToken, hashOpaqueToken } from "./token";

export type SessionRequestMeta = {
  userAgent?: string;
  ip?: string;
};

export type IssuedSession = {
  token: string;
  idleExpiresAt: Date;
  expiresAt: Date;
};

export type ActiveSession = {
  sessionId: string;
  userId: string;
  role: "user" | "admin";
};

export type TokenRequest = {
  headers?: Record<string, string | string[] | undefined>;
  cookies?: Record<string, string>;
};

/**
 * Opaque cookie sessions with idle and absolute timeouts. The raw token is only ever sent to the
 * client; the database holds its SHA-256 hash. Every request checks revocation, idle expiry,
 * absolute expiry and the account's active status in one atomic query.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly config: ConfigService,
    private readonly sessions: SessionsRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  get cookieName(): string {
    return this.config.get<string>("session.cookieName") ?? DEFAULT_SESSION_COOKIE_NAME;
  }

  get cookieSecure(): boolean {
    return this.config.get<boolean>("session.cookieSecure") ?? false;
  }

  private get cookieDomain(): string | undefined {
    return this.config.get<string>("session.cookieDomain") || undefined;
  }

  private get cookieSameSite(): "lax" | "strict" | "none" {
    return this.config.get<"lax" | "strict" | "none">("session.cookieSameSite") ?? "lax";
  }

  private get idleTimeoutMs(): number {
    return (this.config.get<number>("session.idleTimeoutMinutes") ?? 30) * 60_000;
  }

  private get absoluteTimeoutMs(): number {
    return (this.config.get<number>("session.absoluteTimeoutHours") ?? 168) * 3_600_000;
  }

  /** Cookie options for the session cookie; the browser lifetime matches the absolute timeout. */
  cookieOptions(): CookieOptions {
    const domain = this.cookieDomain;
    return {
      httpOnly: true,
      secure: this.cookieSecure,
      sameSite: this.cookieSameSite,
      maxAge: this.absoluteTimeoutMs,
      path: "/",
      ...(domain ? { domain } : {}),
    };
  }

  clearCookieOptions(): CookieOptions {
    const domain = this.cookieDomain;
    return {
      httpOnly: true,
      secure: this.cookieSecure,
      sameSite: this.cookieSameSite,
      expires: new Date(0),
      maxAge: 0,
      path: "/",
      ...(domain ? { domain } : {}),
    };
  }

  /** Google's state cookie: Lax because Google returns with a top-level GET. */
  oauthStateCookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.cookieSecure,
      sameSite: "lax",
      maxAge: 10 * 60 * 1000,
      path: "/api/v1/auth",
    };
  }

  clearOauthStateCookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.cookieSecure,
      sameSite: "lax",
      path: "/api/v1/auth",
    };
  }

  get oauthStateCookieName(): string {
    return OAUTH_STATE_COOKIE_NAME;
  }

  /** Bearer header first (for API clients), then the configured cookie. */
  extractToken(request: TokenRequest): string | undefined {
    const authHeader = request.headers?.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      return authHeader.slice(7);
    }
    return request.cookies?.[this.cookieName];
  }

  async issue(
    input: { userId: string } & SessionRequestMeta,
    executor?: DatabaseExecutor,
  ): Promise<IssuedSession> {
    const now = this.clock.now();
    const idleExpiresAt = new Date(now.getTime() + this.idleTimeoutMs);
    const expiresAt = new Date(now.getTime() + this.absoluteTimeoutMs);
    const token = createOpaqueToken();

    const rawIp = input.ip?.trim();
    const ip = rawIp && isIP(rawIp) ? rawIp : null;
    const userAgent = input.userAgent ? input.userAgent.slice(0, 512) : null;

    await this.sessions.create(
      {
        tokenHash: hashOpaqueToken(token),
        userId: input.userId,
        userAgent,
        ip,
        createdAt: now,
        lastSeenAt: now,
        idleExpiresAt,
        expiresAt,
      },
      executor,
    );

    return { token, idleExpiresAt, expiresAt };
  }

  /**
   * Resolves an active session for the presented token. Malformed tokens are rejected before any
   * database work. A valid request slides the idle expiry, capped at the absolute expiry.
   */
  async resolveActive(token: string): Promise<ActiveSession | undefined> {
    if (!OPAQUE_TOKEN_PATTERN.test(token)) return undefined;
    const now = this.clock.now();
    const nextIdle = new Date(now.getTime() + this.idleTimeoutMs);
    return this.sessions.findActiveByTokenHash(hashOpaqueToken(token), now, nextIdle);
  }

  /**
   * Read-only resolution of a live session's user id for rate-limit keying. Unlike
   * `resolveActive`, it never slides the idle expiry.
   */
  async resolveUserId(token: string): Promise<string | undefined> {
    if (!OPAQUE_TOKEN_PATTERN.test(token)) return undefined;
    return this.sessions.findActiveUserIdByTokenHash(hashOpaqueToken(token), this.clock.now());
  }

  async revokeByToken(token: string, reason = "logout"): Promise<number> {
    if (!OPAQUE_TOKEN_PATTERN.test(token)) return 0;
    return this.sessions.revokeByTokenHash(hashOpaqueToken(token), this.clock.now(), reason);
  }

  async revokeAllForUser(
    userId: string,
    reason: string,
    executor?: DatabaseExecutor,
  ): Promise<number> {
    return this.sessions.revokeAllForUser(userId, this.clock.now(), reason, executor);
  }

  setCookie(res: Response, token: string): void {
    res.cookie(this.cookieName, token, this.cookieOptions());
  }

  /** Clears the configured cookie and any legacy names a browser may still hold. */
  clearCookie(res: Response): void {
    const names = new Set([this.cookieName, DEFAULT_SESSION_COOKIE_NAME, LEGACY_AUTH_COOKIE_NAME]);
    for (const name of names) {
      res.cookie(name, "", this.clearCookieOptions());
    }
  }
}
