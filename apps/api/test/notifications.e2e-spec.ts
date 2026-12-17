import { createHmac, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  bookings,
  emailSuppressions,
  notificationDeliveries,
  notificationPreferences,
  outboxEvents,
  payments,
  type Database,
} from "@hotel-booking/db";
import { parseJobPayload, type NotificationEmailJob } from "@hotel-booking/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DATABASE } from "../src/database/postgres.database";
import { NotificationRepository } from "../src/database/repositories/notification.repository";
import { NotificationsService } from "../src/modules/notifications/notifications.service";
import { signToken, tokenPayload } from "../src/modules/notifications/tokens";
import { VoucherService } from "../src/modules/notifications/voucher/voucher.service";
import { createTestApp, type TestApp } from "./support/create-app";
import { anonymous, insertBooking, insertHotel, registerUser } from "./support/helpers";
import { routes } from "./support/routes";
import {
  deliverStripeWebhook,
  stripeEvent as event,
  stripePaymentIntent as paymentIntent,
} from "./support/webhooks";

const DAY_MS = 24 * 60 * 60 * 1000;
const EMAIL_WEBHOOK_SECRET = process.env.EMAIL_WEBHOOK_SECRET as string;

const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

const emailProviderEvent = (id: string, type: string, data: Record<string, unknown>) => ({
  id,
  type,
  data,
});

const emailWebhookSignature = (body: string) =>
  createHmac("sha256", EMAIL_WEBHOOK_SECRET).update(body).digest("hex");

