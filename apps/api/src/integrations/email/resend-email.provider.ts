import { Logger } from "@nestjs/common";
import type { EmailMessage, EmailProvider, EmailSendResult } from "./email-provider";

type ResendResponse = {
  id?: string;
  message?: string;
  name?: string;
};

/**
 * Resend HTTP transport. Deliberately no SDK: one POST keeps the dependency small and the failure
 * path (non-2xx throws so pg-boss retries) obvious.
 */
export class ResendEmailProvider implements EmailProvider {
  readonly name = "resend";
  readonly supportsBounceWebhooks = true;
  private readonly logger = new Logger(ResendEmailProvider.name);

  constructor(
    private readonly apiKey: string | undefined,
    private readonly endpoint = "https://api.resend.com/emails",
  ) {}

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.apiKey) throw new Error("RESEND_API_KEY is not configured");

    const response = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: message.from,
        to: [message.to],
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.headers ? { headers: message.headers } : {}),
        ...(message.attachments
          ? {
              attachments: message.attachments.map((attachment) => ({
                filename: attachment.filename,
                content: attachment.content.toString("base64"),
              })),
            }
          : {}),
      }),
    });

    const body = (await response.json().catch(() => ({}))) as ResendResponse;
    if (!response.ok) {
      const detail = body.message ?? body.name ?? `HTTP ${response.status}`;
      throw new Error(`Resend rejected the message: ${detail}`);
    }
    if (!body.id) throw new Error("Resend response did not include a message id");

    this.logger.debug(`Resend accepted message to ${message.to}`);
    return { providerMessageId: body.id };
  }
}
