import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import bcrypt from "bcryptjs";
import {
  COMMON_PASSWORD_MESSAGE,
  FORGOT_PASSWORD_MESSAGE,
  RESET_PASSWORD_MESSAGE,
  VERIFY_EMAIL_MESSAGE,
  isCommonPassword,
  type ForgotPasswordRequest,
  type ForgotPasswordResponse,
  type ResetPasswordRequest,
  type ResetPasswordResponse,
  type VerifyEmailRequest,
  type VerifyEmailResponse,
} from "@hotel-booking/contracts";
import { DATABASE, type Database } from "../../database/postgres.database";
import { withRequestTransaction } from "../../database/request-transaction";
import { ValidationFailedException } from "../../common/errors/validation-failed.exception";
import { currentRequestId } from "../../common/logging/request-context";
import { bcryptCost, hashPassword, needsRehash } from "../../common/security/password";
import { AuthTokensService } from "../../common/session/auth-tokens.service";
import { SessionService, type SessionRequestMeta } from "../../common/session/session.service";
import { UsersRepository } from "../../database/repositories/users.repository";
import { NotificationsService } from "../notifications/notifications.service";
import { LoginDto } from "./dto/login.dto";
import { LoginAttemptTracker } from "./login-attempts";

let dummyHashPromise: Promise<string> | undefined;
/** A valid hash of a throwaway string, made once, to compare against when no account matches. */
const dummyHash = () => (dummyHashPromise ??= bcrypt.hash("no-such-account", bcryptCost()));

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly users: UsersRepository,
    private readonly sessions: SessionService,
    private readonly authTokens: AuthTokensService,
    private readonly notifications: NotificationsService,
    private readonly attempts: LoginAttemptTracker,
    private readonly config: ConfigService,
  ) {}

  private get frontendUrl(): string {
    return this.config.get<string>("frontendUrl") ?? "http://localhost:5174";
  }

  async login(dto: LoginDto, meta: SessionRequestMeta = {}) {
    this.attempts.assertNotLocked(dto.email);

    const account = await this.users.findForLogin(dto.email);
    const passwordHash = account?.passwordHash;

    // Always run one bcrypt comparison, even for an unknown address, so the response time does
    // not reveal whether an account exists.
    const isMatch = await bcrypt.compare(dto.password, passwordHash || (await dummyHash()));
    if (!account || !passwordHash || !isMatch) {
      this.attempts.recordFailure(dto.email);
      throw new BadRequestException("Invalid Credentials");
    }

    const user = account.user;
    // Only said once the password is right, so it does not reveal which addresses are registered.
    if (user.status !== "active") {
      throw new ForbiddenException("This account has been deactivated");
    }

    this.attempts.clear(dto.email);
    await this.upgradePasswordHash(user.id, passwordHash, dto.password);

    const session = await this.sessions.issue({
      userId: user.id,
      userAgent: meta.userAgent,
      ip: meta.ip,
    });

    return {
      userId: user.id,
      message: "Login successful" as const,
      token: session.token,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName ?? "",
        lastName: user.lastName ?? "",
      },
    };
  }

  /** Revokes the session presented on this request; anonymous logout is a no-op. */
  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.sessions.revokeByToken(token, "logout");
  }

  /** Revokes every live session for the account. */
  async logoutAll(userId: string): Promise<void> {
    await this.sessions.revokeAllForUser(userId, "logout_all");
  }

  /**
   * Starts a password reset when the address belongs to an active password account. The response
   * is always the same so it never reveals whether an account exists or its state.
   */
  async forgotPassword(dto: ForgotPasswordRequest): Promise<ForgotPasswordResponse> {
    const account = await this.users.findByEmail(dto.email);
    const credential =
      account && account.status === "active"
        ? await this.users.getCredential(account.id)
        : undefined;

    if (account && credential) {
      const name = [account.firstName, account.lastName].filter(Boolean).join(" ") || account.email;
      await withRequestTransaction(this.db, async (tx) => {
        const token = await this.authTokens.issue(tx, {
          userId: account.id,
          email: account.email,
          purpose: "password_reset",
        });
        const requestId = currentRequestId();
        await this.notifications.queuePasswordReset({
          executor: tx,
          userId: account.id,
          email: account.email,
          name,
          url: `${this.frontendUrl}/reset-password?token=${token.token}`,
          expiresMinutes: token.ttlMinutes,
          ...(requestId ? { requestId } : {}),
        });
      });
    }

    return { message: FORGOT_PASSWORD_MESSAGE };
  }

  /**
   * Consumes a single-use reset token, replaces the password and revokes every session. The token
   * consumption and password update share a transaction, so a rejected password leaves the token
   * unconsumed.
   */
  async resetPassword(dto: ResetPasswordRequest): Promise<ResetPasswordResponse> {
    const passwordHash = await hashPassword(dto.password);

    await withRequestTransaction(this.db, async (tx) => {
      const consumed = await this.authTokens.consume(tx, dto.token, "password_reset");
      if (!consumed) {
        throw new BadRequestException("Invalid or expired password reset token");
      }

      const user = await this.users.findById(consumed.userId);
      if (!user || user.status !== "active") {
        throw new BadRequestException("Invalid or expired password reset token");
      }

      if (isCommonPassword(dto.password, user.email)) {
        throw new ValidationFailedException([
          { field: "password", message: COMMON_PASSWORD_MESSAGE },
        ]);
      }

      await this.users.updatePasswordHash(user.id, passwordHash, tx);
      await this.sessions.revokeAllForUser(user.id, "password_reset", tx);
    });

    return { message: RESET_PASSWORD_MESSAGE };
  }

  /** Marks the email verified once, consuming the single-use token atomically. */
  async verifyEmail(dto: VerifyEmailRequest): Promise<VerifyEmailResponse> {
    await withRequestTransaction(this.db, async (tx) => {
      const consumed = await this.authTokens.consume(tx, dto.token, "email_verification");
      if (!consumed) {
        throw new BadRequestException("Invalid or expired verification token");
      }

      const user = await this.users.findById(consumed.userId);
      if (!user) {
        throw new BadRequestException("Invalid or expired verification token");
      }

      await this.users.setEmailVerifiedAt(user.id, consumed.usedAt ?? new Date(), tx);
    });

    return { message: VERIFY_EMAIL_MESSAGE };
  }

  /** Re-hashes a password made with a lower cost, now that the plain text is at hand. */
  private async upgradePasswordHash(userId: string, currentHash: string, password: string) {
    if (!needsRehash(currentHash)) return;
    try {
      await this.users.updatePasswordHash(userId, await hashPassword(password));
    } catch {
      // The sign-in itself succeeded; the hash is upgraded next time.
      this.logger.warn("Could not upgrade a password hash");
    }
  }
}
