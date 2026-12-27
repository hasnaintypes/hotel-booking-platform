import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiErrorMessage } from "@hotel-booking/api-client";
import type { Supplier } from "@hotel-booking/contracts";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@hotel-booking/ui";
import { toast } from "sonner";
import { invalidateAdminSuppliers } from "@/shared/lib/query-invalidation";
import { createSupplier } from "../api";

type CreateSupplierFormProps = {
  onCreated: (supplier: Supplier) => void;
  onCancel: () => void;
};

const CreateSupplierForm = ({ onCreated, onCancel }: CreateSupplierFormProps) => {
  const queryClient = useQueryClient();
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [adapterKind, setAdapterKind] = useState("");
  const [enabled, setEnabled] = useState(false);

  const mutation = useMutation({
    mutationFn: () =>
      createSupplier({
        key: key.trim(),
        name: name.trim(),
        adapterKind: adapterKind.trim(),
        enabled,
      }),
    onSuccess: async (created) => {
      await invalidateAdminSuppliers(queryClient);
      toast.success("Supplier created");
      setKey("");
      setName("");
      setAdapterKind("");
      setEnabled(false);
      onCreated(created);
    },
    onError: (error) => {
      toast.error("Could not create supplier", {
        description: apiErrorMessage(error, "The supplier could not be created"),
      });
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mutation.isPending) return;
    mutation.mutate();
  };

  const valid = key.trim().length > 0 && name.trim().length > 0 && adapterKind.trim().length > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>New supplier</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
          <label className="text-sm font-medium text-slate-700" htmlFor="supplier-create-key">
            Supplier key
            <input
              id="supplier-create-key"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              placeholder="acme"
              autoComplete="off"
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="supplier-create-name">
            Display name
            <input
              id="supplier-create-name"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Acme Travel"
              autoComplete="off"
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="supplier-create-kind">
            Adapter kind
            <input
              id="supplier-create-kind"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={adapterKind}
              onChange={(event) => setAdapterKind(event.target.value)}
              placeholder="acme"
              autoComplete="off"
            />
          </label>
          <label className="flex items-end gap-2 pb-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            Enable immediately
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" size="sm" disabled={!valid || mutation.isPending}>
              {mutation.isPending ? "Creating…" : "Create supplier"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={mutation.isPending}
              onClick={onCancel}
            >
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
};

export default CreateSupplierForm;
