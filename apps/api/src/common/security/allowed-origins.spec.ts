import { ConfigService } from "@nestjs/config";
import { describe, expect, it } from "vitest";
import { getAllowedOrigins, isAllowedOrigin } from "./allowed-origins";

const config = (values: Record<string, string | undefined>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

describe("allowed origins", () => {
  it("adds the conventional localhost ports outside production", () => {
    expect(getAllowedOrigins(config({ nodeEnv: "development" }))).toEqual([
      "http://localhost:5173",
      "http://localhost:5174",
      "http://localhost:5175",
    ]);
  });

  it("keeps the configured origins and drops localhost in production", () => {
    const origins = getAllowedOrigins(
      config({
        nodeEnv: "production",
        frontendUrl: "https://app.example.com",
        adminUrl: "https://admin.example.com",
        backendUrl: "https://api.example.com",
      }),
    );

    expect(origins).toEqual([
      "https://app.example.com",
      "https://admin.example.com",
      "https://api.example.com",
    ]);
    expect(origins).not.toContain("http://localhost:5174");
  });

  it("rejects a localhost origin in production", () => {
    const production = config({
      nodeEnv: "production",
      frontendUrl: "https://app.example.com",
    });

    expect(isAllowedOrigin("https://app.example.com", production)).toBe(true);
    expect(isAllowedOrigin("http://localhost:5174", production)).toBe(false);
  });
});
