import { Module } from "@nestjs/common";
import { JobsModule } from "../jobs/jobs.module";
import { PrivacyJobRegistrar } from "./privacy-job.registrar";
import { PrivacyService } from "./privacy.service";

/**
 * Data-subject export and account deletion. JobsModule supplies the queue; the handlers register
 * themselves on module init so JobsModule never has to depend back on this module.
 */
@Module({
  imports: [JobsModule],
  providers: [PrivacyService, PrivacyJobRegistrar],
  exports: [PrivacyService],
})
export class PrivacyModule {}
