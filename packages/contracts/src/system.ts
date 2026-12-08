import { z } from "zod";
import { isoDateTimeSchema } from "./primitives";

/** `GET /health/live`; liveness never touches the database. */
export const healthStatusSchema = z.object({
  status: z.literal("ok"),
  timestamp: isoDateTimeSchema,
});

/** `GET /health/ready`; the component checks are spread flat into the body. */
export const readinessSchema = z.object({
  status: z.enum(["ready", "not_ready"]),
  timestamp: isoDateTimeSchema,
  postgres: z.enum(["connected", "disconnected"]),
  migrations: z.enum(["ready", "pending", "unknown"]),
});

/** `GET /api/v1/admin/system/health`; the same body is returned with 503 when unhealthy. */
export const systemHealthSchema = z.object({
  status: z.enum(["healthy", "unhealthy"]),
  timestamp: isoDateTimeSchema,
  performance: z.object({
    memory: z.object({
      usedMb: z.number().int(),
      totalMb: z.number().int(),
      percentage: z.number().int(),
    }),
    uptime: z.number().int(),
  }),
  checks: z.object({
    postgres: z.enum(["connected", "disconnected"]),
    migrations: z.enum(["ready", "pending", "unknown"]),
  }),
});

/** `GET /api/v1/admin/system/jobs`. */
export const jobQueueMetricsSchema = z.object({
  enabled: z.boolean(),
  queues: z.array(
    z.object({
      name: z.string(),
      queued: z.number().int(),
      active: z.number().int(),
      failed: z.number().int(),
      oldestReadySeconds: z.number().nullable(),
    }),
  ),
  totals: z.object({
    queued: z.number().int(),
    active: z.number().int(),
    failed: z.number().int(),
    oldestReadySeconds: z.number().nullable(),
  }),
  outbox: z.object({
    pending: z.number().int(),
    dispatching: z.number().int(),
    failed: z.number().int(),
    oldestPendingSeconds: z.number().nullable(),
  }),
});

export type HealthStatus = z.infer<typeof healthStatusSchema>;
export type Readiness = z.infer<typeof readinessSchema>;
export type SystemHealth = z.infer<typeof systemHealthSchema>;
export type JobQueueMetrics = z.infer<typeof jobQueueMetricsSchema>;

/**
 * One job that exhausted its retries and was parked in its queue's dead-letter queue. The payload is
 * redacted by the API before it crosses the wire: an operator can identify the job without seeing
 * tokens or provider secrets.
 */
export const deadLetterJobSchema = z.object({
  id: z.string(),
  queue: z.string(),
  sourceQueue: z.string().nullable(),
  data: z.record(z.string(), z.unknown()),
  retryCount: z.number().int(),
  createdAt: isoDateTimeSchema,
  failedAt: isoDateTimeSchema.nullable(),
});

/** `GET /api/v1/admin/system/dead-letter` — each dead-letter queue with the jobs kept in it. */
export const deadLetterListSchema = z.object({
  queues: z.array(
    z.object({
      name: z.string(),
      count: z.number().int(),
    }),
  ),
  jobs: z.array(deadLetterJobSchema),
});

/** The result of retrying or discarding one dead-letter job. */
export const deadLetterActionResultSchema = z.object({
  queue: z.string(),
  id: z.string(),
  status: z.enum(["retried", "discarded"]),
});

/** `DELETE /api/v1/admin/system/dead-letter/:queue/:id`; discarding needs a written reason. */
export const discardDeadLetterRequestSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export type DeadLetterJob = z.infer<typeof deadLetterJobSchema>;
export type DeadLetterList = z.infer<typeof deadLetterListSchema>;
export type DeadLetterActionResult = z.infer<typeof deadLetterActionResultSchema>;
export type DiscardDeadLetterRequest = z.infer<typeof discardDeadLetterRequestSchema>;
