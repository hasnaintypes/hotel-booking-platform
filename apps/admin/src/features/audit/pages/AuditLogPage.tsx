import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { AuditLogEntry } from "@hotel-booking/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  LoadMore,
  LoadingState,
} from "@hotel-booking/ui";
import { apiErrorMessage } from "@hotel-booking/api-client";
import { adminKeys } from "@/shared/lib/query-keys";
import { flattenPages, nextCursorPageParam } from "@/shared/lib/infinite-pages";
import { fetchAuditLog } from "../api";

type Filters = {
  action: string;
  entityType: string;
  entityId: string;
  actorUserId: string;
  from: string;
  to: string;
};

const EMPTY_FILTERS: Filters = {
  action: "",
  entityType: "",
  entityId: "",
  actorUserId: "",
  from: "",
  to: "",
};

const formatDateTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
};

const summary = (value: Record<string, unknown> | null) => {
  if (!value) return "—";
  const entries = Object.entries(value).filter(
    ([, entry]) => entry !== null && entry !== undefined && typeof entry !== "object",
  );
  return entries.length > 0
    ? entries.map(([key, entry]) => `${key}: ${String(entry)}`).join(" · ")
    : "—";
};

const toQueryFilters = (draft: Filters) => {
  const iso = (value: string) => {
    if (!value) return undefined;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toISOString();
  };

  return {
    ...(draft.action.trim() ? { action: draft.action.trim() } : {}),
    ...(draft.entityType.trim() ? { entityType: draft.entityType.trim() } : {}),
    ...(draft.entityId.trim() ? { entityId: draft.entityId.trim() } : {}),
    ...(draft.actorUserId.trim() ? { actorUserId: draft.actorUserId.trim() } : {}),
    ...(iso(draft.from) ? { from: iso(draft.from) } : {}),
    ...(iso(draft.to) ? { to: iso(draft.to) } : {}),
  };
};

const AuditRow = ({ entry }: { entry: AuditLogEntry }) => (
  <li className="rounded-xl border border-slate-200 bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{entry.action}</Badge>
        <span className="text-sm font-medium text-slate-800">
          {entry.entityType}
          {entry.entityId ? ` · ${entry.entityId}` : ""}
        </span>
      </div>
      <span className="text-xs text-slate-500">{formatDateTime(entry.createdAt)}</span>
    </div>

    <p className="mt-1 text-xs text-slate-500">
      Actor {entry.actorUserId ?? "system"}
      {entry.actorRole ? ` (${entry.actorRole})` : ""}
      {entry.ip ? ` · ${entry.ip}` : ""}
      {entry.requestId ? ` · request ${entry.requestId}` : ""}
    </p>

    {entry.reason && <p className="mt-1 text-sm text-slate-700">{entry.reason}</p>}

    <p className="mt-1 text-xs text-slate-600">
      <span className="font-medium">Before</span> {summary(entry.before)}
      <span className="ml-3 font-medium">After</span> {summary(entry.after)}
    </p>
  </li>
);

const AuditLogPage = () => {
  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);

  const filters = toQueryFilters(applied);
  const auditQuery = useInfiniteQuery({
    queryKey: adminKeys.auditLogList(filters),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchAuditLog({ ...filters, cursor: pageParam }),
    getNextPageParam: nextCursorPageParam,
  });
  const entries = flattenPages(auditQuery.data);

  const update = (key: keyof Filters, value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-medium text-gray-700 md:text-2xl">Audit log</h1>
        <p className="text-sm text-gray-500">
          Append-only record of money, account and admin actions. Every row shows who acted and what
          changed; rows cannot be edited or deleted.
        </p>
      </div>

      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied(draft);
        }}
      >
        <label className="text-sm text-gray-700">
          Action
          <input
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={draft.action}
            onChange={(event) => update("action", event.target.value)}
            placeholder="booking.status_changed"
          />
        </label>
        <label className="text-sm text-gray-700">
          Entity type
          <input
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={draft.entityType}
            onChange={(event) => update("entityType", event.target.value)}
            placeholder="booking"
          />
        </label>
        <label className="text-sm text-gray-700">
          Entity id
          <input
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={draft.entityId}
            onChange={(event) => update("entityId", event.target.value)}
            placeholder="uuid or job id"
          />
        </label>
        <label className="text-sm text-gray-700">
          Actor id
          <input
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={draft.actorUserId}
            onChange={(event) => update("actorUserId", event.target.value)}
            placeholder="user uuid"
          />
        </label>
        <label className="text-sm text-gray-700">
          From
          <input
            type="datetime-local"
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={draft.from}
            onChange={(event) => update("from", event.target.value)}
          />
        </label>
        <label className="text-sm text-gray-700">
          To
          <input
            type="datetime-local"
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={draft.to}
            onChange={(event) => update("to", event.target.value)}
          />
        </label>
        <Button type="submit" size="sm">
          Apply filters
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setDraft(EMPTY_FILTERS);
            setApplied(EMPTY_FILTERS);
          }}
        >
          Clear
        </Button>
      </form>

      <Card>
        <CardHeader>
          <CardTitle>Entries</CardTitle>
        </CardHeader>
        <CardContent>
          {auditQuery.isLoading ? (
            <LoadingState compact message="Loading audit rows…" />
          ) : auditQuery.isError ? (
            <ErrorState
              message={apiErrorMessage(auditQuery.error, "Could not load the audit log.")}
              onRetry={() => void auditQuery.refetch()}
            />
          ) : entries.length === 0 ? (
            <EmptyState
              title="No matching audit rows"
              description="No audit rows match these filters."
            />
          ) : (
            <ul className="space-y-3">
              {entries.map((entry) => (
                <AuditRow key={entry.id} entry={entry} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <LoadMore
        hasMore={auditQuery.hasNextPage}
        isFetching={auditQuery.isFetchingNextPage}
        onClick={() => void auditQuery.fetchNextPage()}
      />
    </div>
  );
};

export default AuditLogPage;
