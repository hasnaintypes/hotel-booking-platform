import { Global, Module } from "@nestjs/common";
import { AnalyticsRepository } from "./analytics.repository";
import { AuditRepository } from "./audit.repository";
import { BookingsRepository } from "./bookings.repository";
import { MigrationsRepository } from "./migrations.repository";
import { OffersRepository } from "./offers.repository";
import { PaymentsRepository } from "./payments.repository";
import { ReconciliationRepository } from "./reconciliation.repository";
import { ReviewsRepository } from "./reviews.repository";
import { StripeWebhookRepository } from "./stripe-webhook.repository";
import { HotelsRepository } from "./hotels.repository";
import { IdempotencyRepository } from "./idempotency.repository";
import { InboxRepository } from "./inbox.repository";
import { NotificationRepository } from "./notification.repository";
import { OutboxRepository } from "./outbox.repository";
import { UsersRepository } from "./users.repository";

@Global()
@Module({
  providers: [
    AnalyticsRepository,
    AuditRepository,
    UsersRepository,
    HotelsRepository,
    BookingsRepository,
    ReviewsRepository,
    MigrationsRepository,
    OffersRepository,
    PaymentsRepository,
    ReconciliationRepository,
    OutboxRepository,
    InboxRepository,
    NotificationRepository,
    IdempotencyRepository,
    StripeWebhookRepository,
  ],
  exports: [
    AnalyticsRepository,
    AuditRepository,
    UsersRepository,
    HotelsRepository,
    BookingsRepository,
    ReviewsRepository,
    MigrationsRepository,
    OffersRepository,
    PaymentsRepository,
    ReconciliationRepository,
    OutboxRepository,
    InboxRepository,
    NotificationRepository,
    IdempotencyRepository,
    StripeWebhookRepository,
  ],
})
export class DatabaseRepositoriesModule {}
