import { Body, Controller, Get, HttpCode, Patch, Post, UseGuards } from "@nestjs/common";
import { ZodResponse } from "nestjs-zod";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import type { AuthenticatedUser } from "../../common/types/jwt-payload.interface";
import {
  NotificationPreferencesDto,
  UpdateNotificationPreferencesDto,
} from "./dto/notification-preferences.dto";
import { UnsubscribeDto, UnsubscribeResponseDto } from "./dto/unsubscribe.dto";
import { NotificationsService } from "./notifications.service";

/** Consent settings for the signed-in recipient. */
@Controller("notifications")
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get("preferences")
  @ZodResponse({
    type: NotificationPreferencesDto,
    status: 200,
    description: "The caller's notification preferences",
  })
  preferences(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.preferences(user.userId);
  }

  @Patch("preferences")
  @HttpCode(200)
  @ZodResponse({
    type: NotificationPreferencesDto,
    status: 200,
    description: "The updated notification preferences",
  })
  updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.notifications.updatePreferences(user.userId, dto.marketingOptIn);
  }
}

/**
 * Unauthenticated because the signed token in the email is the credential. It only ever clears
 * marketing consent; transactional mail is unaffected by design.
 */
@Controller("notifications")
export class UnsubscribeController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post("unsubscribe")
  @HttpCode(200)
  @ZodResponse({
    type: UnsubscribeResponseDto,
    status: 200,
    description: "Marketing mail is now disabled for the account",
  })
  async unsubscribe(@Body() dto: UnsubscribeDto) {
    await this.notifications.unsubscribe(dto.token);
    return { unsubscribed: true as const };
  }
}
