import { describe, expect, it, vi } from "vitest";
import type { ConfigService } from "@nestjs/config";
import type { NotificationEmailJob } from "@hotel-booking/contracts";
import type { JobQueue } from "../../domain/jobs/job-queue";
import type { EmailProvider } from "../../integrations/email/email-provider";
import type { NotificationRepository } from "../../database/repositories/notification.repository";
import type { BookingsRepository } from "../../database/repositories/bookings.repository";
import type { HotelsRepository } from "../../database/repositories/hotels.repository";
import type { UsersRepository } from "../../database/repositories/users.repository";
import { NotificationsService } from "./notifications.service";
import type { VoucherService } from "./voucher/voucher.service";

const USER_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

const payload = (overrides: Partial<NotificationEmailJob> = {}): NotificationEmailJob => ({
  messageKey: "auth:password-reset:user:1",
  template: "password_reset",
  recipient: "grace@example.test",
  locale: "en",
  category: "transactional",
  userId: USER_ID,
  data: { name: "Grace", resetUrl: "https://app.example.test/reset?token=abc", expiresMinutes: 30 },
  ...overrides,
});

function build(
  options: {
    claimed?: unknown;
    suppressedAddress?: boolean;
    marketingOptIn?: boolean;
    unsubscribedAt?: Date | null;
    send?: () => Promise<{ providerMessageId: string }>;
  } = {},
) {
  const queue = { enqueueInTransaction: vi.fn().mockResolvedValue("outbox-1") };
  const provider: EmailProvider = {
    name: "fake",
    supportsBounceWebhooks: false,
    send: vi.fn(options.send ?? (async () => ({ providerMessageId: "fake-1" }))),
  };
  const notifications = {
    claimDelivery: vi
      .fn()
      .mockResolvedValue("claimed" in options ? options.claimed : { id: "delivery-1" }),
    isAddressSuppressed: vi.fn().mockResolvedValue(options.suppressedAddress ?? false),
    markSent: vi.fn().mockResolvedValue(undefined),
    markFailed: vi.fn().mockResolvedValue(undefined),
    markSuppressed: vi.fn().mockResolvedValue(undefined),
    preferences: vi.fn().mockResolvedValue({
      userId: USER_ID,
      marketingOptIn: options.marketingOptIn ?? false,
      unsubscribedAt: options.unsubscribedAt ?? null,
      updatedAt: new Date(),
    }),
    unsubscribe: vi.fn(),
    updatePreferences: vi.fn(),
  };
  const config = {
    get: vi.fn((key: string) => {
      if (key === "mail.from") return "Hotel Booking Platform <no-reply@example.test>";
      if (key === "frontendUrl") return "https://app.example.test";
      return undefined;
    }),
  };

  const service = new NotificationsService(
    queue as unknown as JobQueue,
    provider,
    notifications as unknown as NotificationRepository,
    {} as BookingsRepository,
    {} as HotelsRepository,
    {} as UsersRepository,
    {} as VoucherService,
    config as unknown as ConfigService,
  );

  return { service, queue, provider, notifications };
}

