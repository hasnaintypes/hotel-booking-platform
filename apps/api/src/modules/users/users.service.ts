import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { CursorPage } from "@hotel-booking/contracts";
import type { Database } from "@hotel-booking/db";
import { UniqueViolationError } from "../../common/errors/postgres-errors";
import { currentRequestId } from "../../common/logging/request-context";
import { anchorOf, pageOf, pageSize } from "../../common/pagination/cursor-page";
import { readTimestampCursor } from "../../common/pagination/sorted-cursor";
import { hashPassword } from "../../common/security/password";
import { AuthTokensService } from "../../common/session/auth-tokens.service";
import { SessionService, type SessionRequestMeta } from "../../common/session/session.service";
import { AuditRepository } from "../../database/repositories/audit.repository";
import { BookingsRepository } from "../../database/repositories/bookings.repository";
import {
  toPublicUser,
  UsersRepository,
  type PublicUser,
} from "../../database/repositories/users.repository";
import { DATABASE } from "../../database/postgres.database";
import { withRequestTransaction } from "../../database/request-transaction";
import { NotificationsService } from "../notifications/notifications.service";
import type { AdminUserListQueryDto } from "./dto/list-users-query.dto";
import { RegisterDto } from "./dto/register.dto";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { UpdateRoleDto } from "./dto/update-role.dto";

const USERS_LIST_SCOPE = "users:admin";

/** An account row in the admin list, with the spend the dashboard shows. */
export type AdminUserListItem = PublicUser & {
  totalBookings: number;
  totalSpent: number;
};

@Injectable()
export class UsersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly users: UsersRepository,
    private readonly bookings: BookingsRepository,
    private readonly sessions: SessionService,
    private readonly authTokens: AuthTokensService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditRepository,
    private readonly config: ConfigService,
  ) {}

  private get frontendUrl(): string {
    return this.config.get<string>("frontendUrl") ?? "http://localhost:5174";
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.users.findById(userId);
    if (!user) {
      throw new BadRequestException("User not found");
    }
    return toPublicUser(user);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<PublicUser> {
    const user = await this.users.updateProfile(userId, dto);
    if (!user) {
      throw new NotFoundException("User not found");
    }
    return toPublicUser(user);
  }

  async findAll(query: AdminUserListQueryDto): Promise<CursorPage<AdminUserListItem>> {
    const limit = pageSize(query);
    const rows = await this.users.listPage(
      { role: query.role, status: query.status, q: query.q },
      { limit, cursor: readTimestampCursor(query.cursor, USERS_LIST_SCOPE) },
    );

    const page = pageOf(rows, limit, USERS_LIST_SCOPE, anchorOf);
    if (page.data.length === 0) return { data: [], pageInfo: page.pageInfo };

    const stats = await this.bookings.userStats(page.data.map((user) => user.id));
    return {
      data: page.data.map((user) => ({
        ...toPublicUser(user),
        totalBookings: stats.get(user.id)?.totalBookings ?? 0,
        totalSpent: stats.get(user.id)?.totalSpent ?? 0,
      })),
      pageInfo: page.pageInfo,
    };
  }

  async updateRole(id: string, dto: UpdateRoleDto, actorId: string) {
    if (id === actorId && dto.role !== "admin") {
      throw new BadRequestException("Cannot demote your own admin role");
    }

    const user = await this.users.updateRole(id, dto.role);
    if (!user) {
      throw new NotFoundException("User not found");
    }

    return toPublicUser(user);
  }

  /** Revokes every live session for an account and records the operator action. */
  async revokeUserSessions(id: string, actorId: string) {
    const user = await this.users.findById(id);
    if (!user) {
      throw new NotFoundException("User not found");
    }

    return withRequestTransaction(this.db, async (tx) => {
      const revoked = await this.sessions.revokeAllForUser(id, "admin_revoke", tx);
      await this.audit.record(tx, {
        actor: { userId: actorId },
        action: "user.sessions_revoked",
        entityType: "user",
        entityId: id,
        after: { revoked },
        reason: "admin_revoke",
      });
      return { revoked };
    });
  }

  /**
   * Creates the account, its verification token, the verification email job and the first session
   * in one transaction, so nothing is left half-written if any step fails.
   */
  async register(dto: RegisterDto, meta: SessionRequestMeta = {}) {
    const existing = await this.users.findByEmail(dto.email);
    if (existing) {
      throw new ConflictException("User already exists");
    }

    const passwordHash = await hashPassword(dto.password);

    try {
      return await withRequestTransaction(this.db, async (tx) => {
        const user = await this.users.createWithPassword(
          {
            email: dto.email,
            firstName: dto.firstName,
            lastName: dto.lastName,
            phone: dto.phone,
            passwordHash,
          },
          tx,
        );

        const verification = await this.authTokens.issue(tx, {
          userId: user.id,
          email: user.email,
          purpose: "email_verification",
        });
        const requestId = currentRequestId();
        await this.notifications.queueEmailVerification({
          executor: tx,
          userId: user.id,
          email: user.email,
          name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email,
          url: `${this.frontendUrl}/verify-email?token=${verification.token}`,
          expiresMinutes: verification.ttlMinutes,
          ...(requestId ? { requestId } : {}),
        });

        const session = await this.sessions.issue(
          { userId: user.id, userAgent: meta.userAgent, ip: meta.ip },
          tx,
        );

        return { token: session.token, user: toPublicUser(user) };
      });
    } catch (error) {
      // The unique index is the real guard: two simultaneous registrations can both pass the
      // check above, and exactly one of them inserts.
      if (error instanceof UniqueViolationError) {
        throw new ConflictException("User already exists");
      }
      throw error;
    }
  }
}
