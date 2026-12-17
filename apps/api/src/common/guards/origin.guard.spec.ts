import { ForbiddenException, type ExecutionContext } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { describe, expect, it } from "vitest";
import { OriginGuard } from "./origin.guard";

const TRUSTED = "https://app.example.test";
const UNTRUSTED = "https://evil.example";

const createGuard = () =>
  new OriginGuard(
    new ConfigService({
      nodeEnv: "test",
      frontendUrl: "https://frontend.example.test",
      adminUrl: "https://admin.example.test",
      backendUrl: "https://api.example.test",
    }),
  );

const contextFor = (request: {
  method: string;
  headers?: Record<string, string | undefined>;
}): ExecutionContext =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ method: request.method, headers: request.headers ?? {} }),
    }),
  }) as unknown as ExecutionContext;

describe("OriginGuard", () => {
  const guard = createGuard();

  it.each(["GET", "HEAD", "OPTIONS"])("exempts safe method %s", (method) => {
    expect(
      guard.canActivate(
        contextFor({
          method,
          headers: { origin: UNTRUSTED, referer: `${UNTRUSTED}/page` },
        }),
      ),
    ).toBe(true);
  });

  it("allows an unsafe request from an allowed Origin", () => {
    expect(
      guard.canActivate(contextFor({ method: "POST", headers: { origin: TRUSTED } })),
    ).toBe(true);
  });

  it("allows an unsafe request from the configured frontend origin", () => {
    expect(
      guard.canActivate(
        contextFor({
          method: "PATCH",
          headers: { origin: "https://frontend.example.test" },
        }),
      ),
    ).toBe(true);
  });

  it("allows an unsafe request from an allowed Referer origin", () => {
    expect(
      guard.canActivate(
        contextFor({ method: "DELETE", headers: { referer: `${TRUSTED}/account` } }),
      ),
    ).toBe(true);
  });

  it("rejects an unsafe request from an untrusted Origin", () => {
    expect(() =>
      guard.canActivate(contextFor({ method: "POST", headers: { origin: UNTRUSTED } })),
    ).toThrow(new ForbiddenException("Request origin not allowed"));
  });

  it("rejects an unsafe request with a malformed/opaque Origin", () => {
    for (const origin of ["null", "not-a-url", "https://evil.example/"]) {
      expect(() =>
        guard.canActivate(contextFor({ method: "POST", headers: { origin } })),
      ).toThrow(ForbiddenException);
    }
  });

  it("rejects an unsafe request from an untrusted Referer", () => {
    expect(() =>
      guard.canActivate(
        contextFor({ method: "POST", headers: { referer: `${UNTRUSTED}/page` } }),
      ),
    ).toThrow(new ForbiddenException("Request origin not allowed"));
  });

  it("exempts an unsafe request that carries neither Origin nor Referer (documented exemption)", () => {
    expect(guard.canActivate(contextFor({ method: "POST" }))).toBe(true);
  });

  it("exempts Bearer-authenticated requests regardless of Origin or Referer", () => {
    expect(
      guard.canActivate(
        contextFor({
          method: "POST",
          headers: {
            authorization: "Bearer opaque-session-token",
            origin: UNTRUSTED,
            referer: `${UNTRUSTED}/page`,
          },
        }),
      ),
    ).toBe(true);
  });

  it("does not exempt a malformed Authorization header", () => {
    expect(() =>
      guard.canActivate(
        contextFor({
          method: "POST",
          headers: {
            authorization: "Basic abc",
            origin: UNTRUSTED,
          },
        }),
      ),
    ).toThrow(ForbiddenException);
  });
});
