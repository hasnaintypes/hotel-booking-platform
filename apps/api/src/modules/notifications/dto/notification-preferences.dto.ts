import { createZodDto } from "nestjs-zod";
import {
  notificationPreferencesSchema,
  updateNotificationPreferencesSchema,
} from "@hotel-booking/contracts";

/** `GET /api/v1/notifications/preferences`. */
export class NotificationPreferencesDto extends createZodDto(notificationPreferencesSchema) {}

/** `PATCH /api/v1/notifications/preferences`. */
export class UpdateNotificationPreferencesDto extends createZodDto(
  updateNotificationPreferencesSchema,
) {}
