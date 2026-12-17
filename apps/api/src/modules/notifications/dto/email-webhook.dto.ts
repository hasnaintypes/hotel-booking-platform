import { createZodDto } from "nestjs-zod";
import { emailProviderWebhookAckSchema } from "@hotel-booking/contracts";

/** `POST /webhooks/email/:provider`. */
export class EmailProviderWebhookAckDto extends createZodDto(emailProviderWebhookAckSchema) {}
