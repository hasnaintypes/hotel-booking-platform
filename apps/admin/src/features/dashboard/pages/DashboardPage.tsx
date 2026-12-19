import { useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  LoadMore,
  LoadingState,
} from "@hotel-booking/ui";
import { apiErrorMessage, getErrorStatus } from "@hotel-booking/api-client";
import { toast } from "sonner";
import { adminKeys } from "@/shared/lib/query-keys";
import { flattenPages, nextCursorPageParam } from "@/shared/lib/infinite-pages";
import { invalidateAdminInsights } from "@/shared/lib/query-invalidation";
import { createRollup, fetchInsightsDashboard, fetchRollups, suggestInsightsCopy } from "../api";

/** Rollups requested per page; "Load more" streams older captures. */
const ROLLUPS_PAGE_SIZE = 10;

const DashboardPage = () => {
  const queryClient = useQueryClient();
  const [notepad, setNotepad] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [aiDisabled, setAiDisabled] = useState(false);

  const insightsQuery = useQuery({
    queryKey: adminKeys.insights,
    queryFn: fetchInsightsDashboard,
  });

  const rollupsQuery = useInfiniteQuery({
    queryKey: adminKeys.rollups,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchRollups({ limit: ROLLUPS_PAGE_SIZE, cursor: pageParam }),
    getNextPageParam: nextCursorPageParam,
  });

  const captureMutation = useMutation({
    mutationFn: createRollup,
    onSuccess: async () => {
      await invalidateAdminInsights(queryClient);
      toast.success("Rollup saved", {
        description: "Live figures captured to business insights rollups.",
      });
    },
    onError: () => {
      toast.error("Rollup failed", {
        description: "Could not create a business insights rollup.",
      });
    },
  });

  const suggestMutation = useMutation({
    mutationFn: () => suggestInsightsCopy(JSON.stringify(insightsQuery.data?.overview || {})),
    onSuccess: (data) => {
      setDraft(data.draft);
      setProvider(data.provider);
      setAiDisabled(false);
    },
    onError: (error) => {
      if (getErrorStatus(error) === 503) {
        setAiDisabled(true);
        toast.info("AI assist unavailable", {
          description: "Enable AI_ASSIST_ENABLED on the server.",
        });
        return;
      }
      toast.error("Suggestion failed", {
        description: "Could not generate a draft. Please try again.",
      });
    },
  });

  const overview = insightsQuery.data?.overview;
  const rollups = flattenPages(rollupsQuery.data);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-medium text-slate-900 md:text-2xl">Dashboard</h1>
          <p className="text-sm text-slate-500">
            Live hotel-domain figures and business insights rollups
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!aiDisabled && (
            <Button
              type="button"
              variant="outline"
              onClick={() => suggestMutation.mutate()}
              disabled={suggestMutation.isPending || insightsQuery.isLoading}
            >
              {suggestMutation.isPending ? "Suggesting…" : "Suggest insights blurb"}
            </Button>
          )}
          <Button onClick={() => captureMutation.mutate()} disabled={captureMutation.isPending}>
            {captureMutation.isPending ? "Capturing…" : "Capture rollup"}
          </Button>
        </div>
      </div>

      {draft && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">
            Insights draft ({provider}) — apply to the notepad before editing
          </p>
          <p className="whitespace-pre-line text-sm text-slate-800">{draft}</p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setNotepad(draft);
                setDraft(null);
                toast.success("Draft applied to notepad");
              }}
            >
              Apply to notepad
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>
              Discard
            </Button>
          </div>
        </div>
      )}

      <textarea
        rows={3}
        aria-label="Insights notepad"
        value={notepad}
        onChange={(event) => setNotepad(event.target.value)}
        placeholder="Local notepad for AI insights copy (not persisted)"
        className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm"
      />

      {insightsQuery.isLoading ? (
        <LoadingState compact message="Loading dashboard figures…" />
      ) : insightsQuery.isError ? (
        <ErrorState
          message={apiErrorMessage(insightsQuery.error, "Could not load dashboard figures.")}
          onRetry={() => void insightsQuery.refetch()}
        />
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[
            ["Hotels", overview?.totalHotels],
            ["Users", overview?.totalUsers],
            ["Bookings", overview?.totalBookings],
            [
              "Revenue",
              overview?.totalRevenue != null
                ? `£${Number(overview.totalRevenue).toLocaleString()}`
                : "—",
            ],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">{label}</p>
              <p className="mt-1 text-lg font-medium text-slate-900 md:text-2xl">{value ?? "—"}</p>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 font-medium text-slate-900">Recent rollups</h2>
        {rollupsQuery.isLoading ? (
          <LoadingState compact message="Loading rollups…" />
        ) : rollupsQuery.isError ? (
          <ErrorState
            message={apiErrorMessage(rollupsQuery.error, "Failed to load rollups.")}
            onRetry={() => void rollupsQuery.refetch()}
          />
        ) : rollups.length === 0 ? (
          <EmptyState
            title="No rollups yet"
            description="Capture one to persist live business figures."
          />
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {rollups.map((rollup) => (
                <li key={rollup._id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <span className="font-medium text-slate-800">
                    {new Date(rollup.date).toLocaleString()}
                  </span>
                  <Badge variant="outline">{rollup.metrics.totalBookings} bookings</Badge>
                  <Badge variant="outline">
                    £{Number(rollup.metrics.totalRevenue).toLocaleString()}
                  </Badge>
                  <Badge variant="outline">cancel {rollup.metrics.cancellationRate}%</Badge>
                  <Badge variant="outline">rating {rollup.metrics.averageRating}</Badge>
                </li>
              ))}
            </ul>
            <LoadMore
              hasMore={Boolean(rollupsQuery.hasNextPage)}
              isFetching={rollupsQuery.isFetchingNextPage}
              onClick={() => void rollupsQuery.fetchNextPage()}
              label="Load more rollups"
            />
          </>
        )}
      </div>
    </div>
  );
};

export default DashboardPage;
