import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import {
  emailSuppressions,
  inboxEvents,
  notificationDeliveries,
  notificationPreferences,
  type Database,
  type EmailSuppression,
  type NotificationDelivery,
  type Transaction,
} from "@hotel-booking/db";
import type {
  EmailProviderEvent,
  NotificationCategory,
  NotificationTemplate,
} from "@hotel-booking/contracts";
import { DATABASE } from "../postgres.database";

export type ClaimDeliveryInput = {
  messageKey: string;
  category: NotificationCategory;
  template: NotificationTemplate;
  recipient: string;
  bookingId?: string;
  userId?: string;
  metadata?: Record<string, unknown>;
};

export type NotificationPreferenceRecord = {
  userId: string;
  marketingOptIn: boolean;
  unsubscribedAt: Date | null;
  updatedAt: Date;
};

const TERMINAL_STATUSES = ["sent", "bounced", "suppressed"] as const;

/**
 * Delivery and consent storage for the notification layer. The unique `message_key` is what makes
 * duplicate suppression work: a job claims the row once, and a redelivery of a terminal row is a
 * no-op. A `failed` row may be retried; a `pending` row may be retried only by a job that is itself
 * being retried (which covers a crash between insert and send).
 */
@Injectable()
export class NotificationRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async claimDelivery(
    input: ClaimDeliveryInput,
    allowPendingRetry: boolean,
  ): Promise<NotificationDelivery | undefined> {
    const [inserted] = await this.db
      .insert(notificationDeliveries)
      .values({
        messageKey: input.messageKey,
        category: input.category,
        template: input.template,
        recipient: input.recipient,
        status: "pending",
        attempts: 0,
        ...(input.bookingId ? { bookingId: input.bookingId } : {}),
        ...(input.userId ? { userId: input.userId } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
      })
      .onConflictDoNothing({ target: notificationDeliveries.messageKey })
      .returning();

    if (inserted) return inserted;

    const retryable = allowPendingRetry
      ? or(
          eq(notificationDeliveries.status, "failed"),
          eq(notificationDeliveries.status, "pending"),
        )
      : eq(notificationDeliveries.status, "failed");

    const [retried] = await this.db
      .update(notificationDeliveries)
      .set({
        status: "pending",
        attempts: sql`${notificationDeliveries.attempts} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(notificationDeliveries.messageKey, input.messageKey), retryable))
      .returning();

    return retried;
  }

  async markSent(
    id: string,
    provider: string,
    providerMessageId: string,
  ): Promise<NotificationDelivery | undefined> {
    const [row] = await this.db
      .update(notificationDeliveries)
      .set({
        status: "sent",
        provider,
        providerMessageId,
        sentAt: new Date(),
        updatedAt: new Date(),
        lastError: null,
      })
      .where(eq(notificationDeliveries.id, id))
      .returning();
    return row;
  }

  async markFailed(id: string, error: string): Promise<void> {
    await this.db
      .update(notificationDeliveries)
      .set({
        status: "failed",
        lastError: error.slice(0, 2_000),
        updatedAt: new Date(),
      })
      .where(eq(notificationDeliveries.id, id));
  }

  async markSuppressed(id: string, reason: string): Promise<void> {
    await this.db
      .update(notificationDeliveries)
      .set({
        status: "suppressed",
        lastError: reason.slice(0, 2_000),
        updatedAt: new Date(),
      })
      .where(eq(notificationDeliveries.id, id));
  }

  async findByMessageKey(messageKey: string): Promise<NotificationDelivery | undefined> {
    const [row] = await this.db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.messageKey, messageKey))
      .limit(1);
    return row;
  }

  async list(limit = 100): Promise<NotificationDelivery[]> {
    return this.db
      .select()
      .from(notificationDeliveries)
      .orderBy(desc(notificationDeliveries.createdAt))
      .limit(Math.min(Math.max(limit, 1), 500));
  }

  async isAddressSuppressed(email: string): Promise<boolean> {
    const [row] = await this.db
      .select({ email: emailSuppressions.email })
      .from(emailSuppressions)
      .where(eq(emailSuppressions.email, email.toLowerCase()))
      .limit(1);
    return Boolean(row);
  }

  async suppressAddress(email: string, reason: string): Promise<EmailSuppression | undefined> {
    const [row] = await this.db
      .insert(emailSuppressions)
      .values({ email: email.toLowerCase(), reason: reason.slice(0, 200) })
      .onConflictDoNothing({ target: emailSuppressions.email })
      .returning();
    return row;
  }

  async preferences(userId: string): Promise<NotificationPreferenceRecord> {
    const [row] = await this.db
      .select()
      .from(notificationPreferences)
      .where(eq(notificationPreferences.userId, userId))
      .limit(1);

    return (
      row ?? {
        userId,
        marketingOptIn: false,
        unsubscribedAt: null,
        updatedAt: new Date(),
      }
    );
  }

  async updatePreferences(
    userId: string,
    marketingOptIn: boolean,
  ): Promise<NotificationPreferenceRecord> {
    const now = new Date();
    const [row] = await this.db
      .insert(notificationPreferences)
      .values({
        userId,
        marketingOptIn,
        unsubscribedAt: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: notificationPreferences.userId,
        set: {
          marketingOptIn,
          // Re-opting in clears a previous unsubscribe; opting out leaves the timestamp alone.
          ...(marketingOptIn ? { unsubscribedAt: null } : {}),
          updatedAt: now,
        },
      })
      .returning();
    return row;
  }

  async unsubscribe(userId: string): Promise<NotificationPreferenceRecord> {
    const now = new Date();
    const [row] = await this.db
      .insert(notificationPreferences)
      .values({
        userId,
        marketingOptIn: false,
        unsubscribedAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: notificationPreferences.userId,
        set: { marketingOptIn: false, unsubscribedAt: now, updatedAt: now },
      })
      .returning();
    return row;
  }

  /**
   * Records a verified provider event once. Bounce/complaint events mark the delivery `bounced`
   * and suppress the address; the inbox row is the idempotency key, so a replayed webhook is a
   * no-op. Returns false when the event id was already seen.
   */
  async recordProviderEvent(provider: string, event: EmailProviderEvent): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [recorded] = await tx
        .insert(inboxEvents)
        .values({
          provider: `email:${provider}`.slice(0, 100),
          eventId: event.id.slice(0, 255),
          eventType: event.type.slice(0, 200),
          payload: event,
        })
        .onConflictDoNothing({
          target: [inboxEvents.provider, inboxEvents.eventId],
        })
        .returning({ id: inboxEvents.id });

      if (!recorded) return false;

      if (isBounce(event.type)) {
        await this.applyBounce(tx, event);
      }

      await tx
        .update(inboxEvents)
        .set({ processedAt: new Date() })
        .where(eq(inboxEvents.id, recorded.id));

      return true;
    });
  }

  private async applyBounce(tx: Transaction, event: EmailProviderEvent): Promise<void> {
    const recipient = recipientOf(event);
    const providerMessageId = event.data.email_id;

    if (providerMessageId) {
      await tx
        .update(notificationDeliveries)
        .set({
          status: "bounced",
          lastError: `Provider reported ${event.type}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(notificationDeliveries.providerMessageId, providerMessageId),
            inArray(notificationDeliveries.status, ["pending", "sent"]),
          ),
        );
    } else if (recipient) {
      await tx
        .update(notificationDeliveries)
        .set({
          status: "bounced",
          lastError: `Provider reported ${event.type}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(notificationDeliveries.recipient, recipient),
            eq(notificationDeliveries.status, "sent"),
          ),
        );
    }

    if (recipient) {
      await tx
        .insert(emailSuppressions)
        .values({
          email: recipient.toLowerCase(),
          reason: event.type.slice(0, 200),
        })
        .onConflictDoNothing({ target: emailSuppressions.email });
    }
  }

  /** Test and operational helper: removes every delivery, preference and suppression row. */
  async clear(): Promise<void> {
    await this.db.delete(notificationDeliveries);
    await this.db.delete(notificationPreferences);
    await this.db.delete(emailSuppressions);
  }
}

function recipientOf(event: EmailProviderEvent): string | undefined {
  return event.data.recipient ?? event.data.to?.[0];
}

function isBounce(type: string): boolean {
  const normalized = type.toLowerCase();
  return (
    normalized.includes("bounce") ||
    normalized.includes("complain") ||
    normalized.includes("suppress")
  );
}

function terminal(status: string): boolean {
  return (TERMINAL_STATUSES as readonly string[]).includes(status);
}

export { terminal as isTerminalDeliveryStatus };
