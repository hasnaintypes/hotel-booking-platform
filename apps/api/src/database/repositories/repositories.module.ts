import { Global, Module } from "@nestjs/common";
import { AnalyticsRepository } from "./analytics.repository";
import { AuditRepository } from "./audit.repository";
import { AuthTokensRepository } from "./auth-token.repository";
import { BookingsRepository } from "./bookings.repository";
import { MigrationsRepository } from "./migrations.repository";
import { FeatureFlagRepository } from "./feature-flag.repository";
import { OffersRepository } from "./offers.repository";
import { PaymentsRepository } from "./payments.repository";
import { ReconciliationRepository } from "./reconciliation.repository";
import { ReviewsRepository } from "./reviews.repository";
import { SessionsRepository } from "./session.repository";
import { StripeWebhookRepository } from "./stripe-webhook.repository";
import { HotelsRepository } from "./hotels.repository";
import { IdempotencyRepository } from "./idempotency.repository";
import { InboxRepository } from "./inbox.repository";
import { NotificationRepository } from "./notification.repository";
import { OutboxRepository } from "./outbox.repository";
import { PricingRuleRepository } from "./pricing-rule.repository";
import { PrivacyRepository } from "./privacy.repository";
import { SupplierEffectsRepository } from "./supplier-effect.repository";
import { SuppliersRepository } from "./supplier.repository";
import { UsersRepository } from "./users.repository";

@Global()
@Module({
  providers: [
    AnalyticsRepository,
    AuditRepository,
    AuthTokensRepository,
    SessionsRepository,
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
    PrivacyRepository,
    FeatureFlagRepository,
    PricingRuleRepository,
    SupplierEffectsRepository,
    SuppliersRepository,
  ],
  exports: [
    AnalyticsRepository,
    AuditRepository,
    AuthTokensRepository,
    SessionsRepository,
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
    PrivacyRepository,
    FeatureFlagRepository,
    PricingRuleRepository,
    SupplierEffectsRepository,
    SuppliersRepository,
  ],
})
export class DatabaseRepositoriesModule {}
