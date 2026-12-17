import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AccountThrottleTracker } from "./common/security/account-throttle-tracker";
import { DatabaseThrottlerStorage } from "./common/security/database-throttler-storage";
import { ClockModule } from "./common/clock";
import { CommonModule } from "./common/common.module";
import { ErrorTrackingModule } from "./common/errors/error-tracking.module";
import { IdempotencyModule } from "./common/idempotency/idempotency.module";
import { AppLoggingModule } from "./common/logging/logging.module";
import { MetricsModule } from "./common/metrics/metrics.module";
import { configuration } from "./config/configuration";
import { validateEnv } from "./config/env.validation";
import { PostgresModule } from "./database/postgres.module";
import { DatabaseRepositoriesModule } from "./database/repositories/repositories.module";
import { CloudinaryModule } from "./integrations/cloudinary/cloudinary.module";
import { EmailModule } from "./integrations/email/email.module";
import { LlmModule } from "./integrations/llm/llm.module";
import { StripeModule } from "./integrations/stripe/stripe.module";
import { JobsModule } from "./modules/jobs/jobs.module";
import { MetricsFeatureModule } from "./modules/metrics/metrics.module";
import { PaymentsModule } from "./modules/payments/payments.module";
import { WebhooksModule } from "./modules/webhooks/webhooks.module";
import { HealthModule } from "./modules/health/health.module";
import { RoutesModule } from "./routes/routes.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [configuration],
      validate: validateEnv,
    }),
    AppLoggingModule,
    MetricsModule,
    ErrorTrackingModule,
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      // Sessions are opaque database rows; JwtService only signs the short-lived OAuth state token.
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>("jwt.secret"),
      }),
    }),
    ClockModule,
    CommonModule,
    IdempotencyModule,
    PostgresModule,
    DatabaseRepositoriesModule,
    ThrottlerModule.forRootAsync({
      inject: [DatabaseThrottlerStorage, AccountThrottleTracker],
      useFactory: (storage: DatabaseThrottlerStorage, tracker: AccountThrottleTracker) => ({
        storage,
        throttlers: [
          { name: "default", ttl: 900_000, limit: 200 },
          {
            name: "account",
            ttl: 900_000,
            limit: 200,
            getTracker: (req) => tracker.track(req),
          },
        ],
      }),
    }),
    StripeModule,
    CloudinaryModule,
    LlmModule,
    EmailModule,
    PaymentsModule,
    WebhooksModule,
    JobsModule,
    MetricsFeatureModule,
    RoutesModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
