import { Module } from "@nestjs/common";
import { JobsModule } from "../jobs/jobs.module";
import { NotificationJobRegistrar } from "./notification-job.registrar";
import { NotificationsService } from "./notifications.service";
import { VoucherService } from "./voucher/voucher.service";

/**
 * Email, consent and voucher orchestration. JobsModule supplies the queue; the handler registers
 * itself on module init so JobsModule never has to depend back on this module.
 */
@Module({
  imports: [JobsModule],
  providers: [NotificationsService, VoucherService, NotificationJobRegistrar],
  exports: [NotificationsService, VoucherService],
})
export class NotificationsModule {}
