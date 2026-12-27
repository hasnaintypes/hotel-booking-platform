import { useState, type FormEvent } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiErrorMessage } from "@hotel-booking/api-client";
import type { PricingRule, PricingRuleKind, PricingRuleScope } from "@hotel-booking/contracts";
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
import { toast } from "sonner";
import { adminKeys } from "@/shared/lib/query-keys";
import { invalidateAdminPricing } from "@/shared/lib/query-invalidation";
import { flattenPages, nextCursorPageParam } from "@/shared/lib/infinite-pages";
import { fetchPricingRules, updatePricingRule } from "../api";
import PricingPreviewPanel from "../components/PricingPreviewPanel";
import PricingRuleForm from "../components/PricingRuleForm";

type EnabledFilter = "" | "true" | "false";
type AppliedFilters = {
  scope?: PricingRuleScope;
  kind?: PricingRuleKind;
  enabled?: "true" | "false";
  q?: string;
};

const PRICING_PAGE_SIZE = 25;

const RULE_KIND_LABELS: Record<PricingRuleKind, string> = {
  percent: "Percent",
  fixed: "Fixed",
  tiered: "Tiered",
};

const formatDateTime = (value: string | null) => {
  if (!value) return "Always";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
};

const ruleValueSummary = (rule: PricingRule) => {
  if (rule.kind === "percent") return `${rule.percentBps ?? 0} bps`;
  if (rule.kind === "fixed") return `${rule.fixedMinor ?? 0} minor`;
  return `${rule.tiers.length} tier${rule.tiers.length === 1 ? "" : "s"}`;
};