describe("NotificationsService.deliverEmail", () => {
  it("renders and sends a transactional message, then marks the delivery sent", async () => {
    const { service, provider, notifications } = build();

    await service.deliverEmail(payload());

    expect(provider.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "grace@example.test",
        subject: "Reset your Hotel Booking Platform password",
        html: expect.stringContaining("https://app.example.test/reset?token=abc"),
        text: expect.stringContaining("Reset password"),
      }),
    );
    expect(notifications.markSent).toHaveBeenCalledWith("delivery-1", "fake", "fake-1");
  });

  it("marks a failed send and rethrows so the job retries", async () => {
    const { service, notifications } = build({
      send: async () => {
        throw new Error("provider unavailable");
      },
    });

    await expect(service.deliverEmail(payload())).rejects.toThrow("provider unavailable");
    expect(notifications.markFailed).toHaveBeenCalledWith("delivery-1", "provider unavailable");
    expect(notifications.markSent).not.toHaveBeenCalled();
  });

  it("deduplicates a terminal or in-flight message key", async () => {
    const { service, provider, notifications } = build({ claimed: undefined });

    await service.deliverEmail(payload());

    expect(notifications.claimDelivery).toHaveBeenCalledWith(expect.anything(), false);
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("passes the retry flag so a crashed pending delivery can be claimed again", async () => {
    const { service, notifications } = build();

    await service.deliverEmail(payload(), 2);

    expect(notifications.claimDelivery).toHaveBeenCalledWith(expect.anything(), true);
  });

  it("suppresses mail to an address the provider reported as undeliverable", async () => {
    const { service, provider, notifications } = build({ suppressedAddress: true });

    await service.deliverEmail(payload());

    expect(notifications.markSuppressed).toHaveBeenCalledWith(
      "delivery-1",
      "recipient address is suppressed",
    );
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("suppresses marketing without opt-in and sends it after opt-in", async () => {
    const marketing = payload({
      messageKey: "marketing:user:1",
      template: "marketing",
      category: "marketing",
      data: { name: "Grace", subject: "Hello", heading: "Hello", body: "Body" },
    });

    const optedOut = build({ marketingOptIn: false });
    await optedOut.service.deliverEmail(marketing);
    expect(optedOut.provider.send).not.toHaveBeenCalled();
    expect(optedOut.notifications.markSuppressed).toHaveBeenCalled();

    const optedIn = build({ marketingOptIn: true });
    await optedIn.service.deliverEmail(marketing);
    expect(optedIn.provider.send).toHaveBeenCalledTimes(1);
  });

  it("suppresses marketing after an unsubscribe even when the preference row says opted in", async () => {
    const { service, provider } = build({
      marketingOptIn: true,
      unsubscribedAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    await service.deliverEmail(
      payload({
        messageKey: "marketing:user:2",
        template: "marketing",
        category: "marketing",
        data: { name: "Grace", subject: "Hello", heading: "Hello", body: "Body" },
      }),
    );

    expect(provider.send).not.toHaveBeenCalled();
  });

  it("keeps transactional mail working after an unsubscribe", async () => {
    const { service, provider } = build({
      marketingOptIn: false,
      unsubscribedAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    await service.deliverEmail(payload());

    expect(provider.send).toHaveBeenCalledTimes(1);
  });

  it("drops a payload with no recipient without claiming a delivery", async () => {
    const { service, provider, notifications } = build();

    await service.deliverEmail(payload({ recipient: "" }));

    expect(notifications.claimDelivery).not.toHaveBeenCalled();
    expect(provider.send).not.toHaveBeenCalled();
  });
});

describe("NotificationsService queue producers", () => {
  it("queues a booking confirmation inside the supplied transaction with a stable key", async () => {
    const { service, queue } = build();
    const executor = {} as never;

    await service.queueBookingConfirmation({
      executor,
      booking: {
        id: "booking-1",
        guestEmail: "guest@example.test",
        currencyCode: "GBP",
        cancellationReason: null,
      },
    });

    expect(queue.enqueueInTransaction).toHaveBeenCalledWith(
      executor,
      "notifications.email",
      expect.objectContaining({
        messageKey: "booking:confirmed:booking-1",
        template: "booking_confirmation",
        recipient: "guest@example.test",
        category: "transactional",
        locale: "en",
        bookingId: "booking-1",
      }),
    );
  });

  it("does not enqueue a booking with no guest email", async () => {
    const { service, queue } = build();

    await service.queueBookingConfirmation({
      executor: {} as never,
      booking: {
        id: "booking-2",
        guestEmail: null,
        currencyCode: "GBP",
        cancellationReason: null,
      },
    });

    expect(queue.enqueueInTransaction).not.toHaveBeenCalled();
  });

  it("keeps the caller's request id on a marketing enqueue", async () => {
    const { service, queue } = build();

    await service.queueMarketing({
      executor: {} as never,
      userId: USER_ID,
      email: "grace@example.test",
      name: "Grace",
      subject: "Hello",
      heading: "Hello",
      body: "Body",
      requestId: "req-12345678",
    });

    expect(queue.enqueueInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      "notifications.email",
      expect.objectContaining({ requestId: "req-12345678", category: "marketing" }),
    );
  });
});
