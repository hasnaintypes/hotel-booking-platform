import { useState, type FormEvent } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiErrorMessage } from "@hotel-booking/api-client";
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
import { invalidateAdminSuppliers } from "@/shared/lib/query-invalidation";
import { flattenPages, nextCursorPageParam } from "@/shared/lib/infinite-pages";
import { fetchSupplier, fetchSuppliers, updateSupplier } from "../api";
import CreateSupplierForm from "../components/CreateSupplierForm";
import EnvironmentConfigCard from "../components/EnvironmentConfigCard";
import SupplierKillSwitchPanel from "../components/SupplierKillSwitchPanel";

type EnabledFilter = "" | "true" | "false";
type AppliedFilters = { enabled?: "true" | "false"; q?: string };

const SUPPLIERS_PAGE_SIZE = 25;

const SuppliersPage = () => {
  const queryClient = useQueryClient();
  const [enabledFilter, setEnabledFilter] = useState<EnabledFilter>("");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState<AppliedFilters>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const suppliersQuery = useInfiniteQuery({
    queryKey: adminKeys.suppliersList(applied),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fetchSuppliers({ limit: SUPPLIERS_PAGE_SIZE, ...applied, cursor: pageParam }),
    getNextPageParam: nextCursorPageParam,
  });
  const suppliers = flattenPages(suppliersQuery.data);
  const activeId = selectedId ?? suppliers[0]?.id ?? null;

  const detailQuery = useQuery({
    queryKey: adminKeys.supplierDetail(activeId ?? ""),
    queryFn: () => fetchSupplier(activeId as string),
    enabled: activeId !== null,
  });

  const listSupplier = suppliers.find((supplier) => supplier.id === activeId);
  const supplier = detailQuery.data ?? listSupplier ?? null;

  const toggleSupplier = useMutation({
    mutationFn: (input: { id: string; enabled: boolean }) =>
      updateSupplier(input.id, { enabled: input.enabled }),
    onSuccess: async (_data, input) => {
      await invalidateAdminSuppliers(queryClient);
      toast.success(input.enabled ? "Supplier enabled" : "Supplier disabled", {
        description: input.enabled
          ? undefined
          : "Its environment configurations and live mode were turned off.",
      });
    },
    onError: (error) => {
      toast.error("Could not update supplier", {
        description: apiErrorMessage(error, "The supplier could not be updated"),
      });
    },
  });

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const q = search.trim();
    setApplied({
      ...(enabledFilter ? { enabled: enabledFilter } : {}),
      ...(q ? { q } : {}),
    });
  };

  const clearFilters = () => {
    setEnabledFilter("");
    setSearch("");
    setApplied({});
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-medium text-gray-700 md:text-2xl">Suppliers</h1>
          <p className="text-sm text-gray-500">
            External supplier integrations, environment configuration and encrypted credentials.
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setShowCreate((current) => !current)}>
          {showCreate ? "Close form" : "New supplier"}
        </Button>
      </div>

      {showCreate && (
        <CreateSupplierForm
          onCancel={() => setShowCreate(false)}
          onCreated={(created) => {
            setSelectedId(created.id);
            setShowCreate(false);
          }}
        />
      )}

      <form className="flex flex-wrap items-end gap-3" onSubmit={applyFilters}>
        <label className="text-sm text-gray-700" htmlFor="supplier-search">
          Search suppliers
          <input
            id="supplier-search"
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Name or key"
          />
        </label>
        <label className="text-sm text-gray-700" htmlFor="supplier-enabled-filter">
          Status
          <select
            id="supplier-enabled-filter"
            className="mt-1 block rounded-xl border border-gray-300 bg-white p-2"
            value={enabledFilter}
            onChange={(event) => setEnabledFilter(event.target.value as EnabledFilter)}
          >
            <option value="">All suppliers</option>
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
            <CardTitle>Registry</CardTitle>
          </CardHeader>
          <CardContent>
            {suppliersQuery.isLoading ? (
              <LoadingState compact message="Loading suppliers…" />
            ) : suppliersQuery.isError ? (
              <ErrorState
                compact
                message={apiErrorMessage(suppliersQuery.error, "Could not load suppliers.")}
                onRetry={() => void suppliersQuery.refetch()}
              />
            ) : suppliers.length === 0 ? (
              <EmptyState
                title="No suppliers yet"
                description="Create a supplier to configure environments and credentials."
              />
            ) : (
              <ul className="space-y-2">
                {suppliers.map((item) => {
                  const isSelected = item.id === activeId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedId(item.id)}
                        className={`w-full rounded-xl border p-3 text-left transition-colors ${
                          isSelected
                            ? "border-primary-300 bg-primary-50"
                            : "border-slate-200 bg-white hover:bg-slate-50"
                        }`}
                      >
                        <span className="block font-medium text-slate-900">{item.name}</span>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          {item.key} · {item.adapterKind}
                        </span>
                        <span className="mt-2 flex flex-wrap gap-1">
                          <span
                            className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${
                              item.enabled
                                ? "bg-green-100 text-green-800"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {item.enabled ? "enabled" : "disabled"}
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
          {detailQuery.isLoading && !supplier ? (
            <Card>
              <CardContent className="pt-6">
                <LoadingState compact message="Loading supplier…" />
              </CardContent>
            </Card>
          ) : detailQuery.isError && !supplier ? (
            <ErrorState
              message={apiErrorMessage(detailQuery.error, "Could not load the supplier.")}
              onRetry={() => void detailQuery.refetch()}
            />
          ) : supplier ? (
            <>
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <CardTitle>{supplier.name}</CardTitle>
                      <p className="mt-1 text-xs text-slate-500">
                        Key {supplier.key} · adapter kind {supplier.adapterKind}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        className={
                          supplier.enabled
                            ? "bg-green-100 text-green-800"
                            : "bg-slate-100 text-slate-700"
                        }
                      >
                        {supplier.enabled ? "enabled" : "disabled"}
                      </Badge>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={toggleSupplier.isPending}
                        onClick={() =>
                          toggleSupplier.mutate({
                            id: supplier.id,
                            enabled: !supplier.enabled,
                          })
                        }
                      >
                        {supplier.enabled ? "Disable supplier" : "Enable supplier"}
                      </Button>
                    </div>
                  </div>
                </CardHeader>
              </Card>

              <SupplierKillSwitchPanel selectedSupplier={supplier} />

              <div className="grid gap-4 xl:grid-cols-2">
                <EnvironmentConfigCard supplier={supplier} environment="sandbox" />
                <EnvironmentConfigCard supplier={supplier} environment="production" />
              </div>
            </>
          ) : (
            <Card>
              <CardContent className="pt-6">
                <EmptyState
                  title="Select a supplier"
                  description="Choose a supplier from the registry to manage its environments."
                />
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <LoadMore
        hasMore={Boolean(suppliersQuery.hasNextPage)}
        isFetching={suppliersQuery.isFetchingNextPage}
        onClick={() => void suppliersQuery.fetchNextPage()}
      />
    </div>
  );
};

export default SuppliersPage;
