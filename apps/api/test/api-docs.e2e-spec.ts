import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-app";
import { UsersRepository } from "../src/database/repositories/users.repository";
import { anonymous, newCredentials, withEnv } from "./support/helpers";
import { routes } from "./support/routes";

const JSON_DOC = "/api-docs-json";
const UI = "/api-docs/";

describe("API documentation", () => {
  let t: TestApp | undefined;
  let restoreEnv: (() => void) | undefined;

  afterEach(async () => {
    await t?.close();
    restoreEnv?.();
    t = undefined;
    restoreEnv = undefined;
  });

  const boot = async (env: Record<string, string>) => {
    restoreEnv = withEnv(env);
    t = await createTestApp({ docs: true });
    return t;
  };

  /**
   * Creates a user and keeps the opaque session token from the register response. The token is
   * read from `Set-Cookie` so it works even in production where the cookie is `Secure` and the
   * plain-HTTP test client would not send it back.
   */
  const createUser = async (app: TestApp, role: "user" | "admin" = "user") => {
    const credentials = newCredentials();
    const res = await anonymous(app).post(routes.auth.register).send(credentials);
    if (res.status !== 201) {
      throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
    }
    const id = String(res.body._id);
    const setCookie = (res.headers["set-cookie"] as unknown as string[]) ?? [];
    const raw = setCookie.find((cookie) => cookie.startsWith("session_id="));
    const token = raw?.split(";")[0].slice("session_id=".length) ?? "";
    if (!token) throw new Error("register did not set a session cookie");
    if (role === "admin") {
      await app.app.get(UsersRepository).updateRole(id, role);
    }
    return { id, token };
  };

  const withBearer = (app: TestApp, path: string, token: string) =>
    anonymous(app).get(path).set("Authorization", `Bearer ${token}`);

  describe("outside production", () => {
    it("is available without signing in", async () => {
      const app = await boot({});

      const doc = await anonymous(app).get(JSON_DOC);
      expect(doc.status).toBe(200);
      expect(doc.body.openapi).toMatch(/^3\./);
      expect(Object.keys(doc.body.paths)).toContain(routes.hotels.list);

      expect((await anonymous(app).get(UI)).status).toBe(200);
    });

    it("serves one document per audience with only that audience's routes", async () => {
      const app = await boot({});
      const cases = [
        {
          audience: "public",
          includes: routes.hotels.list,
          excludes: routes.users.list,
        },
        {
          audience: "manage",
          includes: routes.myHotels.list,
          excludes: routes.hotels.list,
        },
        {
          audience: "admin",
          includes: routes.users.list,
          excludes: routes.hotels.list,
        },
        {
          audience: "partner",
          includes: routes.partner.capabilities,
          excludes: routes.hotels.list,
        },
      ] as const;

      for (const { audience, includes, excludes } of cases) {
        const res = await anonymous(app).get(`/api/docs/${audience}-json`);
        expect(res.status, audience).toBe(200);
        const paths = Object.keys(res.body.paths);
        expect(paths, audience).toContain(includes);
        expect(paths, audience).not.toContain(excludes);
      }
    });

    it("can be switched off with ENABLE_API_DOCS=false", async () => {
      const app = await boot({ ENABLE_API_DOCS: "false" });

      expect((await anonymous(app).get(JSON_DOC)).status).toBe(404);
      expect((await anonymous(app).get(UI)).status).toBe(404);
    });
  });

  describe("in production", () => {
    const production = {
      NODE_ENV: "production",
      SUPPLIER_CREDENTIAL_KEYS: JSON.stringify({
        "test-key": Buffer.alloc(32, 7).toString("base64"),
      }),
      SUPPLIER_CREDENTIAL_ACTIVE_KEY_ID: "test-key",
    };

    it("is disabled unless ENABLE_API_DOCS=true", async () => {
      const app = await boot(production);

      for (const path of [
        UI,
        "/api-docs",
        JSON_DOC,
        "/api-docs-yaml",
        "/api/docs/public",
        "/api/docs/public-json",
        "/api/docs/admin-json",
      ]) {
        const res = await anonymous(app).get(path);
        expect(res.status, path).toBe(404);
      }
    });

    it("stays disabled when ENABLE_API_DOCS=false", async () => {
      const app = await boot({ ...production, ENABLE_API_DOCS: "false" });
      expect((await anonymous(app).get(JSON_DOC)).status).toBe(404);
    });

    describe("when enabled", () => {
      const enabled = { ...production, ENABLE_API_DOCS: "true" };

      it("refuses anonymous visitors and invalid sessions", async () => {
        const app = await boot(enabled);

        for (const path of [
          UI,
          JSON_DOC,
          "/api-docs-yaml",
          "/api/docs/public-json",
          "/api/docs/admin-json",
        ]) {
          const res = await anonymous(app).get(path);
          expect(res.status, path).toBe(401);
          expect(res.headers["content-type"]).toMatch(/problem\+json/);
          expect(res.body.code).toBe("UNAUTHENTICATED");
        }

        expect((await withBearer(app, JSON_DOC, "nonsense")).status).toBe(401);
      });

      it("refuses signed-in users who are not admins", async () => {
        const app = await boot(enabled);
        const user = await createUser(app);

        const res = await withBearer(app, JSON_DOC, user.token);

        expect(res.status).toBe(403);
        expect(res.body.code).toBe("FORBIDDEN");
      });

      it("serves the documentation to an admin, by bearer token or session cookie", async () => {
        const app = await boot(enabled);
        const admin = await createUser(app, "admin");

        const viaBearer = await withBearer(app, JSON_DOC, admin.token);
        expect(viaBearer.status).toBe(200);
        expect(viaBearer.body.openapi).toMatch(/^3\./);

        const viaCookie = await anonymous(app).get(UI).set("Cookie", `session_id=${admin.token}`);
        expect(viaCookie.status).toBe(200);
      });

      it("refuses a deactivated admin and a token for a session that does not exist", async () => {
        const app = await boot(enabled);
        const admin = await createUser(app, "admin");
        await app.app.get(UsersRepository).setStatus(admin.id, "suspended");

        expect((await withBearer(app, JSON_DOC, admin.token)).status).toBe(401);

        const ghost = randomBytes(32).toString("base64url");
        expect((await withBearer(app, JSON_DOC, ghost)).status).toBe(401);
      });

      it("refuses a valid-looking token that is not a live session", async () => {
        const app = await boot(enabled);
        const token = randomBytes(32).toString("base64url");

        expect((await withBearer(app, JSON_DOC, token)).status).toBe(401);
      });

      it("leaves the product API unaffected", async () => {
        const app = await boot(enabled);
        expect((await anonymous(app).get(routes.health)).status).toBe(200);
      });
    });
  });
});
