import { describe, expect, it } from "vitest";
import { resolveSentryBuildConfig } from "./sentry-sourcemaps";

const baseEnv = {
  SENTRY_AUTH_TOKEN: "sntrys_test",
  SENTRY_ORG: "acme",
  SENTRY_PROJECT_ADMIN: "hotel-booking-admin",
  VITE_APP_RELEASE: "admin@1.2.3",
};

describe("resolveSentryBuildConfig", () => {
  it("resolves the upload settings for the admin app", () => {
    expect(resolveSentryBuildConfig(baseEnv, "admin")).toEqual({
      authToken: "sntrys_test",
      org: "acme",
      project: "hotel-booking-admin",
      release: "admin@1.2.3",
    });
  });

  it("prefers the per-app project and falls back to SENTRY_PROJECT", () => {
    expect(
      resolveSentryBuildConfig(
        {
          ...baseEnv,
          SENTRY_PROJECT: "shared-project",
          SENTRY_PROJECT_ADMIN: "hotel-booking-admin",
        },
        "admin",
      )?.project,
    ).toBe("hotel-booking-admin");
  });

  it("falls back to SENTRY_PROJECT", () => {
    expect(
      resolveSentryBuildConfig(
        {
          ...baseEnv,
          SENTRY_PROJECT: "shared-project",
          SENTRY_PROJECT_ADMIN: undefined,
        },
        "admin",
      )?.project,
    ).toBe("shared-project");
  });

  it.each([["SENTRY_AUTH_TOKEN"], ["SENTRY_ORG"], ["SENTRY_PROJECT_ADMIN"], ["VITE_APP_RELEASE"]])(
    "skips upload when %s is missing",
    (key) => {
      const env: Record<string, string | undefined> = { ...baseEnv, [key]: undefined };
      expect(resolveSentryBuildConfig(env, "admin")).toBeUndefined();
    },
  );

  it("treats whitespace-only values as missing", () => {
    expect(resolveSentryBuildConfig({ ...baseEnv, SENTRY_ORG: "   " }, "admin")).toBeUndefined();
  });

  it.each(["development", "local-compose"])("skips placeholder release %s", (release) => {
    expect(
      resolveSentryBuildConfig({ ...baseEnv, VITE_APP_RELEASE: release }, "admin"),
    ).toBeUndefined();
  });

  it("trims values and includes an optional self-hosted URL", () => {
    expect(
      resolveSentryBuildConfig(
        {
          ...baseEnv,
          SENTRY_AUTH_TOKEN: " sntrys_test ",
          SENTRY_ORG: " acme ",
          SENTRY_URL: " https://sentry.example.com ",
        },
        "admin",
      ),
    ).toEqual({
      authToken: "sntrys_test",
      org: "acme",
      project: "hotel-booking-admin",
      release: "admin@1.2.3",
      url: "https://sentry.example.com",
    });
  });
});
