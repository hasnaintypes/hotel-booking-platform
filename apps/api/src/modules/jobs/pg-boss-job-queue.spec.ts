import { JOB_TOPIC_VALUES } from "@hotel-booking/contracts";
import { describe, expect, it, vi } from "vitest";
import { runWithRequestContext } from "../../common/logging/request-context";
import type { OutboxRepository } from "../../database/repositories/outbox.repository";
import type { JobQueueExecutor } from "../../domain/jobs/job-queue";
import { JOB_NAMES } from "./job-names";
import { PgBossJobQueue } from "./pg-boss-job-queue";
import type { JobQueueSettings } from "./job-queue.settings";

const settings: JobQueueSettings = {
  databaseUrl: "postgres://unused",
  schema: "pgboss",
  workerEnabled: false,
  outboxPollIntervalMs: 100,
  outboxBatchSize: 25,
  outboxMaxAttempts: 3,
  outboxRetryDelayMs: 100,
  outboxRetryDelayMaxMs: 500,
  outboxLockTimeoutMs: 5_000,
  retryLimit: 1,
  retryDelaySeconds: 0,
  retryDelayMaxSeconds: 1,
  expireInSeconds: 60,
  deleteAfterSeconds: 3_600,
  localConcurrency: 1,
  pollingIntervalSeconds: 1,
  deadLetterSuffix: ".dead-letter",
  shutdownTimeoutMs: 10_000,
};

const executor = {} as JobQueueExecutor;

const outboxStub = () => {
  const enqueue = vi.fn(async () => ({ id: "outbox-event" }));
  return { enqueue, outbox: { enqueue } as unknown as OutboxRepository };
};

