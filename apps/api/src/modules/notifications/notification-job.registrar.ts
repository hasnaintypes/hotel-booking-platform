import { Inject, Injectable, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { parseJobPayload, type NotificationEmailJob } from "@hotel-booking/contracts";
import type { JobQueue } from "../../domain/jobs/job-queue";
import { JOB_NAMES } from "../jobs/job-names";
import { JOB_QUEUE } from "../jobs/job-queue.settings";
import { NotificationsService } from "./notifications.service";

/**
 * Registers the notification handler before the worker starts. Notification code lives in its own
 * module, so it registers from here instead of making `JobsModule` depend on it (which would be a
 * module cycle: this module imports `JobsModule` for the queue).
 *
 * Nest runs every `onModuleInit` before `onApplicationBootstrap`, and the worker only starts in the
 * latter, so the handler is always in place by the time `startWorker` registers handlers.
 */
@Injectable()
export class NotificationJobRegistrar implements OnModuleInit {
  constructor(
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.queue.handle(
      JOB_NAMES.deliverNotificationEmail,
      async (job) => {
        const payload = parseJobPayload(
          JOB_NAMES.deliverNotificationEmail,
          job.data,
        ) as unknown as NotificationEmailJob;
        await this.notifications.deliverEmail(payload, job.retryCount);
      },
      {
        retryLimit: this.config.get<number>("mail.retryLimit") ?? 5,
        retryDelay: this.config.get<number>("mail.retryDelaySeconds") ?? 30,
        retryBackoff: true,
      },
    );
  }
}
