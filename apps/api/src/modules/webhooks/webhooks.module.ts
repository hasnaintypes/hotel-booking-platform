import { Module } from "@nestjs/common";
import { StripeWebhookController } from "./stripe-webhook.controller";
import { StripeWebhookService } from "./stripe-webhook.service";
import { EmailWebhookController } from "./email-webhook.controller";
import { EmailWebhookService } from "./email-webhook.service";
import { NotificationsModule } from "../notifications/notifications.module";

@Module({
  imports: [NotificationsModule],
  controllers: [StripeWebhookController, EmailWebhookController],
  providers: [StripeWebhookService, EmailWebhookService],
})
export class WebhooksModule {}
