/**
 * The transport boundary. Application code composes a fully rendered message and hands it to an
 * `EmailProvider`; provider-specific types, SDKs and response shapes stay behind this interface.
 */
export type EmailAttachment = {
  filename: string;
  content: Buffer;
  contentType: string;
};

export type EmailMessage = {
  to: string;
  from: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  attachments?: EmailAttachment[];
};

export type EmailSendResult = {
  providerMessageId: string;
};

export interface EmailProvider {
  /** Stable, low-cardinality provider name recorded on the delivery row. */
  readonly name: string;
  /** False for the sandbox, where no provider event can ever arrive. */
  readonly supportsBounceWebhooks: boolean;
  send(message: EmailMessage): Promise<EmailSendResult>;
}

export const EMAIL_PROVIDER = Symbol("EMAIL_PROVIDER");
