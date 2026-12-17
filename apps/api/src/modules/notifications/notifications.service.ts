import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { NotificationEmailJob, NotificationPreferences } from "@hotel-booking/contracts";
import { isUuid } from "../../common/utils/uuid";
import { NotificationRepository } from "../../database/repositories/notification.repository";
import {
  BookingsRepository,
  type BookingWithPayments,
} from "../../database/repositories/bookings.repository";
import { HotelsRepository } from "../../database/repositories/hotels.repository";
import { UsersRepository } from "../../database/repositories/users.repository";
import {
  EMAIL_PROVIDER,
  type EmailAttachment,
  type EmailProvider,
} from "../../integrations/email/email-provider";
import { JOB_QUEUE } from "../jobs/job-queue.settings";
import { JOB_NAMES } from "../jobs/job-names";
import type { JobQueue, JobQueueExecutor } from "../../domain/jobs/job-queue";
import {
  guestName,
  renderBookingCancelled,
  renderBookingConfirmation,
  renderEmailVerification,
  renderMarketing,
  renderPasswordReset,
  renderPaymentFailed,
  resolveLocale,
  type RenderedEmail,
} from "./templates";
import { signToken, tokenPayload, verifyToken } from "./tokens";
import { VoucherService } from "./voucher/voucher.service";

type BookingEmailRecord = {
  id: string;
  guestEmail: string | null;
  currencyCode: string;
  cancellationReason: string | null;
};

type BookingEmailInput = {
  executor: JobQueueExecutor;
  booking: BookingEmailRecord;
  requestId?: string;
};

type PaymentFailedInput = BookingEmailInput & {
  paymentId: string;
  amountMinor: number;
  reason?: string;
};

type CredentialEmailInput = {
  executor: JobQueueExecutor;
  userId: string;
  email: string;
  name: string;
  url: string;
  expiresMinutes: number;
  requestId?: string;
};

type MarketingEmailInput = {
  executor: JobQueueExecutor;
  userId: string;
  email: string;
  name: string;
  subject: string;
  heading: string;
  body: string;
  requestId?: string;
};

