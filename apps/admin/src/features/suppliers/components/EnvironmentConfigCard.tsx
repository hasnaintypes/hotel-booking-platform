import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiErrorMessage } from "@hotel-booking/api-client";
import type {
  Supplier,
  SupplierCredential,
  SupplierEnvironment,
  UpdateSupplierConfigRequest,
} from "@hotel-booking/contracts";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@hotel-booking/ui";
import { toast } from "sonner";
import { invalidateAdminSuppliers } from "@/shared/lib/query-invalidation";
import {
  retireSupplierCredential,
  rotateSupplierCredential,
  runSupplierHealthCheck,
  updateSupplierConfig,
} from "../api";

type EnvironmentConfigCardProps = {
  supplier: Supplier;
  environment: SupplierEnvironment;
};

const formatDateTime = (value: string | null) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
};

const statusClass = (status: string) => {
  switch (status) {
    case "ok":
      return "bg-green-100 text-green-800";
    case "degraded":
      return "bg-amber-100 text-amber-800";
    case "down":
      return "bg-red-100 text-red-800";
    default:
      return "bg-slate-100 text-slate-700";
  }
};

const CredentialRow = ({
  credential,
  supplierId,
  onRetire,
  retiring,
}: {
  credential: SupplierCredential;
  supplierId: string;
  onRetire: (credentialId: string) => void;
  retiring: boolean;
}) => {
  const [confirming, setConfirming] = useState(false);

  return (
    <li className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-slate-800">{credential.name}</span>
          <Badge className={credential.status === "active" ? "bg-green-100 text-green-800" : ""}>
            {credential.status}
          </Badge>
          <span className="text-xs text-slate-500">
            v{credential.version} · key {credential.keyId}
          </span>
        </div>
        {credential.status === "active" && !confirming && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={retiring}
            onClick={() => setConfirming(true)}
          >
            Retire {credential.name}
          </Button>
        )}
      </div>

      {credential.retiredAt && (
        <p className="mt-1 text-xs text-slate-500">
          Retired {formatDateTime(credential.retiredAt)}
        </p>
      )}

      {confirming && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-red-50 p-2">
          <p className="text-xs text-red-800">
            Retire the active <strong>{credential.name}</strong> credential for {supplierId}?
          </p>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={retiring}
            onClick={() => {
              onRetire(credential.id);
              setConfirming(false);
            }}
          >
            Confirm retire
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={retiring}
            onClick={() => setConfirming(false)}
          >
            Cancel
          </Button>
        </div>
      )}
    </li>
  );
};

