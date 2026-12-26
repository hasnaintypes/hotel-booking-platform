import pino from "pino";
import { describe, expect, it } from "vitest";
import { REDACT_CENSOR, REDACT_PATHS, pathOnly, scrubSecrets } from "./redaction";
import { resolveRequestId } from "./request-id";

describe("scrubSecrets", () => {
  it("removes credentials from URLs", () => {
    expect(scrubSecrets("failed: postgres://admin:p%40ss@db.example.net/app")).toBe(
      "failed: postgres://[Redacted]@db.example.net/app",
    );
    expect(scrubSecrets("GET https://token123@api.example.test/v1")).toBe(
      "GET https://[Redacted]@api.example.test/v1",
    );
  });
  it("leaves text without credentials unchanged", () => {
    expect(scrubSecrets("connect ECONNREFUSED 127.0.0.1:27017")).toBe(
      "connect ECONNREFUSED 127.0.0.1:27017",
    );
  });
});

describe("pathOnly", () => {
  it("drops the query string", () => {
    expect(pathOnly("/api/hotels?token=abc&x=1")).toBe("/api/hotels");
    expect(pathOnly("/api/hotels")).toBe("/api/hotels");
    expect(pathOnly(undefined)).toBe("");
  });
});

describe("resolveRequestId", () => {
  it("accepts safe ids and replaces unsafe ones", () => {
    expect(resolveRequestId("abc-12345678")).toBe("abc-12345678");
    expect(resolveRequestId(["abc-12345678", "other"])).toBe("abc-12345678");
    for (const bad of [
      undefined,
      "",
      "short",
      "has space inside",
      "line\nbreak-123456",
      "x".repeat(129),
    ]) {
      expect(resolveRequestId(bad as string)).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});

describe("redaction config", () => {
  it("covers the sensitive headers and fields we promise never to log", () => {
    expect(REDACT_PATHS).toEqual(
      expect.arrayContaining([
        "req.headers.authorization",
        "req.headers.cookie",
        "req.headers['x-api-key']",
        "req.headers['stripe-signature']",
        "res.headers['set-cookie']",
        "*.password",
        "*.token",
        "*.secret",
        "*.cardNumber",
        "*.cvc",
        "*.email",
        "*.firstName",
        "*.lastName",
        "*.phone",
        "*.guestEmail",
        "*.guestPhone",
        "*.contactEmail",
        "*.contactPhone",
        "*.addressLine1",
        "*.addressLine2",
        "*.specialRequests",
        "*.recipient",
        "*.tokenHash",
        "*.resetToken",
        "*.verificationToken",
      ]),
    );
  });

  it("redacts personal data fields from logged objects", () => {
    let output = "";
    const stream = { write: (chunk: string) => void (output += chunk) };
    const logger = pino({ redact: { paths: REDACT_PATHS, censor: REDACT_CENSOR } }, stream);

    logger.info(
      {
        profile: {
          email: "person@example.test",
          firstName: "Grace",
          lastName: "Hopper",
          phone: "+441234567890",
          addressLine1: "1 Secret Street",
          addressLine2: "Flat 2",
          specialRequests: "Allergic to nuts",
        },
        booking: {
          guestFirstName: "Grace",
          guestLastName: "Hopper",
          guestEmail: "person@example.test",
          guestPhone: "+441234567890",
        },
        hotel: {
          contactEmail: "host@example.test",
          contactPhone: "+441234567890",
        },
        delivery: { recipient: "person@example.test" },
        session: {
          tokenHash: "hash-secret",
          resetToken: "reset-secret",
          verificationToken: "verify-secret",
        },
      },
      "pii redaction check",
    );

    for (const secret of [
      "person@example.test",
      "Grace",
      "Hopper",
      "+441234567890",
      "1 Secret Street",
      "Flat 2",
      "Allergic to nuts",
      "host@example.test",
      "hash-secret",
      "reset-secret",
      "verify-secret",
    ]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain(REDACT_CENSOR);
  });

  it("redacts representative values with pino", () => {
    let output = "";
    const stream = { write: (chunk: string) => void (output += chunk) };
    const logger = pino({ redact: { paths: REDACT_PATHS, censor: REDACT_CENSOR } }, stream);

    logger.info(
      {
        req: {
          headers: {
            authorization: "Bearer bearer-secret",
            cookie: "sid=cookie-secret",
            "x-api-key": "api-key-secret",
            "stripe-signature": "signature-secret",
          },
        },
        res: { headers: { "set-cookie": ["sid=set-cookie-secret"] } },
        user: {
          password: "password-secret",
          token: "token-secret",
          secret: "client-secret",
          cardNumber: "4242424242424242",
          cvc: "123",
        },
      },
      "redaction check",
    );

    for (const secret of [
      "bearer-secret",
      "cookie-secret",
      "api-key-secret",
      "signature-secret",
      "set-cookie-secret",
      "password-secret",
      "token-secret",
      "client-secret",
      "4242424242424242",
    ]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain(REDACT_CENSOR);
  });

  it("redacts supplier credential fields and keyring env values", () => {
    let output = "";
    const stream = { write: (chunk: string) => void (output += chunk) };
    const logger = pino({ redact: { paths: REDACT_PATHS, censor: REDACT_CENSOR } }, stream);

    logger.info(
      {
        supplier: {
          credential: "credential-secret",
          credentials: { apiKey: "map-secret" },
          secretKey: "secret-key-secret",
          encryptionKey: "encryption-key-secret",
          ciphertext: "ciphertext-secret",
          authTag: "auth-tag-secret",
        },
        SUPPLIER_CREDENTIAL_KEYS: "json-keyring-secret",
        SUPPLIER_CREDENTIAL_ACTIVE_KEY_ID: "active-key-secret",
      },
      "supplier redaction check",
    );

    for (const secret of [
      "credential-secret",
      "map-secret",
      "secret-key-secret",
      "encryption-key-secret",
      "ciphertext-secret",
      "auth-tag-secret",
      "json-keyring-secret",
      "active-key-secret",
    ]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain(REDACT_CENSOR);
  });
});
