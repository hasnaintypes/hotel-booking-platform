import { Logger } from "@nestjs/common";
import type { EmailMessage, EmailProvider, EmailSendResult } from "./email-provider";

/**
 * Local and test transport. It records every message in memory and logs a single line, but never
 * claims delivery: no SMTP connection is opened and no provider message id is invented.
 */
export class SandboxEmailProvider implements EmailProvider {
  readonly name = "sandbox";
  readonly supportsBounceWebhooks = false;
  private readonly logger = new Logger(SandboxEmailProvider.name);
  private readonly recorded: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<EmailSendResult> {
    this.recorded.push(message);
    this.logger.log(
      `Sandbox email to ${message.to}: "${message.subject}" (${message.attachments?.length ?? 0} attachment(s))`,
    );
    return { providerMessageId: `sandbox-${this.recorded.length}` };
  }

  /** The messages captured since the last `clear`, oldest first. Test-only. */
  get messages(): readonly EmailMessage[] {
    return this.recorded;
  }

  clear(): void {
    this.recorded.length = 0;
  }
}