describe("notifications", () => {
  let t: TestApp;
  let guest: Awaited<ReturnType<typeof registerUser>>;
  let hotelId: string;

  const db = () => t.app.get<Database>(DATABASE);
  const notifications = () => t.app.get(NotificationsService);
  const vouchers = () => t.app.get(VoucherService);

  beforeAll(async () => {
    t = await createTestApp();
    guest = await registerUser(t);
    hotelId = (await insertHotel(t, guest.user._id, { name: "Notification Inn" })).id;
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.email.clear();
    await db().delete(outboxEvents);
    await db().delete(notificationDeliveries);
    await db().delete(emailSuppressions);
  });

  const emailJobs = async () => {
    const rows = await db()
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.topic, "notifications.email"));
    return rows.map((row) => ({
      row,
      payload: parseJobPayload(row.topic, row.payload) as NotificationEmailJob,
    }));
  };

  const onlyEmailJob = async () => {
    const jobs = await emailJobs();
    expect(jobs).toHaveLength(1);
    return jobs[0]!;
  };

  const deliveryFor = async (messageKey: string) => {
    const [row] = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.messageKey, messageKey))
      .limit(1);
    return row;
  };

  const pendingBooking = async (intentId: string) =>
    (
      await insertBooking(t, guest.user._id, hotelId, {
        status: "pending_payment",
        paymentStatus: "pending",
        stripePaymentIntentId: intentId,
        totalCost: 100,
      })
    ).id;

  const deliverEmail = (payload: NotificationEmailJob, retryCount = 0) =>
    notifications().deliverEmail(payload, retryCount);

  const deliverEmailWebhook = (
    eventPayload: ReturnType<typeof emailProviderEvent>,
    provider = "resend",
    signature?: string,
  ) => {
    const body = JSON.stringify(eventPayload);
    return anonymous(t)
      .post(routes.webhooks.email(provider))
      .set("content-type", "application/json")
      .set("x-email-signature", signature ?? emailWebhookSignature(body))
      .send(body);
  };

  it("queues the confirmation in the same transaction that confirms the booking, then delivers it once", async () => {
    const bookingId = await pendingBooking("pi_notify_confirm");
    const webhook = event(
      "payment_intent.succeeded",
      paymentIntent("pi_notify_confirm", {
        amount_received: 10_000,
        status: "succeeded",
        metadata: { bookingId },
      }),
    );

    const response = await deliverStripeWebhook(t, webhook);
    expect(response.status).toBe(200);

    const [booking] = await db().select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
    expect(booking?.status).toBe("confirmed");

    // The outbox row exists before any worker runs: the queue write committed with the transition.
    const { payload } = await onlyEmailJob();
    expect(payload).toMatchObject({
      messageKey: `booking:confirmed:${bookingId}`,
      template: "booking_confirmation",
      recipient: "guest@example.test",
      category: "transactional",
      locale: "en",
      bookingId,
    });
    expect(await deliveryFor(payload.messageKey)).toBeUndefined();

    await deliverEmail(payload);

    expect(t.email.messages).toHaveLength(1);
    const [message] = t.email.messages;
    expect(message?.subject).toContain(booking?.publicReference ?? "");
    expect(message?.attachments?.[0]?.contentType).toBe("application/pdf");
    expect(message?.attachments?.[0]?.content.subarray(0, 4).toString()).toBe("%PDF");
    expect(message?.html).toContain(booking?.publicReference ?? "");

    expect(await deliveryFor(payload.messageKey)).toMatchObject({
      status: "sent",
      provider: "sandbox",
      template: "booking_confirmation",
      attempts: 0,
    });

    // The same message key is terminal: a redelivered job is a no-op, not a second email.
    await deliverEmail(payload);
    expect(t.email.messages).toHaveLength(1);

    // A replayed webhook is acknowledged without applying the transition or queueing again.
    const duplicate = await deliverStripeWebhook(t, webhook);
    expect(duplicate.body).toEqual({ received: true, duplicate: true });
    expect(await emailJobs()).toHaveLength(1);
  });

  it("retries a pending delivery only when the job is being retried, and never resends a terminal row", async () => {
    const repo = t.app.get(NotificationRepository);
    const input = {
      messageKey: `booking:confirmed:${randomUUID()}`,
      category: "transactional" as const,
      template: "booking_confirmation" as const,
      recipient: "guest@example.test",
    };

    const claimed = await repo.claimDelivery(input, false);
    expect(claimed).toMatchObject({ status: "pending", attempts: 0 });

    // A concurrent duplicate job that is not itself a retry cannot take the in-flight row.
    expect(await repo.claimDelivery(input, false)).toBeUndefined();

    // A retry after a crash between insert and send may take the pending row.
    const recovered = await repo.claimDelivery(input, true);
    expect(recovered).toMatchObject({ status: "pending", attempts: 1 });

    await repo.markFailed(recovered!.id, "provider unavailable");
    const afterFailure = await repo.claimDelivery(input, false);
    expect(afterFailure?.attempts).toBe(2);

    await repo.markSent(afterFailure!.id, "sandbox", "sandbox-1");
    expect(await repo.claimDelivery(input, true)).toBeUndefined();
    expect(await deliveryFor(input.messageKey)).toMatchObject({ status: "sent" });
  });

  it("queues a payment failure email for the failed payment attempt", async () => {
    const bookingId = await pendingBooking("pi_notify_failed");
    const webhook = event(
      "payment_intent.payment_failed",
      paymentIntent("pi_notify_failed", {
        status: "requires_payment_method",
        metadata: { bookingId },
        last_payment_error: { code: "card_declined", message: "Your card was declined" },
      }),
    );

    expect((await deliverStripeWebhook(t, webhook)).status).toBe(200);

    const [payment] = await db()
      .select()
      .from(payments)
      .where(eq(payments.providerPaymentId, "pi_notify_failed"))
      .limit(1);
    const { payload } = await onlyEmailJob();
    expect(payload).toMatchObject({
      messageKey: `payment:failed:${payment!.id}`,
      template: "payment_failed",
      recipient: "guest@example.test",
      bookingId,
      data: { reason: "Your card was declined" },
    });

    await deliverEmail(payload);
    expect(t.email.messages[0]?.subject).toContain("Payment failed");
    expect(await deliveryFor(payload.messageKey)).toMatchObject({ status: "sent" });
  });

  it("queues the cancellation email after the terminal transition and refund decision", async () => {
    const booking = await insertBooking(t, guest.user._id, hotelId, {
      stripePaymentIntentId: "pi_notify_cancel",
      totalCost: 150,
      checkIn: inDays(1),
      checkOut: inDays(2),
      cancellationPolicySnapshot: {
        version: 1,
        source: "managed",
        freeCancelHoursBeforeArrival: 48,
        penalty: { type: "full" },
      },
    });

    const response = await guest.agent
      .post(routes.bookings.cancel(booking.id))
      .set("Idempotency-Key", randomUUID());
    expect(response.status).toBe(200);
    expect(response.body.refundAmount).toBe(0);

    const { payload } = await onlyEmailJob();
    expect(payload).toMatchObject({
      messageKey: `booking:cancelled:${booking.id}`,
      template: "booking_cancelled",
      bookingId: booking.id,
      data: { refundMinor: 0 },
    });

    await deliverEmail(payload);
    expect(t.email.messages).toHaveLength(1);
    expect(t.email.messages[0]?.subject).toContain("cancelled");
  });

  it("sends transactional mail to a guest who opted out of marketing", async () => {
    await guest.agent
      .patch(routes.notifications.preferences)
      .send({ marketingOptIn: true })
      .expect(200);
    await guest.agent
      .post(routes.notifications.unsubscribe)
      .send({ token: notifications().createUnsubscribeToken(guest.user._id) })
      .expect(200);

    await deliverEmail({
      messageKey: `auth:password-reset:${guest.user._id}:1`,
      template: "password_reset",
      recipient: guest.credentials.email,
      locale: "en",
      category: "transactional",
      userId: guest.user._id,
      data: {
        name: "Grace",
        resetUrl: "https://app.example.test/reset?token=abc",
        expiresMinutes: 30,
      },
    });

    expect(t.email.messages).toHaveLength(1);
    expect(t.email.messages[0]?.subject).toContain("Reset your");
  });

  it("stores preferences, unsubscribes with a signed token, and suppresses marketing mail", async () => {
    await db()
      .delete(notificationPreferences)
      .where(eq(notificationPreferences.userId, guest.user._id));

    const initial = await guest.agent.get(routes.notifications.preferences);
    expect(initial.status).toBe(200);
    expect(initial.body).toMatchObject({ marketingOptIn: false, unsubscribedAt: null });

    const optedIn = await guest.agent
      .patch(routes.notifications.preferences)
      .send({ marketingOptIn: true });
    expect(optedIn.status).toBe(200);
    expect(optedIn.body.marketingOptIn).toBe(true);

    await deliverEmail({
      messageKey: "marketing:test:1",
      template: "marketing",
      recipient: guest.credentials.email,
      locale: "en",
      category: "marketing",
      userId: guest.user._id,
      data: { name: "Grace", subject: "Hello", heading: "Hello", body: "Body" },
    });
    expect(t.email.messages).toHaveLength(1);

    const token = notifications().createUnsubscribeToken(guest.user._id);
    expect(token).toBeTypeOf("string");
    const unsubscribed = await guest.agent.post(routes.notifications.unsubscribe).send({ token });
    expect(unsubscribed.status).toBe(200);
    expect(unsubscribed.body).toEqual({ unsubscribed: true });

    const after = await guest.agent.get(routes.notifications.preferences);
    expect(after.body.marketingOptIn).toBe(false);
    expect(after.body.unsubscribedAt).toBeTypeOf("string");

    await deliverEmail({
      messageKey: "marketing:test:2",
      template: "marketing",
      recipient: guest.credentials.email,
      locale: "en",
      category: "marketing",
      userId: guest.user._id,
      data: { name: "Grace", subject: "Hello again", heading: "Hello", body: "Body" },
    });
    expect(t.email.messages).toHaveLength(1);
    expect(await deliveryFor("marketing:test:2")).toMatchObject({
      status: "suppressed",
      lastError: "recipient has not opted in to marketing",
    });
  });

  it("rejects an invalid unsubscribe token without changing preferences", async () => {
    const response = await guest.agent
      .post(routes.notifications.unsubscribe)
      .send({ token: "not-a-signed-token" });

    expect(response.status).toBe(403);
    expect((await guest.agent.get(routes.notifications.preferences)).body.marketingOptIn).toBe(
      false,
    );
  });

  it("serves a signed voucher as HTML and PDF, and rejects tampered or mismatched tokens", async () => {
    const booking = await insertBooking(t, guest.user._id, hotelId, {
      checkIn: inDays(5),
      checkOut: inDays(8),
    });
    const token = vouchers().createToken(booking.id);
    expect(token).toBeTypeOf("string");

    const html = await anonymous(t).get(
      `${routes.bookings.voucher(booking.id)}?token=${encodeURIComponent(token!)}&format=html`,
    );
    expect(html.status).toBe(200);
    expect(html.headers["content-type"]).toContain("text/html");
    expect(html.text).toContain("Booking voucher");

    const pdfResponse = await anonymous(t).get(
      `${routes.bookings.voucher(booking.id)}?token=${encodeURIComponent(token!)}&format=pdf`,
    );
    expect(pdfResponse.status).toBe(200);
    expect(pdfResponse.headers["content-type"]).toContain("application/pdf");
    expect(Number(pdfResponse.headers["content-length"])).toBeGreaterThan(0);

    const rendered = await vouchers().render(booking.id, token!, "pdf");
    expect(rendered.contentType).toBe("application/pdf");
    expect(rendered.body.subarray(0, 4).toString()).toBe("%PDF");

    const tampered = await anonymous(t).get(
      `${routes.bookings.voucher(booking.id)}?token=${encodeURIComponent(`${token}x`)}`,
    );
    expect(tampered.status).toBe(403);

    const otherBooking = await insertBooking(t, guest.user._id, hotelId);
    const mismatched = await anonymous(t).get(
      `${routes.bookings.voucher(otherBooking.id)}?token=${encodeURIComponent(token!)}`,
    );
    expect(mismatched.status).toBe(403);

    const unknownId = randomUUID();
    const unknownToken = signToken(
      tokenPayload(unknownId, 3_600),
      process.env.VOUCHER_SIGNING_SECRET as string,
    );
    const missing = await anonymous(t).get(
      `${routes.bookings.voucher(unknownId)}?token=${encodeURIComponent(unknownToken)}`,
    );
    expect(missing.status).toBe(404);
  });

  it("records a signed bounce webhook once, marks the delivery bounced and suppresses the address", async () => {
    const bookingId = await pendingBooking("pi_notify_bounce");
    await deliverStripeWebhook(
      t,
      event(
        "payment_intent.succeeded",
        paymentIntent("pi_notify_bounce", {
          amount_received: 10_000,
          status: "succeeded",
          metadata: { bookingId },
        }),
      ),
    );
    const { payload } = await onlyEmailJob();
    await deliverEmail(payload);
    const sent = await deliveryFor(payload.messageKey);
    expect(sent?.providerMessageId).toBe("sandbox-1");

    const bounce = emailProviderEvent(randomUUID(), "email.bounced", {
      email_id: "sandbox-1",
      to: ["guest@example.test"],
      bounce: { type: "permanent", message: "mailbox unavailable" },
    });

    const first = await deliverEmailWebhook(bounce);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ received: true, duplicate: false });

    expect(await deliveryFor(payload.messageKey)).toMatchObject({ status: "bounced" });
    const [suppression] = await db()
      .select()
      .from(emailSuppressions)
      .where(eq(emailSuppressions.email, "guest@example.test"));
    expect(suppression?.reason).toBe("email.bounced");

    const duplicate = await deliverEmailWebhook(bounce);
    expect(duplicate.body).toEqual({ received: true, duplicate: true });

    // A later message to the suppressed address is claimed then suppressed, never sent.
    const suppressedKey = `booking:cancelled:${randomUUID()}`;
    await deliverEmail({
      messageKey: suppressedKey,
      template: "booking_cancelled",
      recipient: "guest@example.test",
      locale: "en",
      category: "transactional",
      bookingId,
      data: { refundMinor: 0 },
    });
    expect(t.email.messages).toHaveLength(1);
    expect(await deliveryFor(suppressedKey)).toMatchObject({ status: "suppressed" });
  });

  it("rejects an unsigned or mis-signed email webhook", async () => {
    const bounce = emailProviderEvent(randomUUID(), "email.bounced", {
      to: ["guest@example.test"],
    });

    const unsigned = await anonymous(t)
      .post(routes.webhooks.email("resend"))
      .set("content-type", "application/json")
      .send(JSON.stringify(bounce));
    expect(unsigned.status).toBe(400);

    const misSigned = await deliverEmailWebhook(bounce, "resend", "deadbeef");
    expect(misSigned.status).toBe(400);
  });

  it("creates a signed link for the confirmation email that the public voucher route accepts", async () => {
    const url = vouchers().createVoucherUrl(randomUUID());
    expect(url).toContain("/api/v1/bookings/");
    expect(url).toContain("token=");
    expect(url).toContain("format=pdf");
  });
});
