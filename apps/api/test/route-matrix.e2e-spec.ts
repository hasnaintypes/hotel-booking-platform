import { randomUUID } from "node:crypto";
import { problemDetailsSchema, problemType } from "@hotel-booking/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROUTE_TABLE } from "../src/common/routing/route-table";
import { createTestApp, type TestApp } from "./support/create-app";
import { anonymous } from "./support/helpers";
import { routes } from "./support/routes";
import { expectedCodes, UUID_RE } from "./support/status-matrix";

const id = randomUUID();
const hotelId = randomUUID();

type Case = {
  name: string;
  method: "get" | "post" | "put" | "patch" | "delete";
  path: string;
  status: number;
  /** Known gap with the milestone that closes it. */
  deviation?: string;
};

/**
 * The anonymous status for every route. Protected routes stop at the guard (401) before
 * validation or business logic, so this table is a cheap contract test for the whole surface.
 *
 * Remaining deviations, fixed when their routes are rebuilt:
 * - `POST /api/v1/bookings/:id/reviews` and rollup creation have no `Location` because neither
 *   resource has a GET-by-id route yet.
 */
const MATRIX: Case[] = [
  { name: "liveness", method: "get", path: routes.health, status: 200 },
  { name: "readiness", method: "get", path: routes.healthReady, status: 200 },
  { name: "prometheus metrics", method: "get", path: routes.metrics, status: 200 },
  { name: "stripe webhook", method: "post", path: routes.webhooks.stripe, status: 400 },
  { name: "email webhook", method: "post", path: routes.webhooks.email("resend"), status: 400 },
  {
    name: "notification preferences",
    method: "get",
    path: routes.notifications.preferences,
    status: 401,
  },
  {
    name: "update notification preferences",
    method: "patch",
    path: routes.notifications.preferences,
    status: 401,
  },
  {
    name: "unsubscribe",
    method: "post",
    path: routes.notifications.unsubscribe,
    status: 400,
  },
  { name: "detailed health", method: "get", path: routes.healthDetailed, status: 401 },
  { name: "job metrics", method: "get", path: routes.jobs, status: 401 },
  { name: "dead-letter jobs", method: "get", path: routes.system.deadLetter, status: 401 },
  {
    name: "retry dead-letter job",
    method: "post",
    path: routes.system.retryDeadLetter("email", id),
    status: 401,
  },
  {
    name: "discard dead-letter job",
    method: "delete",
    path: routes.system.discardDeadLetter("email", id),
    status: 401,
  },
  { name: "audit log", method: "get", path: routes.auditLog, status: 401 },

  { name: "register", method: "post", path: routes.auth.register, status: 400 },
  { name: "login", method: "post", path: routes.auth.login, status: 400 },
  { name: "logout", method: "post", path: routes.auth.logout, status: 204 },
  { name: "logout everywhere", method: "post", path: routes.auth.logoutAll, status: 401 },
  { name: "forgot password", method: "post", path: routes.auth.forgotPassword, status: 400 },
  { name: "reset password", method: "post", path: routes.auth.resetPassword, status: 400 },
  { name: "verify email", method: "post", path: routes.auth.verifyEmail, status: 400 },
  { name: "google start", method: "get", path: routes.auth.google, status: 302 },
  { name: "google callback", method: "get", path: routes.auth.googleCallback, status: 302 },

  { name: "current user", method: "get", path: routes.users.me, status: 401 },
  { name: "update current user", method: "patch", path: routes.users.me, status: 401 },
  { name: "data export", method: "get", path: routes.privacy.dataExport, status: 401 },
  { name: "delete account", method: "delete", path: routes.privacy.deleteAccount, status: 401 },
  { name: "list users", method: "get", path: routes.users.list, status: 401 },
  { name: "update user", method: "patch", path: routes.users.role(id), status: 401 },
  {
    name: "revoke user sessions",
    method: "post",
    path: routes.users.revokeSessions(id),
    status: 401,
  },

  { name: "list hotels", method: "get", path: routes.hotels.list, status: 200 },
  { name: "list admin hotels", method: "get", path: routes.hotels.adminList, status: 401 },
  {
    name: "admin hotel detail",
    method: "get",
    path: routes.hotels.adminById(hotelId),
    status: 401,
  },
  { name: "suggest hotels", method: "get", path: routes.hotels.suggest, status: 200 },
  { name: "search hotels", method: "get", path: routes.hotels.search, status: 200 },
  { name: "hotel detail", method: "get", path: routes.hotels.byId(hotelId), status: 404 },
  {
    name: "hotel detail invalid id",
    method: "get",
    path: routes.hotels.byId("not-an-id"),
    status: 400,
  },
  {
    name: "set hotel active",
    method: "patch",
    path: routes.hotels.adminById(hotelId),
    status: 401,
  },
  { name: "create offer", method: "post", path: routes.offers.create, status: 401 },
  { name: "search offers", method: "get", path: routes.offers.search, status: 401 },
  { name: "check quote", method: "post", path: routes.quotes.create, status: 401 },
  { name: "list bookings", method: "get", path: routes.bookings.list, status: 401 },
  { name: "my bookings", method: "get", path: routes.bookings.myBookings, status: 401 },
  { name: "create booking", method: "post", path: routes.bookings.create, status: 401 },
  {
    name: "bookings for hotel",
    method: "get",
    path: routes.bookings.forHotel(hotelId),
    status: 401,
  },
  { name: "booking detail", method: "get", path: routes.bookings.byId(id), status: 401 },
  {
    name: "booking detail by public reference",
    method: "get",
    path: routes.bookings.byReference("a".repeat(32)),
    status: 401,
  },
  { name: "cancel booking", method: "post", path: routes.bookings.cancel(id), status: 401 },
  {
    name: "booking voucher",
    method: "get",
    path: routes.bookings.voucher(id),
    status: 400,
  },
  {
    name: "admin cancel booking",
    method: "post",
    path: routes.bookings.adminCancel(id),
    status: 401,
  },
  { name: "admin booking detail", method: "get", path: routes.bookings.adminById(id), status: 401 },
  {
    name: "admin retry booking",
    method: "post",
    path: routes.bookings.adminRetry(id),
    status: 401,
  },
  {
    name: "admin mark booking reviewed",
    method: "post",
    path: routes.bookings.adminReview(id),
    status: 401,
  },
  {
    name: "admin list discrepancies",
    method: "get",
    path: routes.reconciliation.discrepancies,
    status: 401,
  },
  {
    name: "admin update discrepancy",
    method: "patch",
    path: routes.reconciliation.discrepancy(id),
    status: 401,
  },

  { name: "list reviews", method: "get", path: routes.reviews.list, status: 401 },
  { name: "hotel reviews", method: "get", path: routes.reviews.byHotel(hotelId), status: 200 },
  {
    name: "hotel review summary",
    method: "get",
    path: routes.reviews.summary(hotelId),
    status: 200,
  },
  { name: "create review", method: "post", path: routes.reviews.create(id), status: 401 },

  { name: "insights dashboard", method: "get", path: routes.insights.dashboard, status: 401 },
  { name: "insights forecast", method: "get", path: routes.insights.forecast, status: 401 },
  { name: "insights system stats", method: "get", path: routes.insights.systemStats, status: 401 },
  { name: "list rollups", method: "get", path: routes.insights.rollups, status: 401 },
  { name: "create rollup", method: "post", path: routes.insights.rollups, status: 401 },

  { name: "ai suggestions", method: "post", path: routes.ai.suggest, status: 401 },
  { name: "list suppliers", method: "get", path: routes.suppliers.list, status: 401 },
  { name: "create supplier", method: "post", path: routes.suppliers.list, status: 401 },
  { name: "supplier detail", method: "get", path: routes.suppliers.byId(id), status: 401 },
  { name: "update supplier", method: "patch", path: routes.suppliers.byId(id), status: 401 },
  {
    name: "update supplier config",
    method: "patch",
    path: routes.suppliers.config(id, "production"),
    status: 401,
  },
  {
    name: "supplier health check",
    method: "post",
    path: routes.suppliers.healthCheck(id, "production"),
    status: 401,
  },
  {
    name: "rotate supplier credential",
    method: "post",
    path: routes.suppliers.rotateCredential(id),
    status: 401,
  },
  {
    name: "retire supplier credential",
    method: "post",
    path: routes.suppliers.retireCredential(id, hotelId),
    status: 401,
  },
  {
    name: "supplier kill switch overview",
    method: "get",
    path: routes.supplierKillSwitches.overview,
    status: 401,
  },
  {
    name: "global supplier kill switch",
    method: "patch",
    path: routes.supplierKillSwitches.global,
    status: 401,
  },
  {
    name: "supplier kill switch override",
    method: "patch",
    path: routes.supplierKillSwitches.supplier(id),
    status: 401,
  },
  { name: "list pricing rules", method: "get", path: routes.pricing.list, status: 401 },
  { name: "create pricing rule", method: "post", path: routes.pricing.list, status: 401 },
  { name: "preview pricing rule", method: "post", path: routes.pricing.preview, status: 401 },
  { name: "pricing rule detail", method: "get", path: routes.pricing.byId(id), status: 401 },
  { name: "update pricing rule", method: "patch", path: routes.pricing.byId(id), status: 401 },
  { name: "partner capabilities", method: "get", path: routes.partner.capabilities, status: 200 },

  { name: "list my hotels", method: "get", path: routes.myHotels.list, status: 401 },
  { name: "create my hotel", method: "post", path: routes.myHotels.list, status: 401 },
  { name: "my hotel detail", method: "get", path: routes.myHotels.byId(hotelId), status: 401 },
  {
    name: "set my hotel active",
    method: "patch",
    path: routes.myHotels.active(hotelId),
    status: 401,
  },
  { name: "update my hotel", method: "patch", path: routes.myHotels.byId(hotelId), status: 401 },
  {
    name: "add my hotel images",
    method: "post",
    path: routes.myHotels.images(hotelId),
    status: 401,
  },
  {
    name: "remove my hotel image",
    method: "delete",
    path: routes.myHotels.images(hotelId),
    status: 401,
  },
  { name: "my hotel stats", method: "get", path: routes.myHotels.stats(hotelId), status: 401 },
];

