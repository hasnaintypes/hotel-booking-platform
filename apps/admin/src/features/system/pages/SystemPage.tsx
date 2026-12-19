import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiErrorMessage } from "@hotel-booking/api-client";
import type { DeadLetterJob } from "@hotel-booking/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  LoadingState,
} from "@hotel-booking/ui";
import { toast } from "sonner";
import { adminKeys } from "@/shared/lib/query-keys";
import { invalidateAdminSystem } from "@/shared/lib/query-invalidation";
import {
  discardDeadLetter,
  fetchDeadLetters,
  fetchJobMetrics,
  fetchSystemHealth,
  retryDeadLetter,
} from "../api";

const formatDateTime = (value: string | null) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
};

const DeadLetterRow = ({ job }: { job: DeadLetterJob }) => {
  const queryClient = useQueryClient();
  const [discarding, setDiscarding] = useState(false);
  const [reason, setReason] = useState("");

  const retry = useMutation({
    mutationFn: () => retryDeadLetter(job.queue, job.id),
    onSuccess: async () => {
      await invalidateAdminSystem(queryClient);
      toast.success("Job moved back to its queue");
    },
    onError: (error) =>
      toast.error("Could not retry job", {
        description: apiErrorMessage(error, "The job may already have been drained"),
      }),
  });

  const discard = useMutation({
    mutationFn: () => discardDeadLetter(job.queue, job.id, reason.trim()),
    onSuccess: async () => {
      await invalidateAdminSystem(queryClient);
      toast.success("Job discarded");
      setDiscarding(false);
      setReason("");
    },
    onError: (error) =>
      toast.error("Could not discard job", {
        description: apiErrorMessage(error, "The job may already have been drained"),
      }),
  });

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{job.queue}</Badge>
          <span className="text-xs text-slate-500">from {job.sourceQueue ?? "unknown queue"}</span>
        </div>
        <span className="text-xs text-slate-500">failed {formatDateTime(job.failedAt)}</span>
      </div>

      <p className="mt-1 text-xs text-slate-500">
        Job {job.id} · retried {job.retryCount} time{job.retryCount === 1 ? "" : "s"} · created{" "}
        {formatDateTime(job.createdAt)}
      </p>
      <pre className="mt-2 max-h-40 overflow-auto rounded-xl bg-slate-50 p-2 text-xs text-slate-700">
        {JSON.stringify(job.data, null, 2)}
      </pre>

      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={retry.isPending || discard.isPending}
          onClick={() => retry.mutate()}
        >
          {retry.isPending ? "Retrying…" : "Retry"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={retry.isPending || discard.isPending}
          onClick={() => setDiscarding((current) => !current)}
        >
          Discard
        </Button>
      </div>

      {discarding && (
        <div className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <label className="block text-sm font-medium text-gray-700">
            Why is this job safe to discard? (required)
            <textarea
              className="mt-1 block w-full rounded-xl border border-gray-300 p-2"
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={reason.trim().length < 3 || discard.isPending}
              onClick={() => discard.mutate()}
            >
              {discard.isPending ? "Discarding…" : "Discard job"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDiscarding(false);
                setReason("");
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </li>
  );
};

const SystemPage = () => {
  const healthQuery = useQuery({
    queryKey: adminKeys.systemHealth(),
    queryFn: fetchSystemHealth,
  });
  const jobsQuery = useQuery({ queryKey: adminKeys.systemJobs(), queryFn: fetchJobMetrics });
  const deadLettersQuery = useQuery({
    queryKey: adminKeys.systemDeadLetters(),
    queryFn: fetchDeadLetters,
  });

  const health = healthQuery.data;
  const metrics = jobsQuery.data;
  const deadLetters = deadLettersQuery.data;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-medium text-gray-700 md:text-2xl">Operations</h1>
        <p className="text-sm text-gray-500">
          Live queue health, background worker status and dead-letter triage.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>System health</CardTitle>
        </CardHeader>
        <CardContent>
          {healthQuery.isLoading ? (
            <LoadingState compact message="Loading system health…" />
          ) : healthQuery.isError || !health ? (
            <ErrorState
              message={apiErrorMessage(healthQuery.error, "Could not load system health.")}
              onRetry={() => void healthQuery.refetch()}
            />
          ) : (
            <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-500">Status</p>
                <Badge
                  className={
                    health.status === "healthy"
                      ? "bg-green-100 text-green-800"
                      : "bg-red-100 text-red-800"
                  }
                >
                  {health.status}
                </Badge>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-500">PostgreSQL</p>
                <p className="font-medium text-slate-800">{health.checks.postgres}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-500">Migrations</p>
                <p className="font-medium text-slate-800">{health.checks.migrations}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-500">Memory</p>
                <p className="font-medium text-slate-800">
                  {health.performance.memory.usedMb} / {health.performance.memory.totalMb} MB
                </p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Job queues</CardTitle>
        </CardHeader>
        <CardContent>
          {jobsQuery.isLoading ? (
            <LoadingState compact message="Loading queue metrics…" />
          ) : jobsQuery.isError || !metrics ? (
            <ErrorState
              message={apiErrorMessage(jobsQuery.error, "Could not load queue metrics.")}
              onRetry={() => void jobsQuery.refetch()}
            />
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-slate-600">
                Worker {metrics.enabled ? "enabled" : "disabled"} · {metrics.totals.queued} queued ·{" "}
                {metrics.totals.active} active · {metrics.totals.failed} failed · outbox{" "}
                {metrics.outbox.pending} pending, {metrics.outbox.failed} failed
              </p>
              {metrics.queues.length === 0 ? (
                <p className="text-sm text-slate-500">No queues have been created yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="py-2">Queue</th>
                        <th className="py-2">Queued</th>
                        <th className="py-2">Active</th>
                        <th className="py-2">Failed</th>
                        <th className="py-2">Oldest ready</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {metrics.queues.map((queue) => (
                        <tr key={queue.name}>
                          <td className="py-2 font-medium text-slate-800">{queue.name}</td>
                          <td className="py-2">{queue.queued}</td>
                          <td className="py-2">{queue.active}</td>
                          <td className="py-2">{queue.failed}</td>
                          <td className="py-2">
                            {queue.oldestReadySeconds === null
                              ? "—"
                              : `${queue.oldestReadySeconds}s`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Dead-letter jobs</CardTitle>
        </CardHeader>
        <CardContent>
          {deadLettersQuery.isLoading ? (
            <LoadingState compact message="Loading dead-letter jobs…" />
          ) : deadLettersQuery.isError || !deadLetters ? (
            <ErrorState
              message={apiErrorMessage(deadLettersQuery.error, "Could not load dead-letter jobs.")}
              onRetry={() => void deadLettersQuery.refetch()}
            />
          ) : deadLetters.jobs.length === 0 ? (
            <EmptyState
              title="No dead-letter jobs"
              description="No jobs have exhausted their retries."
            />
          ) : (
            <ul className="space-y-3">
              {deadLetters.jobs.map((job) => (
                <DeadLetterRow key={`${job.queue}/${job.id}`} job={job} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default SystemPage;
