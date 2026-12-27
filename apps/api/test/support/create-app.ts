import { INestApplication, Type } from "@nestjs/common";
import { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { sql } from "drizzle-orm";
import type { Database } from "@hotel-booking/db";
import { DATABASE } from "../../src/database/postgres.database";
import { AppModule } from "../../src/app.module";
import { ConfigService } from "@nestjs/config";
import { configureApp } from "../../src/app.setup";
import { setupSwagger } from "../../src/config/swagger.config";
import { ERROR_TRACKER, type ErrorTracker } from "../../src/common/errors/error-tracker";
import { CloudinaryService } from "../../src/integrations/cloudinary/cloudinary.service";
import { runStripeCall, StripeService } from "../../src/integrations/stripe/stripe.service";
import { MetricsService } from "../../src/common/metrics/metrics.service";
import { CLOCK, SystemClock, type Clock } from "../../src/common/clock";
import { LOG_DESTINATION } from "../../src/common/logging/logging.module";
import { createFakeCloudinary } from "./fakes";
import { createFakeStripe, type FakeStripeProvider } from "./fake-stripe";
import { FaultController } from "./fault.controller";
import { LogSink } from "./log-sink";
import { EMAIL_PROVIDER } from "../../src/integrations/email/email-provider";
import { SandboxEmailProvider } from "../../src/integrations/email/sandbox-email.provider";

export type TestApp = {
  app: INestApplication;
  stripe: ReturnType<typeof createFakeStripe>;
  cloudinary: ReturnType<typeof createFakeCloudinary>;
  /** The in-memory email transport, so a test can assert what the worker sent. */
  email: SandboxEmailProvider;
  logs: LogSink;
  close: () => Promise<void>;
};

export type CreateTestAppOptions = {
  /** Adds the test-only controller that raises each error class. */
  faults?: boolean;
  controllers?: Type<unknown>[];
  /** Mounts the API documentation the way main.ts does. */
  docs?: boolean;
  /** Freezes the background-job clock so TTLs and staleness thresholds run without sleeping. */
  clock?: Clock;
  /**
   * Reuses a provider account, so a second application sees the effects of the first one's calls.
   * Required by tests that restart the process.
   */
  stripeProvider?: FakeStripeProvider;
  /**
   * Truncates the fixture tables on boot. Defaults to true for a test file's first application;
   * a restart passes false so the crashed process's rows are still there.
   */
  resetDatabase?: boolean;
  /** Replaces error reporting, so a test can assert what a 5xx reported and what a 4xx did not. */
  errorTracker?: ErrorTracker;
  /** Reuses a recording transport, so a test can assert exactly which messages were sent. */
  emailProvider?: SandboxEmailProvider;
};

/**
 * Boots the real application module with the production request pipeline
 * (`configureApp`) and external services replaced by fakes.
 */
export async function createTestApp(options: CreateTestAppOptions = {}): Promise<TestApp> {
  const stripe = createFakeStripe(options.stripeProvider);
  const cloudinary = createFakeCloudinary();
  const email = options.emailProvider ?? new SandboxEmailProvider();

  const logs = new LogSink();
  const controllers = [
    ...(options.faults ? [FaultController] : []),
    ...(options.controllers ?? []),
  ];

  const builder = Test.createTestingModule({ imports: [AppModule], controllers })
    .overrideProvider(CLOCK)
    .useValue(options.clock ?? new SystemClock())
    .overrideProvider(StripeService)
    .useValue(stripe)
    .overrideProvider(CloudinaryService)
    .useValue(cloudinary)
    .overrideProvider(EMAIL_PROVIDER)
    .useValue(email)
    .overrideProvider(LOG_DESTINATION)
    .useValue(logs);

  if (options.errorTracker) {
    builder.overrideProvider(ERROR_TRACKER).useValue(options.errorTracker);
  }

  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureApp(app);
  if (options.docs) setupSwagger(app, app.get(ConfigService));
  await app.init();

  // The real StripeService instruments every call; the double is a plain object, so give it the
  // same instrumentation against the application's registry.
  const metrics = app.get(MetricsService);
  Object.assign(stripe, {
    call: <T>(operation: string, request: () => Promise<T>) =>
      runStripeCall(operation, request, (name, outcome, seconds) =>
        metrics.recordStripeCall(name, outcome, seconds),
      ),
  });

  if (options.resetDatabase !== false) {
    // Each test file starts from a clean PostgreSQL identity state. Files run in sequence.
    // Truncating users cascades into booking tables, whose append-only trigger is not wanted here.
    await app.get<Database>(DATABASE).transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`truncate table "users" cascade`);
      await tx.execute(sql`truncate table "analytics_snapshots"`);
      await tx.execute(sql`truncate table "idempotency_keys"`);
      await tx.execute(sql`truncate table "notification_deliveries"`);
      await tx.execute(sql`truncate table "email_suppressions"`);
      await tx.execute(sql`truncate table "rate_limit_hits"`);
      await tx.execute(sql`truncate table "suppliers" cascade`);
      await tx.execute(sql`truncate table "pricing_rules"`);
    });
  }

  return {
    app,
    stripe,
    cloudinary,
    email,
    logs,
    close: async () => {
      await app.close();
    },
  };
}
