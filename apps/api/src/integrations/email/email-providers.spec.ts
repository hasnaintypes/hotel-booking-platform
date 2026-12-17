import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import nodemailer from "nodemailer";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "./email-provider";
import { ResendEmailProvider } from "./resend-email.provider";
import { SandboxEmailProvider } from "./sandbox-email.provider";
import { SmtpEmailProvider } from "./smtp-email.provider";

const message = (overrides: Partial<EmailMessage> = {}): EmailMessage => ({
  to: "grace@example.test",
  from: "Hotel Booking Platform <no-reply@example.test>",
  subject: "Booking confirmed",
  html: "<p>Hello</p>",
  text: "Hello",
  ...overrides,
});

describe("SandboxEmailProvider", () => {
  it("records messages without contacting a provider", async () => {
    const provider = new SandboxEmailProvider();
    const result = await provider.send(message());

    expect(provider.messages).toHaveLength(1);
    expect(provider.messages[0]?.to).toBe("grace@example.test");
    expect(result.providerMessageId).toBe("sandbox-1");
    expect(provider.supportsBounceWebhooks).toBe(false);

    provider.clear();
    expect(provider.messages).toHaveLength(0);
  });
});

describe("ResendEmailProvider", () => {
  let server: Server;
  let base: string;
  let endpoint: string;
  let lastRequest: { authorization?: string; body: Record<string, unknown> } | undefined;

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        lastRequest = {
          authorization: request.headers.authorization,
          body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>,
        };

        if (request.url === "/fail") {
          response.statusCode = 422;
          response.setHeader("content-type", "application/json");
          response.end(
            JSON.stringify({ name: "validation_error", message: "Domain not verified" }),
          );
          return;
        }
        if (request.url === "/no-id") {
          response.statusCode = 200;
          response.setHeader("content-type", "application/json");
          response.end("{}");
          return;
        }

        response.statusCode = 200;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ id: "re_123" }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
    endpoint = `${base}/ok`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  afterEach(() => {
    lastRequest = undefined;
  });

  it("posts the rendered message and returns the provider id", async () => {
    const provider = new ResendEmailProvider("re_test_key", endpoint);
    const result = await provider.send(
      message({
        replyTo: "support@example.test",
        headers: { "X-Entity-Ref-ID": "abc" },
        attachments: [
          {
            filename: "voucher.pdf",
            content: Buffer.from("%PDF-1.7 voucher"),
            contentType: "application/pdf",
          },
        ],
      }),
    );

    expect(result).toEqual({ providerMessageId: "re_123" });
    expect(provider.name).toBe("resend");
    expect(provider.supportsBounceWebhooks).toBe(true);
    expect(lastRequest?.authorization).toBe("Bearer re_test_key");
    expect(lastRequest?.body).toMatchObject({
      from: "Hotel Booking Platform <no-reply@example.test>",
      to: ["grace@example.test"],
      reply_to: "support@example.test",
      subject: "Booking confirmed",
      html: "<p>Hello</p>",
      text: "Hello",
      headers: { "X-Entity-Ref-ID": "abc" },
      attachments: [
        {
          filename: "voucher.pdf",
          content: Buffer.from("%PDF-1.7 voucher").toString("base64"),
        },
      ],
    });
  });

  it("throws the provider message when the request is rejected", async () => {
    const provider = new ResendEmailProvider("re_test_key", `${base}/fail`);
    await expect(provider.send(message())).rejects.toThrow("Domain not verified");
  });

  it("throws when the provider response has no message id", async () => {
    const provider = new ResendEmailProvider("re_test_key", `${base}/no-id`);
    await expect(provider.send(message())).rejects.toThrow("did not include a message id");
  });

  it("refuses to send without an API key", async () => {
    const provider = new ResendEmailProvider(undefined, endpoint);
    await expect(provider.send(message())).rejects.toThrow("RESEND_API_KEY is not configured");
  });
});

describe("SmtpEmailProvider", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps the message onto nodemailer and returns its message id", async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: "<smtp@test>" });
    const createTransport = vi
      .spyOn(nodemailer, "createTransport")
      .mockReturnValue({ sendMail } as unknown as ReturnType<typeof nodemailer.createTransport>);

    const provider = new SmtpEmailProvider({
      host: "smtp.example.test",
      port: 2525,
      secure: true,
      user: "mailer",
      pass: "secret",
    });
    const result = await provider.send(
      message({
        replyTo: "support@example.test",
        attachments: [
          {
            filename: "voucher.pdf",
            content: Buffer.from("%PDF"),
            contentType: "application/pdf",
          },
        ],
      }),
    );

    expect(createTransport).toHaveBeenCalledWith({
      host: "smtp.example.test",
      port: 2525,
      secure: true,
      auth: { user: "mailer", pass: "secret" },
    });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "Hotel Booking Platform <no-reply@example.test>",
        to: "grace@example.test",
        replyTo: "support@example.test",
        subject: "Booking confirmed",
        html: "<p>Hello</p>",
        text: "Hello",
        attachments: [
          {
            filename: "voucher.pdf",
            content: Buffer.from("%PDF"),
            contentType: "application/pdf",
          },
        ],
      }),
    );
    expect(result).toEqual({ providerMessageId: "<smtp@test>" });
  });

  it("fails on first send when the host is not configured", async () => {
    const provider = new SmtpEmailProvider({ port: 1025, secure: false });
    await expect(provider.send(message())).rejects.toThrow("SMTP_HOST is not configured");
  });
});
