import { Logger } from "@nestjs/common";
import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import type { EmailMessage, EmailProvider, EmailSendResult } from "./email-provider";

export type SmtpSettings = {
  host?: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
};

/**
 * SMTP transport, used with Mailpit locally and with any standards-compliant relay in a
 * deployment. The transporter is created lazily so a misconfigured environment fails on first
 * send rather than during application bootstrap.
 */
export class SmtpEmailProvider implements EmailProvider {
  readonly name = "smtp";
  readonly supportsBounceWebhooks = false;
  private readonly logger = new Logger(SmtpEmailProvider.name);
  private transporter: Transporter | null = null;

  constructor(private readonly settings: SmtpSettings) {}

  private client(): Transporter {
    if (this.transporter) return this.transporter;
    if (!this.settings.host) throw new Error("SMTP_HOST is not configured");
    this.transporter = nodemailer.createTransport({
      host: this.settings.host,
      port: this.settings.port,
      secure: this.settings.secure,
      ...(this.settings.user
        ? { auth: { user: this.settings.user, pass: this.settings.pass ?? "" } }
        : {}),
    });
    return this.transporter;
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const info = await this.client().sendMail({
      from: message.from,
      to: message.to,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(message.headers ? { headers: message.headers } : {}),
      ...(message.attachments
        ? {
            attachments: message.attachments.map((attachment) => ({
              filename: attachment.filename,
              content: attachment.content,
              contentType: attachment.contentType,
            })),
          }
        : {}),
    });
    this.logger.debug(`SMTP accepted message to ${message.to}`);
    return { providerMessageId: info.messageId };
  }
}
