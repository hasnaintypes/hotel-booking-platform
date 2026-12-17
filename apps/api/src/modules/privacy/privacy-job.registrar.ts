import { Inject, Injectable, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { parseJobPayload, type PrivacyJobPayload } from "@hotel-booking/contracts";
import type { JobQueue } from "../../domain/jobs/job-queue";
import { JOB_NAMES } from "../jobs/job-names";
import { JOB_QUEUE } from "../jobs/job-queue.settings";
import { PrivacyService } from "./privacy.service";

/**
 * Registers the export and deletion handlers before the worker starts. Privacy code lives in its
 * own module, so it registers from here instead of making `JobsModule` depend on it.
 */
@Injectable()
export class PrivacyJobRegistrar implements OnModuleInit {
  constructor(
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly privacy: PrivacyService,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    const retryLimit = this.config.get<number>("jobs.retryLimit") ?? 5;
    const retryDelay = this.config.get<number>("jobs.retryDelaySeconds") ?? 30;
    const options = { retryLimit, retryDelay, retryBackoff: true };

    await this.queue.handle(
      JOB_NAMES.exportUserData,
      async (job) => {
        const payload = parseJobPayload(
          JOB_NAMES.exportUserData,
          job.data,
        ) as unknown as PrivacyJobPayload;
        await this.privacy.runExport(payload.privacyRequestId);
      },
      options,
    );

    await this.queue.handle(
      JOB_NAMES.deleteUserAccount,
      async (job) => {
        const payload = parseJobPayload(
          JOB_NAMES.deleteUserAccount,
          job.data,
        ) as unknown as PrivacyJobPayload;
        await this.privacy.runDeletion(payload.privacyRequestId);
      },
      options,
    );
  }
}
