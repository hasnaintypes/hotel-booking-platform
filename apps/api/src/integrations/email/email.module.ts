import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { EMAIL_PROVIDER, type EmailProvider } from "./email-provider";
import { ResendEmailProvider } from "./resend-email.provider";
import { SandboxEmailProvider } from "./sandbox-email.provider";
import { SmtpEmailProvider } from "./smtp-email.provider";

/** Selects the configured transport once and exposes it through the `EMAIL_PROVIDER` token. */
@Global()
@Module({
  providers: [
    {
      provide: EMAIL_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): EmailProvider => {
        const transport = config.get<string>("mail.transport");
        if (transport === "smtp") {
          return new SmtpEmailProvider({
            host: config.get<string>("mail.smtp.host"),
            port: config.get<number>("mail.smtp.port") ?? 1025,
            secure: config.get<boolean>("mail.smtp.secure") ?? false,
            user: config.get<string>("mail.smtp.user"),
            pass: config.get<string>("mail.smtp.pass"),
          });
        }
        if (transport === "resend") {
          return new ResendEmailProvider(config.get<string>("mail.resend.apiKey"));
        }
        return new SandboxEmailProvider();
      },
    },
  ],
  exports: [EMAIL_PROVIDER],
})
export class EmailModule {}
