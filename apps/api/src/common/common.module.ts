import { Global, Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { GlobalExceptionFilter } from "./errors/global-exception.filter";
import { JwtAuthGuard } from "./guards/jwt-auth.guard";
import { OptionalJwtAuthGuard } from "./guards/optional-jwt-auth.guard";
import { RolesGuard } from "./guards/roles.guard";
import { AccountThrottleTracker } from "./security/account-throttle-tracker";
import { DatabaseThrottlerStorage } from "./security/database-throttler-storage";
import { AuthTokensService } from "./session/auth-tokens.service";
import { SessionService } from "./session/session.service";

@Global()
@Module({
  providers: [
    JwtAuthGuard,
    OptionalJwtAuthGuard,
    RolesGuard,
    SessionService,
    AuthTokensService,
    AccountThrottleTracker,
    DatabaseThrottlerStorage,
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
  exports: [
    JwtAuthGuard,
    OptionalJwtAuthGuard,
    RolesGuard,
    SessionService,
    AuthTokensService,
    AccountThrottleTracker,
    DatabaseThrottlerStorage,
  ],
})
export class CommonModule {}
