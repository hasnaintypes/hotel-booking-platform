import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq } from "drizzle-orm";
import {
  auditLog,
  authTokens,
  notificationDeliveries,
  outboxEvents,
  sessions,
  type Database,
} from "@hotel-booking/db";
import {
  COMMON_PASSWORD_MESSAGE,
  FORGOT_PASSWORD_MESSAGE,
  OPAQUE_TOKEN_PATTERN,
  RESET_PASSWORD_MESSAGE,
  VERIFY_EMAIL_MESSAGE,
  parseJobPayload,
  type NotificationEmailJob,
} from "@hotel-booking/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DATABASE } from "../src/database/postgres.database";
import type { AuthTokenPurpose } from "../src/database/repositories/auth-token.repository";
import { UsersRepository } from "../src/database/repositories/users.repository";
import { NotificationsService } from "../src/modules/notifications/notifications.service";
import { createTestApp, type TestApp } from "./support/create-app";
import { createFakeClock, type FakeClock } from "./support/fake-clock";
import { anonymous, newCredentials, registerAdmin, registerUser, withEnv } from "./support/helpers";
import { routes } from "./support/routes";

const FRONTEND = "https://book.example.test";
const PASSWORD = "correct-horse-battery-staple";
const NEW_PASSWORD = "tulip-Harbour-92";
const MAIN_ENV = {
  FRONTEND_URL: FRONTEND,
  SESSION_IDLE_TIMEOUT_MINUTES: "30",
  SESSION_ABSOLUTE_TIMEOUT_HOURS: "1",
  PASSWORD_RESET_TTL_MINUTES: "15",
  EMAIL_VERIFICATION_TTL_HOURS: "2",
};

const sha256 = (token: string) => createHash("sha256").update(token).digest("hex");

const cookieValue = (
  response: { headers: Record<string, unknown> },
  name = "session_id",
): { raw: string | undefined; token: string } => {
  const cookies = (response.headers["set-cookie"] as string[] | undefined) ?? [];
  const raw = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  const token = raw?.split(";")[0]?.slice(name.length + 1) ?? "";
  return { raw, token };
};

const tokenFromLink = (message: { html: string; text: string }, path: string): string => {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `https://book\\.example\\.test/${escaped}\\?token=([A-Za-z0-9_-]{43})`,
  );
  const match = message.text.match(pattern) ?? message.html.match(pattern);
  if (!match?.[1]) throw new Error(`No ${path} link in the email`);
  return match[1];
};