/** One environment's configuration switches, live-mode blockers, health and credentials. */
const EnvironmentConfigCard = ({ supplier, environment }: EnvironmentConfigCardProps) => {
  const queryClient = useQueryClient();
  const configuration = supplier.configurations.find((item) => item.environment === environment);
  const credentials = supplier.credentials.filter((item) => item.environment === environment);
  const [credentialName, setCredentialName] = useState("");
  const [credentialValue, setCredentialValue] = useState("");

  const updateConfig = useMutation({
    mutationFn: (input: UpdateSupplierConfigRequest) =>
      updateSupplierConfig(supplier.id, environment, input),
    onSuccess: async () => {
      await invalidateAdminSuppliers(queryClient);
      toast.success("Configuration updated");
    },
    onError: (error) => {
      toast.error("Could not update configuration", {
        description: apiErrorMessage(error, "The configuration could not be updated"),
      });
    },
  });

  const healthCheck = useMutation({
    mutationFn: () => runSupplierHealthCheck(supplier.id, environment),
    onSuccess: async (result) => {
      await invalidateAdminSuppliers(queryClient);
      toast.success(`Health check: ${result.healthStatus}`);
    },
    onError: (error) => {
      toast.error("Could not run health check", {
        description: apiErrorMessage(error, "The health check could not be completed"),
      });
    },
  });

  const rotate = useMutation({
    mutationFn: () =>
      rotateSupplierCredential(supplier.id, {
        environment,
        name: credentialName.trim(),
        value: credentialValue,
      }),
    onSuccess: async () => {
      await invalidateAdminSuppliers(queryClient);
      toast.success("Credential rotated", {
        description: "The new version is active and the previous version is retired.",
      });
      setCredentialName("");
      setCredentialValue("");
    },
    onError: (error) => {
      toast.error("Could not rotate credential", {
        description: apiErrorMessage(error, "The credential could not be rotated"),
      });
    },
  });

  const retire = useMutation({
    mutationFn: (credentialId: string) => retireSupplierCredential(supplier.id, credentialId),
    onSuccess: async () => {
      await invalidateAdminSuppliers(queryClient);
      toast.success("Credential retired");
    },
    onError: (error) => {
      toast.error("Could not retire credential", {
        description: apiErrorMessage(error, "The credential could not be retired"),
      });
    },
  });

  const submitRotation = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (rotate.isPending || !credentialName.trim() || !credentialValue) return;
    rotate.mutate();
  };

  const title = environment === "production" ? "Production configuration" : "Sandbox configuration";

  if (!configuration) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-slate-600">Not configured for {environment}.</p>
          <Button
            type="button"
            size="sm"
            disabled={updateConfig.isPending}
            onClick={() => updateConfig.mutate({ enabled: true })}
          >
            Configure {environment}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const busy = updateConfig.isPending || healthCheck.isPending;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            className={
              configuration.enabled ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-700"
            }
          >
            {configuration.enabled ? "Configuration enabled" : "Configuration disabled"}
          </Badge>
          <Badge
            className={
              configuration.liveMode ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-700"
            }
          >
            {configuration.liveMode ? "Live mode on" : "Live mode off"}
          </Badge>
          <Badge className={statusClass(configuration.healthStatus)}>
            Health: {configuration.healthStatus}
          </Badge>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              updateConfig.mutate(
                configuration.enabled ? { enabled: false, liveMode: false } : { enabled: true },
              )
            }
          >
            {configuration.enabled
              ? `Disable ${environment} configuration`
              : `Enable ${environment} configuration`}
          </Button>
          {environment === "production" && (
            <Button
              type="button"
              size="sm"
              variant={configuration.liveMode ? "outline" : "default"}
              disabled={busy}
              onClick={() => updateConfig.mutate({ liveMode: !configuration.liveMode })}
            >
              {configuration.liveMode ? "Disable live mode" : "Enable live mode"}
            </Button>
          )}
        </div>

        {environment === "sandbox" ? (
          <p className="text-xs text-slate-500">Live mode is only available for production.</p>
        ) : configuration.liveModeReady ? (
          <p className="text-sm text-green-800">Ready for live mode.</p>
        ) : (
          <div>
            <p className="text-sm font-medium text-slate-700">Live mode blockers</p>
            <ul className="mt-1 list-inside list-disc text-xs text-slate-600">
              {configuration.liveModeBlockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          </div>
        )}

        <dl className="grid grid-cols-2 gap-1 text-xs text-slate-600">
          <dt className="font-medium">Markets</dt>
          <dd>{configuration.markets.length > 0 ? configuration.markets.join(", ") : "None"}</dd>
          <dt className="font-medium">Currencies</dt>
          <dd>
            {configuration.currencies.length > 0 ? configuration.currencies.join(", ") : "None"}
          </dd>
        </dl>

        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-slate-700">
              Last health check: {formatDateTime(configuration.lastHealthCheckAt)}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => healthCheck.mutate()}
            >
              {healthCheck.isPending ? "Checking…" : "Run health check"}
            </Button>
          </div>
          {configuration.lastHealthError && (
            <p className="text-xs text-red-700">{configuration.lastHealthError}</p>
          )}
        </div>

        <section className="space-y-2" aria-label={`${environment} credentials`}>
          <h3 className="text-sm font-medium text-slate-700">Credentials</h3>
          {credentials.length === 0 ? (
            <p className="text-xs text-slate-500">No credentials stored for this environment.</p>
          ) : (
            <ul className="space-y-2">
              {credentials.map((credential) => (
                <CredentialRow
                  key={credential.id}
                  credential={credential}
                  supplierId={supplier.id}
                  retiring={retire.isPending}
                  onRetire={(credentialId) => retire.mutate(credentialId)}
                />
              ))}
            </ul>
          )}

          <form className="grid gap-2 sm:grid-cols-2" onSubmit={submitRotation}>
            <label
              className="text-xs font-medium text-slate-700"
              htmlFor={`rotate-credential-name-${environment}`}
            >
              Credential name ({environment})
              <input
                id={`rotate-credential-name-${environment}`}
                className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2 text-sm"
                value={credentialName}
                onChange={(event) => setCredentialName(event.target.value)}
                placeholder="apiSecret"
                autoComplete="off"
              />
            </label>
            <label
              className="text-xs font-medium text-slate-700"
              htmlFor={`rotate-credential-value-${environment}`}
            >
              New credential value ({environment})
              <input
                id={`rotate-credential-value-${environment}`}
                type="password"
                className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2 text-sm"
                value={credentialValue}
                onChange={(event) => setCredentialValue(event.target.value)}
                autoComplete="new-password"
              />
            </label>
            <div className="sm:col-span-2">
              <Button
                type="submit"
                size="sm"
                disabled={
                  rotate.isPending || credentialName.trim().length === 0 || credentialValue === ""
                }
              >
                {rotate.isPending ? "Rotating…" : "Rotate credential"}
              </Button>
            </div>
          </form>
        </section>
      </CardContent>
    </Card>
  );
};

export default EnvironmentConfigCard;
