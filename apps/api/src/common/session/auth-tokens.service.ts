import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { OPAQUE_TOKEN_PATTERN } from "@hotel-booking/contracts";
import type { AuthToken } from "@hotel-booking/db";
import { CLOCK, type Clock } from "../clock";
import {
  AuthTokensRepository,
  type AuthTokenPurpose,
} from "../../database/repositories/auth-token.repository";
import type { DatabaseExecutor } from "../../database/executor";
import { createOpaqueToken, hashOpaqueToken } from "./token";

export type IssuedAuthToken = {
  token: string;
  expiresAt: Date;
  ttlMinutes: number;
};

/**
 * Issues and consumes single-use password-reset and email-verification tokens. Issuing a new token
 * invalidates any older unused token of the same purpose for the account. Only the hash is stored;
 * the raw token appears solely in the emailed link.
 */
@Injectable()
export class AuthTokensService {
  constructor(
    private readonly config: ConfigService,
    private readonly tokens: AuthTokensRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private ttlMs(purpose: AuthTokenPurpose): number {
    if (purpose === "password_reset") {
      const minutes = this.config.get<number>("session.passwordResetTtlMinutes") ?? 45;
      return minutes * 60_000;
    }
    const hours = this.config.get<number>("session.emailVerificationTtlHours") ?? 24;
    return hours * 3_600_000;
  }

  async issue(
    executor: DatabaseExecutor,
    input: { userId: string; email: string; purpose: AuthTokenPurpose },
  ): Promise<IssuedAuthToken> {
    const now = this.clock.now();
    const ttlMs = this.ttlMs(input.purpose);
    const expiresAt = new Date(now.getTime() + ttlMs);
    const token = createOpaqueToken();

    await this.tokens.invalidateUnused(executor, input.userId, input.purpose, now);
    await this.tokens.create(executor, {
      tokenHash: hashOpaqueToken(token),
      purpose: input.purpose,
      userId: input.userId,
      email: input.email,
      expiresAt,
    });

    return { token, expiresAt, ttlMinutes: Math.ceil(ttlMs / 60_000) };
  }

  /** Returns the consumed row, or undefined when the token is malformed, used or expired. */
  async consume(
    executor: DatabaseExecutor,
    token: string,
    purpose: AuthTokenPurpose,
  ): Promise<AuthToken | undefined> {
    if (!OPAQUE_TOKEN_PATTERN.test(token)) return undefined;
    return this.tokens.consume(executor, hashOpaqueToken(token), purpose, this.clock.now());
  }
}