/**
 * Notification orchestration. Triggers enqueue a durable job inside the business transaction;
 * the job renders the current snapshot, enforces consent and calls the configured provider. The
 * message key is the duplicate-suppression identity for the whole chain.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(EMAIL_PROVIDER) private readonly provider: EmailProvider,
    private readonly notifications: NotificationRepository,
    private readonly bookings: BookingsRepository,
    private readonly hotels: HotelsRepository,
    private readonly users: UsersRepository,
    private readonly vouchers: VoucherService,
    private readonly config: ConfigService,
  ) {}

  async queueBookingConfirmation({
    executor,
    booking,
    requestId,
  }: BookingEmailInput): Promise<void> {
    await this.enqueue(executor, {
      messageKey: `booking:confirmed:${booking.id}`,
      template: "booking_confirmation",
      recipient: booking.guestEmail ?? "",
      category: "transactional",
      locale: "en",
      bookingId: booking.id,
      ...(requestId ? { requestId } : {}),
    });
  }

  async queueBookingCancelled({
    executor,
    booking,
    refundMinor,
    requestId,
  }: BookingEmailInput & { refundMinor: number }): Promise<void> {
    await this.enqueue(executor, {
      messageKey: `booking:cancelled:${booking.id}`,
      template: "booking_cancelled",
      recipient: booking.guestEmail ?? "",
      category: "transactional",
      locale: "en",
      bookingId: booking.id,
      data: { refundMinor, reason: booking.cancellationReason ?? undefined },
      ...(requestId ? { requestId } : {}),
    });
  }

  async queuePaymentFailed({
    executor,
    booking,
    paymentId,
    amountMinor,
    reason,
    requestId,
  }: PaymentFailedInput): Promise<void> {
    await this.enqueue(executor, {
      messageKey: `payment:failed:${paymentId}`,
      template: "payment_failed",
      recipient: booking.guestEmail ?? "",
      category: "transactional",
      locale: "en",
      bookingId: booking.id,
      data: { amountMinor, currency: booking.currencyCode, ...(reason ? { reason } : {}) },
      ...(requestId ? { requestId } : {}),
    });
  }

  async queuePasswordReset(input: CredentialEmailInput): Promise<void> {
    await this.enqueue(input.executor, {
      messageKey: `auth:password-reset:${input.userId}:${Date.now()}`,
      template: "password_reset",
      recipient: input.email,
      category: "transactional",
      locale: "en",
      userId: input.userId,
      data: {
        name: input.name,
        resetUrl: input.url,
        expiresMinutes: input.expiresMinutes,
      },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  }

  async queueEmailVerification(input: CredentialEmailInput): Promise<void> {
    await this.enqueue(input.executor, {
      messageKey: `auth:email-verification:${input.userId}:${Date.now()}`,
      template: "email_verification",
      recipient: input.email,
      category: "transactional",
      locale: "en",
      userId: input.userId,
      data: {
        name: input.name,
        verifyUrl: input.url,
        expiresMinutes: input.expiresMinutes,
      },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  }

  async queueMarketing(input: MarketingEmailInput): Promise<void> {
    await this.enqueue(input.executor, {
      messageKey: `marketing:${input.userId}:${Date.now()}`,
      template: "marketing",
      recipient: input.email,
      category: "marketing",
      locale: "en",
      userId: input.userId,
      data: {
        name: input.name,
        subject: input.subject,
        heading: input.heading,
        body: input.body,
      },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  }

  /**
   * Runs one `notifications.email` job. A crash after `provider.send` and before `markSent` may
   * resend on retry; the accepted contract is at-least-once delivery with duplicate suppression by
   * message key for every other case.
   */
  async deliverEmail(payload: NotificationEmailJob, retryCount = 0): Promise<void> {
    if (!payload.recipient) {
      this.logger.warn(`Notification ${payload.messageKey} has no recipient; dropping`);
      return;
    }

    const delivery = await this.notifications.claimDelivery(
      {
        messageKey: payload.messageKey,
        category: payload.category,
        template: payload.template,
        recipient: payload.recipient,
        ...(payload.bookingId ? { bookingId: payload.bookingId } : {}),
        ...(payload.userId ? { userId: payload.userId } : {}),
        metadata: { locale: payload.locale },
      },
      retryCount > 0,
    );
    if (!delivery) {
      this.logger.debug(`Notification ${payload.messageKey} is already terminal or in flight`);
      return;
    }

    const suppression = await this.suppressionReason(payload);
    if (suppression) {
      await this.notifications.markSuppressed(delivery.id, suppression);
      this.logger.log(`Notification ${payload.messageKey} suppressed: ${suppression}`);
      return;
    }

    try {
      const message = await this.render(payload);
      const result = await this.provider.send({
        to: payload.recipient,
        from:
          this.config.get<string>("mail.from") ?? "Hotel Booking Platform <no-reply@example.test>",
        ...(this.config.get<string>("mail.replyTo")
          ? { replyTo: this.config.get<string>("mail.replyTo") }
          : {}),
        ...message,
      });
      await this.notifications.markSent(delivery.id, this.provider.name, result.providerMessageId);
      this.logger.log(
        `Sent ${payload.template} notification ${payload.messageKey} via ${this.provider.name}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.notifications.markFailed(delivery.id, message);
      this.logger.error(`Notification ${payload.messageKey} failed: ${message}`);
      throw error;
    }
  }

  createUnsubscribeToken(userId: string): string | undefined {
    const secret = this.config.get<string>("unsubscribe.signingSecret");
    if (!secret) return undefined;
    const ttlDays = this.config.get<number>("unsubscribe.ttlDays") ?? 365;
    return signToken(tokenPayload(userId, ttlDays * 86_400), secret);
  }

  createUnsubscribeUrl(userId: string): string | undefined {
    const token = this.createUnsubscribeToken(userId);
    if (!token) return undefined;
    const base = this.config.get<string>("frontendUrl") ?? "http://localhost:5174";
    return `${base}/unsubscribe?token=${encodeURIComponent(token)}`;
  }

  async unsubscribe(token: string): Promise<void> {
    const secret = this.config.get<string>("unsubscribe.signingSecret");
    if (!secret) throw new NotFoundException("Unsubscribe is not configured");
    const verified = verifyToken(token, secret);
    if (!verified || !isUuid(verified.subject)) {
      throw new ForbiddenException("Invalid or expired unsubscribe link");
    }
    const user = await this.users.findById(verified.subject);
    if (!user) throw new NotFoundException("Account not found");
    await this.notifications.unsubscribe(verified.subject);
  }

  async preferences(userId: string): Promise<NotificationPreferences> {
    const record = await this.notifications.preferences(userId);
    return {
      marketingOptIn: record.marketingOptIn,
      unsubscribedAt: record.unsubscribedAt?.toISOString() ?? null,
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  async updatePreferences(
    userId: string,
    marketingOptIn: boolean,
  ): Promise<NotificationPreferences> {
    const record = await this.notifications.updatePreferences(userId, marketingOptIn);
    return {
      marketingOptIn: record.marketingOptIn,
      unsubscribedAt: record.unsubscribedAt?.toISOString() ?? null,
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  private async enqueue(executor: JobQueueExecutor, payload: NotificationEmailJob): Promise<void> {
    if (!payload.recipient) {
      this.logger.warn(`Skipped ${payload.template} for ${payload.messageKey}: no email address`);
      return;
    }
    await this.queue.enqueueInTransaction(
      executor,
      JOB_NAMES.deliverNotificationEmail,
      payload as unknown as Record<string, unknown>,
    );
  }

  private async suppressionReason(payload: NotificationEmailJob): Promise<string | undefined> {
    if (await this.notifications.isAddressSuppressed(payload.recipient)) {
      return "recipient address is suppressed";
    }
    if (payload.category !== "marketing") return undefined;

    if (!payload.userId) return "marketing mail requires a user";
    const preferences = await this.notifications.preferences(payload.userId);
    if (!preferences.marketingOptIn) return "recipient has not opted in to marketing";
    if (preferences.unsubscribedAt) return "recipient unsubscribed from marketing";
    return undefined;
  }

  private async render(payload: NotificationEmailJob) {
    const locale = resolveLocale(payload.locale);
    const data = payload.data ?? {};

    switch (payload.template) {
      case "booking_confirmation":
        return this.renderConfirmation(payload, locale);
      case "booking_cancelled":
        return this.renderCancelled(payload, locale, data);
      case "payment_failed":
        return this.renderPaymentFailed(payload, locale, data);
      case "password_reset":
        return renderPasswordReset({
          locale,
          name: text(data, "name") ?? "guest",
          resetUrl: text(data, "resetUrl") ?? this.config.get<string>("frontendUrl") ?? "",
          expiresMinutes: number(data, "expiresMinutes") ?? 30,
        });
      case "email_verification":
        return renderEmailVerification({
          locale,
          name: text(data, "name") ?? "guest",
          verifyUrl: text(data, "verifyUrl") ?? this.config.get<string>("frontendUrl") ?? "",
          expiresMinutes: number(data, "expiresMinutes") ?? 60,
        });
      case "marketing":
        return renderMarketing({
          locale,
          name: text(data, "name") ?? "guest",
          subject: text(data, "subject") ?? "News from us",
          heading: text(data, "heading") ?? "News from us",
          body: text(data, "body") ?? "",
          unsubscribeUrl:
            (payload.userId ? this.createUnsubscribeUrl(payload.userId) : undefined) ??
            this.config.get<string>("frontendUrl") ??
            "",
        });
    }
  }

  private async renderConfirmation(
    payload: NotificationEmailJob,
    locale: NotificationEmailJob["locale"],
  ): Promise<RenderedEmail & { attachments?: EmailAttachment[] }> {
    const booking = await this.loadBooking(payload.bookingId);
    const hotel = await this.hotels.findById(booking.hotelId);
    const html = renderBookingConfirmation({
      locale,
      guestName: guestName(booking.guestFirstName, booking.guestLastName),
      reference: booking.publicReference,
      hotelName: hotel?.name ?? "Your hotel",
      checkIn: booking.checkIn.toISOString(),
      checkOut: booking.checkOut.toISOString(),
      nights: nightsBetween(booking.checkIn, booking.checkOut),
      guestCount: booking.adultCount + booking.childCount,
      totalMinor: booking.totalAmountMinor,
      currency: booking.currencyCode,
      ...(this.vouchers.createVoucherUrl(booking.id)
        ? { voucherUrl: this.vouchers.createVoucherUrl(booking.id) }
        : {}),
    });

    const attachment = await this.vouchers.buildAttachment(booking.id).catch((error: unknown) => {
      this.logger.error(
        `Voucher generation failed for booking ${booking.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    });

    return { ...html, ...(attachment ? { attachments: [attachment] } : {}) };
  }

  private async renderCancelled(
    payload: NotificationEmailJob,
    locale: NotificationEmailJob["locale"],
    data: Record<string, unknown>,
  ): Promise<RenderedEmail> {
    const booking = await this.loadBooking(payload.bookingId);
    const hotel = await this.hotels.findById(booking.hotelId);
    return renderBookingCancelled({
      locale,
      guestName: guestName(booking.guestFirstName, booking.guestLastName),
      reference: booking.publicReference,
      hotelName: hotel?.name ?? "Your hotel",
      checkIn: booking.checkIn.toISOString(),
      checkOut: booking.checkOut.toISOString(),
      refundMinor: number(data, "refundMinor") ?? 0,
      currency: booking.currencyCode,
      ...(text(data, "reason") ? { reason: text(data, "reason") } : {}),
    });
  }

  private async renderPaymentFailed(
    payload: NotificationEmailJob,
    locale: NotificationEmailJob["locale"],
    data: Record<string, unknown>,
  ): Promise<RenderedEmail> {
    const booking = await this.loadBooking(payload.bookingId);
    const hotel = await this.hotels.findById(booking.hotelId);
    return renderPaymentFailed({
      locale,
      guestName: guestName(booking.guestFirstName, booking.guestLastName),
      reference: booking.publicReference,
      hotelName: hotel?.name ?? "Your hotel",
      amountMinor: number(data, "amountMinor") ?? booking.totalAmountMinor,
      currency: booking.currencyCode,
      ...(text(data, "reason") ? { reason: text(data, "reason") } : {}),
      retryUrl: `${this.config.get<string>("frontendUrl") ?? ""}/bookings/${booking.publicReference}`,
    });
  }

  private async loadBooking(
    bookingId: string | undefined,
  ): Promise<BookingWithPayments["booking"]> {
    if (!bookingId) throw new NotFoundException("Notification has no booking");
    const record = await this.bookings.findById(bookingId);
    if (!record) throw new NotFoundException("Booking not found");
    return record.booking;
  }
}

const nightsBetween = (checkIn: Date, checkOut: Date): number =>
  Math.max(1, Math.round((checkOut.getTime() - checkIn.getTime()) / 86_400_000));

function text(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function number(data: Record<string, unknown>, key: string): number | undefined {
  const value = data[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
