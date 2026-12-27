import { ConfigService } from "@nestjs/config";
import { describe, expect, it } from "vitest";
import { supplierCredentialAad, SupplierCredentialCipher } from "./supplier-crypto.service";

const key = (byte: number) => Buffer.alloc(32, byte).toString("base64");

const cipherWith = (configuration: Record<string, unknown>) =>
  new SupplierCredentialCipher(
    new ConfigService({
      nodeEnv: "test",
      suppliers: configuration,
    }),
  );

const aad = supplierCredentialAad({
  supplierId: "11111111-1111-4111-8111-111111111111",
  environment: "production",
  name: "apiSecret",
});

describe("SupplierCredentialCipher", () => {
  it("round-trips plaintext with AES-256-GCM and never reuses an IV", () => {
    const cipher = cipherWith({
      credentialKeys: JSON.stringify({ "key-a": key(1) }),
      activeCredentialKeyId: "key-a",
    });

    const first = cipher.encrypt("super-secret-value", aad);
    const second = cipher.encrypt("super-secret-value", aad);

    expect(first.keyId).toBe("key-a");
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(JSON.stringify(first)).not.toContain("super-secret-value");
    expect(cipher.decrypt(first, aad)).toBe("super-secret-value");
    expect(cipher.decrypt(second, aad)).toBe("super-secret-value");
  });

  it("binds ciphertext to supplier, environment and credential name through AAD", () => {
    const cipher = cipherWith({
      credentialKeys: JSON.stringify({ "key-a": key(1) }),
      activeCredentialKeyId: "key-a",
    });
    const encrypted = cipher.encrypt("value", aad);

    for (const otherAad of [
      supplierCredentialAad({
        supplierId: "22222222-2222-4222-8222-222222222222",
        environment: "production",
        name: "apiSecret",
      }),
      supplierCredentialAad({
        supplierId: "11111111-1111-4111-8111-111111111111",
        environment: "sandbox",
        name: "apiSecret",
      }),
      supplierCredentialAad({
        supplierId: "11111111-1111-4111-8111-111111111111",
        environment: "production",
        name: "otherSecret",
      }),
    ]) {
      expect(cipher.canDecrypt(encrypted, otherAad)).toBe(false);
      expect(() => cipher.decrypt(encrypted, otherAad)).toThrow(
        "Supplier credential could not be decrypted.",
      );
    }
  });

  it("rejects tampered ciphertext and never exposes the plaintext in errors", () => {
    const cipher = cipherWith({
      credentialKeys: JSON.stringify({ "key-a": key(1) }),
      activeCredentialKeyId: "key-a",
    });
    const encrypted = cipher.encrypt("card-secret", aad);
    const tampered = Buffer.from(encrypted.ciphertext, "base64");
    tampered[0] = (tampered[0] ?? 0) ^ 1;

    let message = "";
    try {
      cipher.decrypt({ ...encrypted, ciphertext: tampered.toString("base64") }, aad);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toBe("Supplier credential could not be decrypted.");
    expect(message).not.toContain("card-secret");
  });

  it("decrypts old-key ciphertext while encrypting new versions with the active key", () => {
    const oldCipher = cipherWith({
      credentialKeys: JSON.stringify({ "key-old": key(1) }),
      activeCredentialKeyId: "key-old",
    });
    const encrypted = oldCipher.encrypt("legacy-secret", aad);

    const rotated = cipherWith({
      credentialKeys: JSON.stringify({ "key-old": key(1), "key-new": key(2) }),
      activeCredentialKeyId: "key-new",
    });
    const next = rotated.encrypt("new-secret", aad);

    expect(next.keyId).toBe("key-new");
    expect(rotated.decrypt(encrypted, aad)).toBe("legacy-secret");
    expect(rotated.decrypt(next, aad)).toBe("new-secret");
  });

  it("fails closed when the envelope names a key that is no longer in the keyring", () => {
    const cipher = cipherWith({
      credentialKeys: JSON.stringify({ "key-a": key(1) }),
      activeCredentialKeyId: "key-a",
    });
    expect(
      cipher.canDecrypt({ keyId: "missing", iv: "a", ciphertext: "b", authTag: "c" }, aad),
    ).toBe(false);
  });
});
