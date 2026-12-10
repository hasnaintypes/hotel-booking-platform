import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type {
  DeadLetterJob,
  DeadLetterList,
  DeadLetterActionResult,
} from "@hotel-booking/contracts";
import type { JobQueue } from "../../domain/jobs/job-queue";
import { AuditRepository, type AuditExecutor } from "../../database/repositories/audit.repository";
import { DATABASE } from "../../database/postgres.database";
import { JOB_QUEUE } from "../jobs/job-queue.settings";

const SENSITIVE_KEY = /token|secret|password|authorization|api[-_]?key|credential|cookie/i;
const MAX_DEPTH = 6;

/**
 * Redacts credential-like fields before a job payload crosses the wire. Operators need enough to
 * identify the job (ids, topic, booking reference), never a provider key or a webhook signature.
 */
export function redactJobPayload(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) return value.map((item) => redactJobPayload(item, depth + 1));
  if (!value || typeof value !== "object") return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      key,
      SENSITIVE_KEY.test(key) ? "[redacted]" : redactJobPayload(entry, depth + 1),
    ]),
  );
}

const redactedRecord = (value: Record<string, unknown>): Record<string, unknown> =>
  redactJobPayload(value) as Record<string, unknown>;

/**
 * Queue health plus the operator actions around dead-letter jobs. Retrying and discarding are
 * audited like any other admin action; the payload shown to the operator is redacted first.
 */
@Injectable()
export class AdminSystemService {
  constructor(
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    @Inject(DATABASE) private readonly db: AuditExecutor,
    private readonly audit: AuditRepository,
  ) {}

  async deadLetters(): Promise<DeadLetterList> {
    const [queues, jobs] = await Promise.all([
      this.jobs.listDeadLetterQueues(),
      this.jobs.listDeadLetterJobs(),
    ]);

    return {
      queues,
      jobs: jobs.map((job): DeadLetterJob => ({
        id: job.id,
        queue: job.queue,
        sourceQueue: job.sourceQueue,
        data: redactedRecord(job.data),
        retryCount: job.retryCount,
        createdAt: job.createdAt.toISOString(),
        failedAt: job.failedAt ? job.failedAt.toISOString() : null,
      })),
    };
  }

  async retryDeadLetter(
    queue: string,
    id: string,
    actorUserId: string,
  ): Promise<DeadLetterActionResult> {
    const retried = await this.jobs.retryDeadLetterJob(queue, id);
    if (!retried) {
      throw new NotFoundException("Dead-letter job not found or no longer queued");
    }

    await this.audit.record(this.db, {
      actor: { userId: actorUserId },
      action: "job.dead_letter_retried",
      entityType: "job",
      entityId: `${queue}/${id}`,
      after: { queue, jobId: id },
    });

    return { queue, id, status: "retried" };
  }

  async discardDeadLetter(
    queue: string,
    id: string,
    reason: string,
    actorUserId: string,
  ): Promise<DeadLetterActionResult> {
    const discarded = await this.jobs.discardDeadLetterJob(queue, id);
    if (!discarded) {
      throw new NotFoundException("Dead-letter job not found or no longer queued");
    }

    await this.audit.record(this.db, {
      actor: { userId: actorUserId },
      action: "job.dead_letter_discarded",
      entityType: "job",
      entityId: `${queue}/${id}`,
      after: { queue, jobId: id },
      reason,
    });

    return { queue, id, status: "discarded" };
  }
}
