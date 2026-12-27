import { describe, expect, it } from "vitest";
import { parseSupplierCredentialKeyring } from "./supplier-credential-keys";

const key = (byte: number) => Buffer.alloc(32, byte).toString("base64");

describe("parseSupplierCredentialKeyring", () => {
  it("parses a keyring and selects the configured active key", () => {
    const ring = parseSupplierCredentialKeyring({
      raw: JSON.stringify({ "old-key": key(1), "new-key": key(2) }),
      activeKeyId: "new-key",
      nodeEnv: "production",
    });

    expect(ring.source).toBe("env");
    expect(ring.activeKeyId).toBe("new-key");
    expect([...ring.keys.keys()]).toEqual(["old-key", "new-key"]);
    expect(ring.keys.get("new-key")).toHaveLength(32);
  });

  it("falls back to the single key when the active key id is omitted outside production", () => {
    const ring = parseSupplierCredentialKeyring({
      raw: JSON.stringify({ only: key(3) }),
      activeKeyId: undefined,
      nodeEnv: "test",
    });
    expect(ring.activeKeyId).toBe("only");
  });

  it("uses a fixed development fallback keyring when nothing is configured", () => {
    const first = parseSupplierCredentialKeyring({
      raw: undefined,
      activeKeyId: undefined,
      nodeEnv: "development",
    });
    const second = parseSupplierCredentialKeyring({
      raw: "",
      activeKeyId: "",
      nodeEnv: "test",
    });

    expect(first.source).toBe("development-fallback");
    expect(first.activeKeyId).toBe("dev-local-key");
    expect(first.keys.get("dev-local-key")).toEqual(second.keys.get("dev-local-key"));
    expect(first.keys.get("dev-local-key")).toHaveLength(32);
  });

  it("requires keys and an explicit active key id in production", () => {
    expect(() =>
      parseSupplierCredentialKeyring({
        raw: undefined,
        activeKeyId: undefined,
        nodeEnv: "production",
      }),
    ).toThrow(/SUPPLIER_CREDENTIAL_KEYS/);
    expect(() =>
      parseSupplierCredentialKeyring({
        raw: JSON.stringify({ "key-a": key(4) }),
        activeKeyId: undefined,
        nodeEnv: "production",
      }),
    ).toThrow(/SUPPLIER_CREDENTIAL_ACTIVE_KEY_ID/);
  });

  it("rejects an active key id that is absent from the keyring", () => {
    expect(() =>
      parseSupplierCredentialKeyring({
        raw: JSON.stringify({ "key-a": key(4) }),
        activeKeyId: "key-b",
        nodeEnv: "development",
      }),
    ).toThrow(/SUPPLIER_CREDENTIAL_ACTIVE_KEY_ID/);
  });

  it("rejects malformed keyrings and wrong-length keys without echoing key material", () => {
    const shortKey = Buffer.alloc(16, 9).toString("base64");
    const cases: Array<[unknown, RegExp]> = [
      ["not json", /valid JSON/],
      ["[]", /JSON object/],
      ["{}", /at least one key id/],
      [JSON.stringify({ "bad id": key(1) }), /key ids must be/],
      [JSON.stringify({ good: "plain-text-key" }), /base64-encoded 32-byte key/],
      [JSON.stringify({ good: shortKey }), /base64-encoded 32-byte key/],
      [{ good: key(1) }, /JSON object/],
    ];
    for (const [raw, pattern] of cases) {
      let message = "";
      try {
        parseSupplierCredentialKeyring({ raw, activeKeyId: "good", nodeEnv: "development" });
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).toMatch(pattern);
      if (typeof raw === "string") {
        expect(message).not.toContain(shortKey);
        expect(message).not.toContain("plain-text-key");
        expect(message).not.toContain(key(1));
      }
    }
  });

  it("rejects an active key id when no keyring is configured", () => {
    expect(() =>
      parseSupplierCredentialKeyring({
        raw: undefined,
        activeKeyId: "some-key",
        nodeEnv: "development",
      }),
    ).toThrow(/SUPPLIER_CREDENTIAL_KEYS is not set/);
  });
});