describe("route status matrix", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it("covers the whole routed surface", () => {
    const segmentsOf = (path: string) => path.split("?")[0].split("/").filter(Boolean);
    const matches = (route: string[], path: string) => {
      const segments = segmentsOf(path);
      return (
        route.length === segments.length &&
        route.every((segment, index) => segment.startsWith(":") || segment === segments[index])
      );
    };

    const missing = ROUTE_TABLE.filter(
      (route) =>
        !MATRIX.some(
          (item) =>
            item.method.toUpperCase() === route.method && matches(route.segments, item.path),
        ),
    );
    expect(missing).toEqual([]);
  });

  it.each(MATRIX)("$name", async ({ method, path, status }) => {
    const res = await anonymous(t)[method](path);
    expect(res.status, `${method.toUpperCase()} ${path}`).toBe(status);

    const requestId = res.headers["x-request-id"];
    expect(requestId, "every response is correlated").toMatch(UUID_RE);

    if (status >= 400) {
      // Every failure answers in the ADR-024 problem shape, with a code the matrix allows.
      expect(res.headers["content-type"], "problem+json").toMatch(/application\/problem\+json/);
      const problem = problemDetailsSchema.parse(res.body);
      expect(problem.status).toBe(status);
      expect(problem.instance).toBe(path);
      expect(problem.type).toBe(problemType(problem.code));
      expect(expectedCodes(status)).toContain(problem.code);
      expect(problem.requestId).toBe(requestId);
      expect(problem.message).toBe(problem.detail);
      expect(problem.title.length).toBeGreaterThan(0);
    } else {
      expect(res.headers["content-type"] ?? "").not.toMatch(/problem\+json/);
    }
  });

  it("sends the rate-limit headers on ordinary responses", async () => {
    const res = await anonymous(t).get(routes.hotels.list).expect(200);

    expect(Number(res.headers["x-ratelimit-limit"])).toBeGreaterThan(0);
    expect(Number(res.headers["x-ratelimit-remaining"])).toBeGreaterThanOrEqual(0);
    expect(Number(res.headers["x-ratelimit-reset"])).toBeGreaterThan(0);
  });

  it("answers a known path with the wrong method with 405 and Allow", async () => {
    const res = await anonymous(t).delete(routes.hotels.list).expect(405);

    expect(res.headers.allow).toContain("GET");
    expect(res.body.code).toBe("METHOD_NOT_ALLOWED");
  });
});
