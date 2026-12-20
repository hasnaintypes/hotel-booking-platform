import { describe, expect, it, vi } from "vitest";
import { resolveApiSentryUploadConfig, uploadApiSourcemaps } from "./sentry-upload-config";

const { createSentrySDK, upload } = vi.hoisted(() => {
  const upload = vi.fn().mockResolvedValue({});
  const createSentrySDK = vi.fn(() => ({ sourcemap: { upload } }));
  return { createSentrySDK, upload };
});

vi.mock("sentry", () => ({ default: createSentrySDK }));

const baseEnv = {
  SENTRY_AUTH_TOKEN: "sntrys_test",
  SENTRY_ORG: "acme",
  SENTRY_PROJECT_API: "hotel-booking-api",
  APP_RELEASE: "1.2.3",
};

describe("resolveApiSentryUploadConfig", () => {
  it("resolves the upload settings with the default dist directory", () => {
    expect(resolveApiSentryUploadConfig(baseEnv)).toEqual({
      authToken: "sntrys_test",
      org: "acme",
      project: "hotel-booking-api",
      release: "1.2.3",
      directory: "dist",
    });
  });

  it("prefers SENTRY_PROJECT_API and falls back to SENTRY_PROJECT", () => {
    expect(
      resolveApiSentryUploadConfig(
        { ...baseEnv, SENTRY_PROJECT: "shared", SENTRY_PROJECT_API: "api-project" },
        "/app/apps/api/dist",
      )?.project,
    ).toBe("api-project");

    expect(
      resolveApiSentryUploadConfig({
        ...baseEnv,
        SENTRY_PROJECT: "shared",
        SENTRY_PROJECT_API: undefined,
      })?.project,
    ).toBe("shared");
  });

  it.each([["SENTRY_AUTH_TOKEN"], ["SENTRY_ORG"], ["SENTRY_PROJECT_API"], ["APP_RELEASE"]])(
    "skips upload when %s is missing",
    (key) => {
      const env: Record<string, string | undefined> = { ...baseEnv, [key]: undefined };
      expect(resolveApiSentryUploadConfig(env)).toBeUndefined();
    },
  );

  it("treats whitespace-only values as missing", () => {
    expect(resolveApiSentryUploadConfig({ ...baseEnv, SENTRY_ORG: "   " })).toBeUndefined();
  });

  it.each(["development", "local-compose"])("skips placeholder release %s", (release) => {
    expect(resolveApiSentryUploadConfig({ ...baseEnv, APP_RELEASE: release })).toBeUndefined();
  });

  it("trims values and includes an optional self-hosted URL", () => {
    expect(
      resolveApiSentryUploadConfig(
        {
          ...baseEnv,
          SENTRY_AUTH_TOKEN: " sntrys_test ",
          SENTRY_ORG: " acme ",
          SENTRY_URL: " https://sentry.example.com ",
        },
        "/app/apps/api/dist",
      ),
    ).toEqual({
      authToken: "sntrys_test",
      org: "acme",
      project: "hotel-booking-api",
      release: "1.2.3",
      directory: "/app/apps/api/dist",
      url: "https://sentry.example.com",
    });
  });
});

describe("uploadApiSourcemaps", () => {
  it("uploads through the Sentry CLI SDK without exposing the token in options beyond auth", async () => {
    await uploadApiSourcemaps({
      authToken: "sntrys_test",
      org: "acme",
      project: "hotel-booking-api",
      release: "1.2.3",
      directory: "/app/apps/api/dist",
      url: "https://sentry.example.com",
    });

    expect(createSentrySDK).toHaveBeenCalledWith({
      token: "sntrys_test",
      org: "acme",
      project: "hotel-booking-api",
      url: "https://sentry.example.com",
    });
    expect(upload).toHaveBeenCalledWith({
      directory: "/app/apps/api/dist",
      release: "1.2.3",
    });
  });
});