describe("sessions and missing auth features", () => {
  const clock: FakeClock = createFakeClock(new Date("2026-11-01T10:00:00.000Z"));
  let t: TestApp;
  let restoreEnv: (() => void) | undefined;

  const db = () => t.app.get<Database>(DATABASE);
  const notifications = () => t.app.get(NotificationsService);
  const users = () => t.app.get(UsersRepository);

  beforeAll(async () => {
    restoreEnv = withEnv(MAIN_ENV);
    t = await createTestApp({ clock });
  });

  afterAll(async () => {
    await t.close();
    restoreEnv?.();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(async () => {
    clock.set(new Date("2026-11-01T10:00:00.000Z"));
    t.email.clear();
    await db().delete(outboxEvents);
    await db().delete(notificationDeliveries);
  });

  const emailJobs = async (template?: NotificationEmailJob["template"]) => {
    const rows = await db()
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.topic, "notifications.email"));
    const jobs = rows.map((row) => ({
      row,
      payload: parseJobPayload(row.topic, row.payload) as NotificationEmailJob,
    }));
    return template ? jobs.filter((job) => job.payload.template === template) : jobs;
  };

  const tokenRows = (userId: string, purpose: AuthTokenPurpose) =>
    db()
      .select()
      .from(authTokens)
      .where(and(eq(authTokens.userId, userId), eq(authTokens.purpose, purpose)));

  const forget = (email: string) => anonymous(t).post(routes.auth.forgotPassword).send({ email });

  const reset = (token: string, password: string) =>
    anonymous(t).post(routes.auth.resetPassword).send({ token, password });

  const verify = (token: string) => anonymous(t).post(routes.auth.verifyEmail).send({ token });

  const requestResetToken = async (email: string) => {
    const response = await forget(email);
    expect(response.status).toBe(202);
    const jobs = await emailJobs("password_reset");
    const job = jobs[jobs.length - 1]!;
    const resetUrl = String((job.payload.data as { resetUrl?: string }).resetUrl ?? "");
    const token = new URL(resetUrl).searchParams.get("token") ?? "";
    expect(token).toMatch(OPAQUE_TOKEN_PATTERN);
    return { token, job };
  };

  const deliver = async (job: NotificationEmailJob) => {
    await notifications().deliverEmail(job);
    const message = t.email.messages[t.email.messages.length - 1];
    if (!message) throw new Error("Email was not delivered to the sandbox");
    return message;
  };

  describe("opaque sessions and revocation", () => {
    it("stores only the SHA-256 hash and tracks idle and absolute expiry", async () => {
      const credentials = newCredentials();
      const response = await anonymous(t)
        .post(routes.auth.register)
        .set("User-Agent", "sessions-test/1.0")
        .send(credentials);
      expect(response.status).toBe(201);

      const { token } = cookieValue(response);
      expect(token).toMatch(OPAQUE_TOKEN_PATTERN);

      const [row] = await db()
        .select()
        .from(sessions)
        .where(eq(sessions.tokenHash, sha256(token)));
      expect(row).toBeDefined();
      expect(row?.tokenHash).not.toBe(token);
      expect(row?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row?.userAgent).toBe("sessions-test/1.0");
      expect(row?.revokedAt).toBeNull();
      expect(row?.idleExpiresAt.toISOString()).toBe(clock.at(30).toISOString());
      expect(row?.expiresAt.toISOString()).toBe(clock.at(60).toISOString());
    });

    it("accepts the opaque token as a Bearer credential as well as a cookie", async () => {
      const { agent } = await registerUser(t);
      const current = await agent.get(routes.users.me);
      const response = await agent.post(routes.auth.login).send({
        email: current.body.email,
        password: PASSWORD,
      });
      expect(response.status).toBe(200);
      const { token } = cookieValue(response);

      const me = await anonymous(t).get(routes.users.me).set("Authorization", `Bearer ${token}`);
      expect(me.status).toBe(200);
    });

    it("rejects a session immediately after logout while another device stays signed in", async () => {
      const { agent, credentials, user } = await registerUser(t);
      const otherDevice = await anonymous(t)
        .post(routes.auth.login)
        .send({ email: credentials.email, password: credentials.password });
      expect(otherDevice.status).toBe(200);
      const { token: otherToken } = cookieValue(otherDevice);

      const me = await agent.get(routes.users.me);
      expect(me.status).toBe(200);

      const logout = await agent.post(routes.auth.logout);
      expect(logout.status).toBe(204);
      expect(cookieValue(logout).raw).toMatch(/^session_id=;/);
      expect((await agent.get(routes.users.me)).status).toBe(401);
      expect(
        (await anonymous(t).get(routes.users.me).set("Authorization", `Bearer ${otherToken}`))
          .status,
      ).toBe(200);

      const [revoked] = await db()
        .select()
        .from(sessions)
        .where(and(eq(sessions.userId, user._id), eq(sessions.revokedReason, "logout")));
      expect(revoked?.revokedAt).toBeInstanceOf(Date);
    });

    it("revokes every session, including both devices, on logout-all", async () => {
      const { agent, credentials, user } = await registerUser(t);
      const otherDevice = await anonymous(t)
        .post(routes.auth.login)
        .send({ email: credentials.email, password: credentials.password });
      const { token: otherToken } = cookieValue(otherDevice);
      expect((await agent.get(routes.users.me)).status).toBe(200);
      expect(otherDevice.status).toBe(200);

      const logoutAll = await agent.post(routes.auth.logoutAll);
      expect(logoutAll.status).toBe(204);
      expect(cookieValue(logoutAll).raw).toMatch(/^session_id=;/);

      expect((await agent.get(routes.users.me)).status).toBe(401);
      expect(
        (await anonymous(t).get(routes.users.me).set("Authorization", `Bearer ${otherToken}`))
          .status,
      ).toBe(401);

      const rows = await db().select().from(sessions).where(eq(sessions.userId, user._id));
      expect(rows).toHaveLength(2);
      expect(rows.every((row) => row.revokedReason === "logout_all")).toBe(true);
      expect(rows.every((row) => row.revokedAt !== null)).toBe(true);
    });

    it("rejects an invitation to log out of everywhere without a session", async () => {
      expect((await anonymous(t).post(routes.auth.logoutAll)).status).toBe(401);
    });

    it("lets an admin revoke a user's sessions and records an audit row", async () => {
      const target = await registerUser(t);
      const secondDevice = await anonymous(t)
        .post(routes.auth.login)
        .send({ email: target.credentials.email, password: target.credentials.password });
      expect(secondDevice.status).toBe(200);
      expect((await target.agent.get(routes.users.me)).status).toBe(200);

      const admin = await registerAdmin(t);
      const response = await admin.agent.post(routes.users.revokeSessions(target.user._id));
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ revoked: 2 });

      expect((await target.agent.get(routes.users.me)).status).toBe(401);
      expect(
        (
          await anonymous(t)
            .get(routes.users.me)
            .set("Authorization", `Bearer ${cookieValue(secondDevice).token}`)
        ).status,
      ).toBe(401);

      const rows = await db().select().from(sessions).where(eq(sessions.userId, target.user._id));
      expect(rows.every((row) => row.revokedReason === "admin_revoke")).toBe(true);

      const auditRows = await db()
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, "user.sessions_revoked"), eq(auditLog.entityId, target.user._id)),
        );
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]).toMatchObject({
        actorUserId: admin.user._id,
        entityType: "user",
        reason: "admin_revoke",
        after: { revoked: 2 },
      });
    });

    it("refuses an admin session revoke from a normal user and returns 404 for unknown accounts", async () => {
      const target = await registerUser(t);
      const response = await target.agent.post(routes.users.revokeSessions(target.user._id));
      expect(response.status).toBe(403);

      const admin = await registerAdmin(t);
      const missing = await admin.agent.post(
        routes.users.revokeSessions("11111111-1111-4111-8111-111111111111"),
      );
      expect(missing.status).toBe(404);
    });

    it("revokes every session when an account is suspended and does not restore them on reactivation", async () => {
      const { agent, user } = await registerUser(t);
      expect((await agent.get(routes.users.me)).status).toBe(200);

      await users().setStatus(user._id, "suspended");
      expect((await agent.get(routes.users.me)).status).toBe(401);

      const rows = await db().select().from(sessions).where(eq(sessions.userId, user._id));
      expect(rows.every((row) => row.revokedReason === "account_suspended")).toBe(true);
      expect(rows.every((row) => row.revokedAt !== null)).toBe(true);

      await users().setStatus(user._id, "active");
      expect((await agent.get(routes.users.me)).status).toBe(401);
    });
  });

  describe("session expiry", () => {
    it("rejects a session once it has been idle past the idle timeout", async () => {
      const { agent } = await registerUser(t);
      clock.advance(25);
      expect((await agent.get(routes.users.me)).status).toBe(200);

      // The request above slid the idle expiry to 10:55; the absolute expiry is 11:00.
      clock.advance(31);
      expect((await agent.get(routes.users.me)).status).toBe(401);
    });

    it("slides the idle timeout on activity but never past the absolute lifetime", async () => {
      const { agent } = await registerUser(t);
      clock.advance(20);
      expect((await agent.get(routes.users.me)).status).toBe(200);
      clock.advance(20);
      expect((await agent.get(routes.users.me)).status).toBe(200);

      // Idle would now run to 30 minutes from here, but the absolute one-hour cap wins.
      clock.advance(21);
      expect((await agent.get(routes.users.me)).status).toBe(401);
    });

    it("does not let an expired session refresh itself", async () => {
      const { agent, user } = await registerUser(t);
      clock.advance(61);
      expect((await agent.get(routes.users.me)).status).toBe(401);

      const [row] = await db().select().from(sessions).where(eq(sessions.userId, user._id));
      expect(row?.idleExpiresAt.toISOString()).toBe(clock.at(-31).toISOString());
    });
  });

  describe("password reset", () => {
    it("gives the same generic 202 to unknown, suspended and passwordless accounts", async () => {
      const unknown = await forget("nobody@example.test");
      expect(unknown.status).toBe(202);
      expect(unknown.body).toEqual({ message: FORGOT_PASSWORD_MESSAGE });

      const suspended = newCredentials();
      await users().createWithPassword({
        email: suspended.email,
        firstName: suspended.firstName,
        lastName: suspended.lastName,
        status: "suspended",
        passwordHash: bcrypt.hashSync(suspended.password, 4),
      });
      expect((await forget(suspended.email)).status).toBe(202);
      expect(
        await tokenRows((await users().findByEmail(suspended.email))!.id, "password_reset"),
      ).toHaveLength(0);

      const oauthEmail = "oauth-only@example.test";
      const oauthUser = await users().findOrCreateOAuthUser({
        email: oauthEmail,
        firstName: "OAuth",
        lastName: "Only",
      });
      expect((await forget(oauthEmail)).status).toBe(202);
      expect(await tokenRows(oauthUser.id, "password_reset")).toHaveLength(0);

      expect(await emailJobs("password_reset")).toHaveLength(0);
    });

    it("stores a hashed token and queues one reset email in the same transaction", async () => {
      const { credentials, user } = await registerUser(t);
      await db().delete(outboxEvents);

      const response = await forget(credentials.email);
      expect(response.status).toBe(202);
      expect(response.body).toEqual({ message: FORGOT_PASSWORD_MESSAGE });

      const rows = await tokenRows(user._id, "password_reset");
      expect(rows).toHaveLength(1);
      const row = rows[0]!;
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.email).toBe(credentials.email);
      expect(row.usedAt).toBeNull();
      expect(row.expiresAt.toISOString()).toBe(clock.at(15).toISOString());

      const jobs = await emailJobs("password_reset");
      expect(jobs).toHaveLength(1);
      const resetUrl = String((jobs[0]!.payload.data as { resetUrl?: string }).resetUrl ?? "");
      const rawToken = new URL(resetUrl).searchParams.get("token") ?? "";
      expect(rawToken).toMatch(OPAQUE_TOKEN_PATTERN);
      expect(row.tokenHash).toBe(sha256(rawToken));
      expect(resetUrl).toBe(`${FRONTEND}/reset-password?token=${rawToken}`);
      expect(jobs[0]!.payload.recipient).toBe(credentials.email);
    });

    it("rolls back the token when the reset email cannot be queued", async () => {
      const { credentials, user } = await registerUser(t);
      await db().delete(outboxEvents);
      vi.spyOn(notifications(), "queuePasswordReset").mockRejectedValueOnce(
        new Error("queue down"),
      );

      const response = await forget(credentials.email);
      expect(response.status).toBe(500);

      expect(await tokenRows(user._id, "password_reset")).toHaveLength(0);
      expect(await emailJobs("password_reset")).toHaveLength(0);
    });

    it("completes the full reset flow from the sandbox email and signs in with the new password", async () => {
      const { credentials, user, agent } = await registerUser(t);
      const otherDevice = await anonymous(t)
        .post(routes.auth.login)
        .send({ email: credentials.email, password: credentials.password });
      expect(otherDevice.status).toBe(200);
      const { token: otherToken } = cookieValue(otherDevice);

      const { job } = await requestResetToken(credentials.email);
      const message = await deliver(job.payload);
      expect(message.to).toBe(credentials.email);
      expect(message.subject).toMatch(/reset/i);
      const token = tokenFromLink(message, "reset-password");
      expect(sha256(token)).toBe((await tokenRows(user._id, "password_reset"))[0]!.tokenHash);

      expect((await agent.get(routes.users.me)).status).toBe(200);

      const response = await reset(token, NEW_PASSWORD);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ message: RESET_PASSWORD_MESSAGE });
      expect(cookieValue(response).raw).toMatch(/^session_id=;/);

      // Every existing session is revoked, not just the one that made the request.
      expect((await agent.get(routes.users.me)).status).toBe(401);
      expect(
        (await anonymous(t).get(routes.users.me).set("Authorization", `Bearer ${otherToken}`))
          .status,
      ).toBe(401);

      const oldLogin = await anonymous(t)
        .post(routes.auth.login)
        .send({ email: credentials.email, password: credentials.password });
      expect(oldLogin.status).toBe(400);

      const newLogin = await anonymous(t)
        .post(routes.auth.login)
        .send({ email: credentials.email, password: NEW_PASSWORD });
      expect(newLogin.status).toBe(200);
      expect(cookieValue(newLogin).token).toMatch(OPAQUE_TOKEN_PATTERN);

      const [row] = await tokenRows(user._id, "password_reset");
      expect(row?.usedAt).not.toBeNull();

      const reuse = await reset(token, "another-Good-Password-77");
      expect(reuse.status).toBe(400);
      expect(reuse.body.code).toBe("BAD_REQUEST");
    });

    it("invalidates an earlier reset token when a new one is issued", async () => {
      const { credentials } = await registerUser(t);
      const first = await requestResetToken(credentials.email);
      clock.advance(1);
      const second = await requestResetToken(credentials.email);

      expect((await reset(first.token, NEW_PASSWORD)).status).toBe(400);
      expect((await reset(second.token, NEW_PASSWORD)).status).toBe(200);
    });

    it("rejects an expired reset token", async () => {
      const { credentials } = await registerUser(t);
      const { token } = await requestResetToken(credentials.email);

      clock.advance(16);
      const response = await reset(token, NEW_PASSWORD);
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("BAD_REQUEST");
    });

    it("rejects malformed tokens before any database work and rejects unknown tokens", async () => {
      const malformed = await reset("too-short", NEW_PASSWORD);
      expect(malformed.status).toBe(400);
      expect(malformed.body.code).toBe("VALIDATION_FAILED");
      expect(malformed.body.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: "token" })]),
      );

      const unknown = await reset("a".repeat(43), NEW_PASSWORD);
      expect(unknown.status).toBe(400);
      expect(unknown.body.code).toBe("BAD_REQUEST");
    });

    it("rejects a common password without consuming the token", async () => {
      const { credentials } = await registerUser(t);
      const { token } = await requestResetToken(credentials.email);

      const rejected = await reset(token, "password123");
      expect(rejected.status).toBe(400);
      expect(rejected.body.code).toBe("VALIDATION_FAILED");
      expect(rejected.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: "password", message: COMMON_PASSWORD_MESSAGE }),
        ]),
      );

      const accepted = await reset(token, NEW_PASSWORD);
      expect(accepted.status).toBe(200);
    });

    it("rejects the account's email name as a password and rolls back token consumption", async () => {
      const email = "zephyrfalcon@example.test";
      const { user } = await registerUser(t, { email, password: PASSWORD });
      const { token } = await requestResetToken(email);

      const rejected = await reset(token, "zephyrfalcon");
      expect(rejected.status).toBe(400);
      expect(rejected.body.code).toBe("VALIDATION_FAILED");
      expect(rejected.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: "password", message: COMMON_PASSWORD_MESSAGE }),
        ]),
      );

      const [row] = await tokenRows(user._id, "password_reset");
      expect(row?.usedAt).toBeNull();

      const accepted = await reset(token, NEW_PASSWORD);
      expect(accepted.status).toBe(200);
    });

    it("cannot use a verification token to reset a password", async () => {
      await registerUser(t);
      const job = (await emailJobs("email_verification"))[0]!;
      const message = await deliver(job.payload);
      const verificationToken = tokenFromLink(message, "verify-email");

      const response = await reset(verificationToken, NEW_PASSWORD);
      expect(response.status).toBe(400);
    });
  });

  describe("email verification", () => {
    it("queues a verification token and email at registration, and sets emailVerifiedAt once", async () => {
      const credentials = newCredentials();
      const response = await anonymous(t).post(routes.auth.register).send(credentials);
      expect(response.status).toBe(201);
      const userId = String(response.body._id);
      const { token: sessionToken } = cookieValue(response);

      const rows = await tokenRows(userId, "email_verification");
      expect(rows).toHaveLength(1);
      expect(rows[0]!.expiresAt.toISOString()).toBe(clock.at(120).toISOString());

      const jobs = await emailJobs("email_verification");
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.payload.recipient).toBe(credentials.email);
      const verifyUrl = new URL(
        String((jobs[0]!.payload.data as { verifyUrl?: string }).verifyUrl ?? ""),
      );
      expect(verifyUrl.origin).toBe(FRONTEND);
      expect(verifyUrl.pathname).toBe("/verify-email");
      expect(verifyUrl.searchParams.get("token") ?? "").toMatch(OPAQUE_TOKEN_PATTERN);
      const rawToken = verifyUrl.searchParams.get("token") ?? "";
      expect(rows[0]!.tokenHash).toBe(sha256(rawToken));

      const message = await deliver(jobs[0]!.payload);
      const token = tokenFromLink(message, "verify-email");
      expect(token).toBe(rawToken);

      const verified = await verify(token);
      expect(verified.status).toBe(200);
      expect(verified.body).toEqual({ message: VERIFY_EMAIL_MESSAGE });

      const user = await users().findById(userId);
      expect(user?.emailVerifiedAt).toBeInstanceOf(Date);

      // The session issued at registration is unaffected by verification.
      expect(
        (await anonymous(t).get(routes.users.me).set("Authorization", `Bearer ${sessionToken}`))
          .status,
      ).toBe(200);

      const reuse = await verify(token);
      expect(reuse.status).toBe(400);
      expect(reuse.body.code).toBe("BAD_REQUEST");
    });

    it("rejects an expired verification token", async () => {
      const credentials = newCredentials();
      const response = await anonymous(t).post(routes.auth.register).send(credentials);
      const userId = String(response.body._id);
      const jobs = await emailJobs("email_verification");
      const message = await deliver(jobs[0]!.payload);
      const token = tokenFromLink(message, "verify-email");

      clock.advance(121);
      expect((await verify(token)).status).toBe(400);
      expect((await users().findById(userId))?.emailVerifiedAt).toBeNull();
    });

    it("rejects malformed and unknown verification tokens", async () => {
      const malformed = await verify("not-a-token");
      expect(malformed.status).toBe(400);
      expect(malformed.body.code).toBe("VALIDATION_FAILED");

      const unknown = await verify("b".repeat(43));
      expect(unknown.status).toBe(400);
      expect(unknown.body.code).toBe("BAD_REQUEST");
    });

    it("cannot verify an email with a password reset token", async () => {
      const { credentials } = await registerUser(t);
      const { token } = await requestResetToken(credentials.email);
      expect((await verify(token)).status).toBe(400);
    });

    it("rolls back registration when the verification email cannot be queued", async () => {
      const credentials = newCredentials();
      vi.spyOn(notifications(), "queueEmailVerification").mockRejectedValueOnce(
        new Error("queue down"),
      );

      const response = await anonymous(t).post(routes.auth.register).send(credentials);
      expect(response.status).toBe(500);

      expect(await users().findByEmail(credentials.email)).toBeUndefined();
      expect(await emailJobs("email_verification")).toHaveLength(0);
    });
  });

  describe("configurable cookies", () => {
    const withApp = async (env: Record<string, string>, run: (app: TestApp) => Promise<void>) => {
      // Clear the suite-wide overrides first so the app sees real defaults unless the case sets them.
      const saved = Object.fromEntries(Object.keys(MAIN_ENV).map((key) => [key, process.env[key]]));
      for (const key of Object.keys(MAIN_ENV)) delete process.env[key];
      const restore = withEnv(env);
      const app = await createTestApp({ resetDatabase: false });
      try {
        await run(app);
      } finally {
        await app.close();
        restore();
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    };

    const registerWith = (app: TestApp) =>
      anonymous(app).post(routes.auth.register).send(newCredentials());

    it("uses localhost-friendly defaults outside production", async () => {
      await withApp({}, async (app) => {
        const response = await registerWith(app);
        expect(response.status).toBe(201);
        const { raw, token } = cookieValue(response);
        expect(token).toMatch(OPAQUE_TOKEN_PATTERN);
        expect(raw).toContain("Max-Age=604800");
        expect(raw).toContain("Path=/");
        expect(raw).toMatch(/HttpOnly/i);
        expect(raw).toMatch(/SameSite=Lax/i);
        expect(raw).not.toMatch(/Secure/i);
        expect(raw).not.toMatch(/Domain=/i);
      });
    });

    it("honours a __Host- cookie name, secure flag, strict SameSite and absolute lifetime", async () => {
      await withApp(
        {
          SESSION_COOKIE_NAME: "__Host-hotel_session",
          SESSION_COOKIE_SECURE: "true",
          SESSION_COOKIE_SAME_SITE: "strict",
          SESSION_ABSOLUTE_TIMEOUT_HOURS: "2",
        },
        async (app) => {
          const response = await registerWith(app);
          expect(response.status).toBe(201);
          const { raw, token } = cookieValue(response, "__Host-hotel_session");
          expect(token).toMatch(OPAQUE_TOKEN_PATTERN);
          expect(raw).toContain("Max-Age=7200");
          expect(raw).toContain("Path=/");
          expect(raw).toMatch(/HttpOnly/i);
          expect(raw).toMatch(/Secure/i);
          expect(raw).toMatch(/SameSite=Strict/i);
          expect(raw).not.toMatch(/Domain=/i);

          const logout = await anonymous(app).post(routes.auth.logout);
          expect(logout.status).toBe(204);
          const cleared = cookieValue(logout, "__Host-hotel_session");
          expect(cleared.raw).toContain("Max-Age=0");
          expect(cleared.raw).toMatch(/Secure/i);
        },
      );
    });

    it("supports sibling subdomains with a shared cookie domain", async () => {
      await withApp(
        {
          SESSION_COOKIE_NAME: "hotel_session",
          SESSION_COOKIE_SECURE: "true",
          SESSION_COOKIE_SAME_SITE: "lax",
          COOKIE_DOMAIN: ".example.test",
        },
        async (app) => {
          const response = await registerWith(app);
          expect(response.status).toBe(201);
          const { raw, token } = cookieValue(response, "hotel_session");
          expect(token).toMatch(OPAQUE_TOKEN_PATTERN);
          expect(raw).toContain("Domain=.example.test");
          expect(raw).toContain("Path=/");
          expect(raw).toMatch(/HttpOnly/i);
          expect(raw).toMatch(/Secure/i);
          expect(raw).toMatch(/SameSite=Lax/i);

          const me = await anonymous(app)
            .get(routes.users.me)
            .set("Authorization", `Bearer ${token}`);
          expect(me.status).toBe(200);
        },
      );
    });
  });
});
