import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module";
import { AuthService } from "./auth.service";
import { GoogleOAuthService } from "./google-oauth.service";
import { LoginAttemptTracker } from "./login-attempts";

@Module({
  imports: [NotificationsModule],
  providers: [AuthService, GoogleOAuthService, LoginAttemptTracker],
  exports: [AuthService, GoogleOAuthService],
})
export class AuthModule {}