describe("PgBossJobQueue payload validation", () => {
  it("keeps JOB_NAMES aligned with the contract topics", () => {
    expect([...Object.values(JOB_NAMES)].sort()).toEqual([...JOB_TOPIC_VALUES].sort());
  });

  it("validates a known topic before writing the outbox row", async () => {
    const { enqueue, outbox } = outboxStub();
    const queue = new PgBossJobQueue(settings, outbox);

    await queue.enqueueInTransaction(executor, JOB_NAMES.expirePendingBookings, {});

    expect(enqueue).toHaveBeenCalledWith(
      executor,
      expect.objectContaining({ topic: JOB_NAMES.expirePendingBookings, payload: {} }),
    );
  });

  it("rejects a bad payload for a known topic before touching the outbox", async () => {
    const { enqueue, outbox } = outboxStub();
    const queue = new PgBossJobQueue(settings, outbox);

    await expect(
      queue.enqueueInTransaction(executor, JOB_NAMES.checkLedger, { unexpected: true }),
    ).rejects.toThrow(JOB_NAMES.checkLedger);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("leaves an arbitrary queue name and payload untouched", async () => {
    const { enqueue, outbox } = outboxStub();
    const queue = new PgBossJobQueue(settings, outbox);

    await queue.enqueueInTransaction(executor, "test.jobs.arbitrary", { value: 1 });

    expect(enqueue).toHaveBeenCalledWith(
      executor,
      expect.objectContaining({ topic: "test.jobs.arbitrary", payload: { value: 1 } }),
    );
  });

  it("carries the request id of the caller into the outbox payload", async () => {
    const { enqueue, outbox } = outboxStub();
    const queue = new PgBossJobQueue(settings, outbox);

    await runWithRequestContext({ requestId: "edge-req-12345678" }, () =>
      queue.enqueueInTransaction(executor, JOB_NAMES.expirePendingBookings, {}),
    );

    expect(enqueue).toHaveBeenCalledWith(
      executor,
      expect.objectContaining({
        topic: JOB_NAMES.expirePendingBookings,
        payload: { requestId: "edge-req-12345678" },
      }),
    );
  });

  it("keeps an explicitly supplied request id and never correlates an ad-hoc queue", async () => {
    const { enqueue, outbox } = outboxStub();
    const queue = new PgBossJobQueue(settings, outbox);

    await runWithRequestContext({ requestId: "edge-req-12345678" }, async () => {
      await queue.enqueueInTransaction(executor, JOB_NAMES.checkLedger, {
        requestId: "explicit-request-1",
      });
      await queue.enqueueInTransaction(executor, "test.jobs.arbitrary", { value: 1 });
    });

    expect(enqueue).toHaveBeenNthCalledWith(
      1,
      executor,
      expect.objectContaining({ payload: { requestId: "explicit-request-1" } }),
    );
    expect(enqueue).toHaveBeenNthCalledWith(
      2,
      executor,
      expect.objectContaining({ payload: { value: 1 } }),
    );
  });

  it("validates schedules when they are registered", async () => {
    const queue = new PgBossJobQueue(settings, outboxStub().outbox);

    await expect(
      queue.schedule(JOB_NAMES.cleanupPlatformTables, "* * * * *", { unexpected: true }),
    ).rejects.toThrow(JOB_NAMES.cleanupPlatformTables);
    await expect(
      queue.schedule(JOB_NAMES.cleanupPlatformTables, "* * * * *", {}),
    ).resolves.toBeUndefined();
    await expect(
      queue.schedule("test.jobs.arbitrary", "* * * * *", { value: 1 }),
    ).resolves.toBeUndefined();
  });

  it("validates a direct enqueue but leaves arbitrary queue names alone", async () => {
    const send = vi.fn(async () => "job-id");
    const queue = new PgBossJobQueue(settings, outboxStub().outbox);
    const internals = queue as unknown as {
      start: () => Promise<void>;
      boss: { createQueue: () => Promise<void>; send: typeof send };
    };
    internals.start = async () => {};
    internals.boss = { createQueue: async () => {}, send };

    await queue.enqueue(JOB_NAMES.reconcilePayments);
    expect(send).toHaveBeenCalledWith(JOB_NAMES.reconcilePayments, {}, expect.any(Object));

    await expect(queue.enqueue(JOB_NAMES.reconcilePayments, { unexpected: true })).rejects.toThrow(
      JOB_NAMES.reconcilePayments,
    );
    expect(send).toHaveBeenCalledTimes(1);

    await queue.enqueue("test.jobs.arbitrary", { value: 1 });
    expect(send).toHaveBeenLastCalledWith("test.jobs.arbitrary", { value: 1 }, expect.any(Object));
  });
});

describe("PgBossJobQueue dead-letter operations", () => {
  const job = (overrides: Record<string, unknown> = {}) => ({
    id: "job-1",
    name: "email.dead-letter",
    data: { bookingId: "booking-1" },
    retryCount: 2,
    retryLimit: 1,
    state: "created",
    createdOn: new Date("2026-05-01T10:00:00.000Z"),
    completedOn: new Date("2026-05-01T09:59:00.000Z"),
    sourceName: "email",
    sourceRetryCount: 2,
    ...overrides,
  });

  const queueWithBoss = (boss: unknown) => {
    const queue = new PgBossJobQueue(settings, outboxStub().outbox);
    const internals = queue as unknown as { start: () => Promise<void>; boss: unknown };
    internals.start = async () => {};
    internals.boss = boss;
    return queue;
  };

  it("lists only dead-letter queues with their queued counts", async () => {
    const queue = queueWithBoss({
      getQueues: async () => [
        { name: "email", queuedCount: 4 },
        { name: "email.dead-letter", queuedCount: 2 },
        { name: "reports.dead-letter", queuedCount: 0 },
      ],
    });

    await expect(queue.listDeadLetterQueues()).resolves.toEqual([
      { name: "email.dead-letter", count: 2 },
      { name: "reports.dead-letter", count: 0 },
    ]);
  });

  it("maps stored job metadata and sorts newest first", async () => {
    const queue = queueWithBoss({
      getQueues: async () => [
        { name: "email.dead-letter", queuedCount: 1 },
        { name: "reports.dead-letter", queuedCount: 1 },
      ],
      findJobs: async (name: string) =>
        name === "email.dead-letter"
          ? [job()]
          : [
              job({
                id: "job-2",
                createdOn: new Date("2026-05-02T10:00:00.000Z"),
                sourceName: "reports",
                sourceRetryCount: 3,
              }),
            ],
    });

    const jobs = await queue.listDeadLetterJobs();
    expect(jobs.map((entry) => entry.id)).toEqual(["job-2", "job-1"]);
    expect(jobs[1]).toMatchObject({
      queue: "email.dead-letter",
      sourceQueue: "email",
      retryCount: 2,
      failedAt: new Date("2026-05-01T09:59:00.000Z"),
    });
  });

  it("redrives one job to the queue it failed on", async () => {
    const redrive = vi.fn(async () => 1);
    const queue = queueWithBoss({
      findJobs: async () => [job()],
      redrive,
      createQueue: async () => {},
    });

    await expect(queue.retryDeadLetterJob("email.dead-letter", "job-1")).resolves.toBe(true);
    expect(redrive).toHaveBeenCalledWith("email.dead-letter", {
      ids: ["job-1"],
      destination: "email",
    });
  });

  it("derives the destination when the stored source queue is missing", async () => {
    const redrive = vi.fn(async () => 1);
    const queue = queueWithBoss({
      findJobs: async () => [job({ sourceName: null })],
      redrive,
      createQueue: async () => {},
    });

    await queue.retryDeadLetterJob("email.dead-letter", "job-1");
    expect(redrive).toHaveBeenCalledWith("email.dead-letter", {
      ids: ["job-1"],
      destination: "email",
    });
  });

  it("refuses queues that are not dead-letter queues and jobs that are gone", async () => {
    const queue = queueWithBoss({ findJobs: async () => [] });

    await expect(queue.retryDeadLetterJob("email", "job-1")).resolves.toBe(false);
    await expect(queue.discardDeadLetterJob("email", "job-1")).resolves.toBe(false);
    await expect(queue.retryDeadLetterJob("email.dead-letter", "job-1")).resolves.toBe(false);
    await expect(queue.discardDeadLetterJob("email.dead-letter", "job-1")).resolves.toBe(false);
  });

  it("discards a job that is still queued", async () => {
    const deleteJob = vi.fn(async () => ({}));
    const queue = queueWithBoss({
      findJobs: async () => [job()],
      deleteJob,
    });

    await expect(queue.discardDeadLetterJob("email.dead-letter", "job-1")).resolves.toBe(true);
    expect(deleteJob).toHaveBeenCalledWith("email.dead-letter", "job-1");
  });
});