const PricingPage = () => {
  const queryClient = useQueryClient();
  const [scopeFilter, setScopeFilter] = useState<"" | PricingRuleScope>("");
  const [kindFilter, setKindFilter] = useState<"" | PricingRuleKind>("");
  const [enabledFilter, setEnabledFilter] = useState<EnabledFilter>("");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState<AppliedFilters>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState(false);

  const rulesQuery = useInfiniteQuery({
    queryKey: adminKeys.pricingList(applied),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fetchPricingRules({ limit: PRICING_PAGE_SIZE, ...applied, cursor: pageParam }),
    getNextPageParam: nextCursorPageParam,
  });
  const rules = flattenPages(rulesQuery.data);
  const activeId = selectedId ?? rules[0]?.id ?? null;
  const selectedRule = rules.find((rule) => rule.id === activeId) ?? null;

  const toggleRule = useMutation({
    mutationFn: (input: { id: string; enabled: boolean }) =>
      updatePricingRule(input.id, { enabled: input.enabled }),
    onSuccess: async (_data, input) => {
      await invalidateAdminPricing(queryClient);
      toast.success(input.enabled ? "Pricing rule enabled" : "Pricing rule disabled");
    },
    onError: (error) => {
      toast.error("Could not update pricing rule", {
        description: apiErrorMessage(error, "The pricing rule could not be updated"),
      });
    },
  });

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const q = search.trim();
    setApplied({
      ...(scopeFilter ? { scope: scopeFilter } : {}),
      ...(kindFilter ? { kind: kindFilter } : {}),
      ...(enabledFilter ? { enabled: enabledFilter } : {}),
      ...(q ? { q } : {}),
    });
  };

  const clearFilters = () => {
    setScopeFilter("");
    setKindFilter("");
    setEnabledFilter("");
    setSearch("");
    setApplied({});
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-medium text-gray-700 md:text-2xl">Pricing rules</h1>
          <p className="text-sm text-gray-500">
            Commercial markup rules with deterministic precedence, rounding and preview.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setShowCreate((current) => !current);
            setEditing(false);
          }}
        >
          {showCreate ? "Close form" : "New rule"}
        </Button>
      </div>

      {showCreate && (
        <PricingRuleForm
          onCancel={() => setShowCreate(false)}
          onSaved={(created) => {
            setSelectedId(created.id);
            setShowCreate(false);
          }}
        />
      )}

      <form className="flex flex-wrap items-end gap-3" onSubmit={applyFilters}>
        <label className="text-sm text-gray-700" htmlFor="pricing-search">
          Search rules
          <input
            id="pricing-search"
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Name or scope value"
          />
        </label>
        <label className="text-sm text-gray-700" htmlFor="pricing-scope-filter">
          Scope
          <select
            id="pricing-scope-filter"
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={scopeFilter}
            onChange={(event) => setScopeFilter(event.target.value as "" | PricingRuleScope)}
          >
            <option value="">All scopes</option>
            <option value="market">Market</option>
            <option value="supplier">Supplier</option>
            <option value="agency">Agency</option>
            <option value="hotel">Hotel</option>
          </select>
        </label>
        <label className="text-sm text-gray-700" htmlFor="pricing-kind-filter">
          Kind
          <select
            id="pricing-kind-filter"
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={kindFilter}
            onChange={(event) => setKindFilter(event.target.value as "" | PricingRuleKind)}
          >
            <option value="">All kinds</option>
            <option value="percent">Percent</option>
            <option value="fixed">Fixed</option>
            <option value="tiered">Tiered</option>
          </select>
        </label>
        <label className="text-sm text-gray-700" htmlFor="pricing-enabled-filter">
          Status
          <select
            id="pricing-enabled-filter"
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={enabledFilter}
            onChange={(event) => setEnabledFilter(event.target.value as EnabledFilter)}
          >
            <option value="">All rules</option>
            <option value="true">Enabled</option>
            <option value="false">Disabled</option>
          </select>
        </label>
        <Button type="submit" size="sm">
          Apply filters
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={clearFilters}>
          Clear
        </Button>
      </form>

      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Rules</CardTitle>
          </CardHeader>
          <CardContent>
            {rulesQuery.isLoading ? (
              <LoadingState compact message="Loading pricing rules…" />
            ) : rulesQuery.isError ? (
              <ErrorState
                compact
                message={apiErrorMessage(rulesQuery.error, "Could not load pricing rules.")}
                onRetry={() => void rulesQuery.refetch()}
              />
            ) : rules.length === 0 ? (
              <EmptyState
                title="No pricing rules yet"
                description="Create a rule to price supplier net rates with markup."
              />
            ) : (
              <ul className="space-y-2">
                {rules.map((rule) => {
                  const isSelected = rule.id === activeId;
                  return (
                    <li key={rule.id}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelectedId(rule.id);
                          setEditing(false);
                        }}
                        className={`w-full rounded-xl border p-3 text-left transition-colors ${
                          isSelected
                            ? "border-primary-300 bg-primary-50"
                            : "border-slate-200 bg-white hover:bg-slate-50"
                        }`}
                      >
                        <span className="block font-medium text-slate-900">{rule.name}</span>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          {rule.scope} · {rule.scopeValue} · {RULE_KIND_LABELS[rule.kind]} ·{" "}
                          {ruleValueSummary(rule)}
                        </span>
                        <span className="mt-2 flex flex-wrap gap-1">
                          <span
                            className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${
                              rule.enabled
                                ? "bg-green-100 text-green-800"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {rule.enabled ? "enabled" : "disabled"}
                          </span>
                          <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                            priority {rule.priority}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          {selectedRule ? (
            <>
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <CardTitle>{selectedRule.name}</CardTitle>
                      <p className="mt-1 text-xs text-slate-500">
                        {selectedRule.scope} · {selectedRule.scopeValue} ·{" "}
                        {RULE_KIND_LABELS[selectedRule.kind]} · {ruleValueSummary(selectedRule)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        className={
                          selectedRule.enabled
                            ? "bg-green-100 text-green-800"
                            : "bg-slate-100 text-slate-700"
                        }
                      >
                        {selectedRule.enabled ? "enabled" : "disabled"}
                      </Badge>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={toggleRule.isPending}
                        onClick={() =>
                          toggleRule.mutate({
                            id: selectedRule.id,
                            enabled: !selectedRule.enabled,
                          })
                        }
                      >
                        {selectedRule.enabled ? "Disable rule" : "Enable rule"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEditing((current) => !current)}
                      >
                        {editing ? "Close editor" : "Edit rule"}
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-slate-500">Currency</p>
                    <p className="font-medium text-slate-800">{selectedRule.currencyCode}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Priority</p>
                    <p className="font-medium text-slate-800">{selectedRule.priority}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Rounding</p>
                    <p className="font-medium text-slate-800">
                      {selectedRule.rounding.mode} · increment {selectedRule.rounding.incrementMinor}{" "}
                      minor
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Display policy</p>
                    <p className="font-medium text-slate-800">
                      taxes {selectedRule.displayPolicy.taxes} · fees{" "}
                      {selectedRule.displayPolicy.fees}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Validity</p>
                    <p className="font-medium text-slate-800">
                      {formatDateTime(selectedRule.validFrom)} –{" "}
                      {formatDateTime(selectedRule.validUntil)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Negative margin</p>
                    <p className="font-medium text-slate-800">
                      {selectedRule.allowNegativeMargin ? "Allowed" : "Rejected"}
                    </p>
                  </div>
                </CardContent>
              </Card>

              {editing && (
                <PricingRuleForm
                  key={selectedRule.id}
                  rule={selectedRule}
                  onCancel={() => setEditing(false)}
                  onSaved={() => setEditing(false)}
                />
              )}
            </>
          ) : (
            <Card>
              <CardContent className="pt-6">
                <EmptyState
                  title="Select a rule"
                  description="Choose a pricing rule to inspect it or try the preview below."
                />
              </CardContent>
            </Card>
          )}

          <PricingPreviewPanel />
        </div>
      </div>

      <LoadMore
        hasMore={Boolean(rulesQuery.hasNextPage)}
        isFetching={rulesQuery.isFetchingNextPage}
        onClick={() => void rulesQuery.fetchNextPage()}
      />
    </div>
  );
};

export default PricingPage;
