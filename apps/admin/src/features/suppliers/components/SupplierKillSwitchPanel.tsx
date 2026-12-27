import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiErrorMessage } from "@hotel-booking/api-client";
import type { Supplier } from "@hotel-booking/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ErrorState,
  LoadingState,
} from "@hotel-booking/ui";
import { toast } from "sonner";
import { adminKeys } from "@/shared/lib/query-keys";
import { invalidateAdminSuppliers } from "@/shared/lib/query-invalidation";
import {
  fetchSupplierKillSwitches,
  updateGlobalSupplierKillSwitch,
  updateSupplierKillSwitch,
} from "../api";

type SupplierKillSwitchPanelProps = {
  selectedSupplier: Supplier | null;
};

const statusClass = (engaged: boolean) =>
  engaged ? "bg-red-100 text-red-800" : "bg-green-100 text-green-800";

const SupplierKillSwitchPanel = ({ selectedSupplier }: SupplierKillSwitchPanelProps) => {
  const queryClient = useQueryClient();
  const [globalReason, setGlobalReason] = useState("");
  const [supplierReason, setSupplierReason] = useState("");

  const overviewQuery = useQuery({
    queryKey: adminKeys.supplierKillSwitches(),
    queryFn: fetchSupplierKillSwitches,
  });

  const refresh = async () => {
    await invalidateAdminSuppliers(queryClient);
  };

  const globalMutation = useMutation({
    mutationFn: (input: { engaged: boolean; reason?: string }) =>
      updateGlobalSupplierKillSwitch(input),
    onSuccess: async (_state, input) => {
      await refresh();
      setGlobalReason("");
      toast.success(input.engaged ? "Global kill switch engaged" : "Global kill switch released");
    },
    onError: (error) => {
      toast.error("Could not update the global kill switch", {
        description: apiErrorMessage(error, "The kill switch could not be updated"),
      });
    },
  });

  const supplierMutation = useMutation({
    mutationFn: (input: { supplierId: string; engaged: boolean; reason?: string }) =>
      updateSupplierKillSwitch(input.supplierId, {
        engaged: input.engaged,
        reason: input.reason,
      }),
    onSuccess: async (_state, input) => {
      await refresh();
      setSupplierReason("");
      toast.success(
        input.engaged ? "Supplier kill switch engaged" : "Supplier kill switch released",
      );
    },
    onError: (error) => {
      toast.error("Could not update the supplier kill switch", {
        description: apiErrorMessage(error, "The kill switch could not be updated"),
      });
    },
  });

  const globalState = overviewQuery.data?.global;
  const selectedEntry = overviewQuery.data?.suppliers.find(
    (entry) => entry.supplierId === selectedSupplier?.id,
  );
  const overrideEngaged = selectedEntry?.override?.engaged ?? false;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Mutation kill switches</CardTitle>
        <p className="mt-1 text-sm text-slate-500">
          Fail new supplier book and cancel calls fast during an incident. Reconciliation reads stay
          available.
        </p>
      </CardHeader>
      <CardContent>
        {overviewQuery.isLoading ? (
          <LoadingState compact message="Loading kill switches…" />
        ) : overviewQuery.isError ? (
          <ErrorState
            compact
            message={apiErrorMessage(overviewQuery.error, "Could not load kill switches.")}
            onRetry={() => void overviewQuery.refetch()}
          />
        ) : (
          <div className="space-y-5">
            <section aria-label="Global supplier kill switch" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-medium text-slate-900">Global kill switch</h3>
                  <p className="text-xs text-slate-500">
                    Blocks new supplier mutations for every supplier.
                  </p>
                </div>
                <Badge className={statusClass(globalState?.engaged ?? false)}>
                  {globalState?.engaged ? "engaged" : "released"}
                </Badge>
              </div>
              {globalState?.reason && (
                <p className="text-xs text-slate-600">Reason: {globalState.reason}</p>
              )}
              <label className="block text-sm text-gray-700" htmlFor="global-kill-switch-reason">
                Global kill switch reason
                <input
                  id="global-kill-switch-reason"
                  className="mt-1 block w-full rounded-xl border border-gray-300 bg-white p-2"
                  value={globalReason}
                  onChange={(event) => setGlobalReason(event.target.value)}
                  placeholder="Incident reference (optional)"
                />
              </label>
              <Button
                type="button"
                size="sm"
                variant={globalState?.engaged ? "outline" : "destructive"}
                disabled={globalMutation.isPending}
                onClick={() =>
                  globalMutation.mutate({
                    engaged: !(globalState?.engaged ?? false),
                    ...(globalReason.trim() ? { reason: globalReason.trim() } : {}),
                  })
                }
              >
                {globalState?.engaged ? "Release global kill switch" : "Engage global kill switch"}
              </Button>
            </section>

            {selectedSupplier ? (
              <section
                aria-label={`${selectedSupplier.name} kill switch override`}
                className="space-y-3 border-t border-slate-100 pt-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-medium text-slate-900">
                      {selectedSupplier.name} override
                    </h3>
                    <p className="text-xs text-slate-500">
                      Blocks new mutations for this supplier only.
                    </p>
                  </div>
                  <Badge className={statusClass(selectedEntry?.effectiveEngaged ?? false)}>
                    {selectedEntry?.effectiveEngaged ? "effective: engaged" : "effective: released"}
                  </Badge>
                </div>
                {selectedEntry?.override?.reason && (
                  <p className="text-xs text-slate-600">
                    Override reason: {selectedEntry.override.reason}
                  </p>
                )}
                <label
                  className="block text-sm text-gray-700"
                  htmlFor="supplier-kill-switch-reason"
                >
                  Supplier kill switch reason ({selectedSupplier.key})
                  <input
                    id="supplier-kill-switch-reason"
                    className="mt-1 block w-full rounded-xl border border-gray-300 bg-white p-2"
                    value={supplierReason}
                    onChange={(event) => setSupplierReason(event.target.value)}
                    placeholder="Incident reference (optional)"
                  />
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant={overrideEngaged ? "outline" : "destructive"}
                  disabled={supplierMutation.isPending}
                  onClick={() =>
                    supplierMutation.mutate({
                      supplierId: selectedSupplier.id,
                      engaged: !overrideEngaged,
                      ...(supplierReason.trim() ? { reason: supplierReason.trim() } : {}),
                    })
                  }
                >
                  {overrideEngaged ? "Release supplier kill switch" : "Engage supplier kill switch"}
                </Button>
              </section>
            ) : (
              <p className="border-t border-slate-100 pt-4 text-xs text-slate-500">
                Select a supplier to manage its override.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default SupplierKillSwitchPanel;
