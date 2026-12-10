import { createHmac, timingSafeEqual } from "node:crypto";
import { BadRequestException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { emailProviderEventSchema } from "@hotel-booking/contracts";
import { PinoLogger } from "nestjs-pino";
import { NotificationRepository } from "../../database/repositories/notification.repository";

const PROVIDER_PATTERN = /^[a-z0-9-]{2,40}$/;

/**
 * Normalized inbound email event endpoint. The provider is selected by the path and authenticates
 * with a shared HMAC secret over the raw body; when no secret is configured the endpoint refuses
 * events (503) rather than trusting an unverified payload. Bounce/complaint events mark the
 * delivery and suppress the address; everything else is recorded and acknowledged.
 */
@Injectable()
export class EmailWebhookService {
  constructor(
    private readonly notifications: NotificationRepository,
    private readonly config: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(EmailWebhookService.name);
  }

  async handle(
    provider: string,
    rawBody: Buffer | undefined,
    signature: string | undefined,
  ): Promise<{ duplicate: boolean }> {
    const secret = this.config.get<string>("mail.webhookSecret");
    if (!secret) {
      throw new ServiceUnavailableException("Email webhooks are not configured");
    }
    if (!PROVIDER_PATTERN.test(provider)) {
      throw new BadRequestException("Unknown email provider");
    }
    if (!rawBody?.length) {
      throw new BadRequestException("Missing request body");
    }
    if (!signature || !this.validSignature(rawBody, signature, secret)) {
      this.logger.warn(`Rejected an email webhook for ${provider} with an invalid signature`);
      throw new BadRequestException("Invalid email webhook signature");
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody.toString("utf8"));
    } catch {
      throw new BadRequestException("Invalid JSON");
    }

    const parsed = emailProviderEventSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new BadRequestException("Invalid email provider event");
    }

    const processed = await this.notifications.recordProviderEvent(provider, parsed.data);
    if (processed) {
      this.logger.info(`Recorded email webhook ${parsed.data.id} (${parsed.data.type})`);
    }
    return { duplicate: !processed };
  }

  private validSignature(rawBody: Buffer, signature: string, secret: string): boolean {
    const provided = signature.replace(/^sha256=/, "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(provided)) return false;
    const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
    return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
  }
}
