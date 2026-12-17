import {
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
  RawBodyRequest,
  Req,
  VERSION_NEUTRAL,
} from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request } from "express";
import { ZodResponse } from "nestjs-zod";
import { EmailProviderWebhookAckDto } from "../notifications/dto/email-webhook.dto";
import { EmailWebhookService } from "./email-webhook.service";

/**
 * `POST /webhooks/email/:provider` — provider-agnostic bounce/complaint intake. The HMAC signature
 * over the raw body is the only authentication; duplicate is true when the provider event id was
 * already processed.
 */
@Controller({ path: "webhooks/email", version: VERSION_NEUTRAL })
@SkipThrottle({ default: true, account: true })
export class EmailWebhookController {
  constructor(private readonly webhooks: EmailWebhookService) {}

  @Post(":provider")
  @HttpCode(200)
  @ZodResponse({
    type: EmailProviderWebhookAckDto,
    status: 200,
    description: "The event was accepted; duplicate is true when it had already been processed",
  })
  async receive(
    @Param("provider") provider: string,
    @Req() request: RawBodyRequest<Request>,
    @Headers("x-email-signature") signature?: string,
  ) {
    const outcome = await this.webhooks.handle(provider, request.rawBody, signature);
    return { received: true as const, duplicate: outcome.duplicate };
  }
}
