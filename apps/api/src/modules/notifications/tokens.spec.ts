import { describe, expect, it } from "vitest";
import { signToken, tokenPayload, verifyToken } from "./tokens";

const SECRET = "test-secret-that-is-long-enough-for-signing";
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("signed notification links", () => {
  it("round-trips a payload and reports the subject and expiry", () => {
    const token = signToken(tokenPayload(ID, 3_600), SECRET);
    const verified = verifyToken(token, SECRET);

    expect(verified?.subject).toBe(ID);
    expect(verified?.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("rejects a tampered payload", () => {
    const token = signToken(tokenPayload(ID, 3_600), SECRET);
    const [payload, signature] = token.split(".");
    const tampered = `${payload?.replace(/.$/, (char) => (char === "0" ? "1" : "0"))}.${signature}`;

    expect(verifyToken(tampered, SECRET)).toBeNull();
  });

  it("rejects a token signed with a different secret", () => {
    const token = signToken(tokenPayload(ID, 3_600), "another-secret-that-is-long-enough");

    expect(verifyToken(token, SECRET)).toBeNull();
  });

  it("rejects an expired token", () => {
    const past = Math.floor(Date.now() / 1_000) - 60;
    const token = signToken(`${ID}.${past}`, SECRET);

    expect(verifyToken(token, SECRET)).toBeNull();
  });

  it("rejects malformed tokens without throwing", () => {
    for (const token of ["", "no-dot", `${ID}.`, `.signature`, "a.b.c"]) {
      expect(verifyToken(token, SECRET)).toBeNull();
    }
  });

  it("uses whole seconds for expiry and never mints an already-expired token", () => {
    const payload = tokenPayload(ID, 1);
    const expires = Number(payload.slice(payload.lastIndexOf(".") + 1));

    expect(Number.isSafeInteger(expires)).toBe(true);
    expect(expires * 1_000).toBeGreaterThan(Date.now());
  });
});
