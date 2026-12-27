import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiErrorMessage } from "@hotel-booking/api-client";
import type { PricingPreviewRequest, PricingPreviewResponse } from "@hotel-booking/contracts";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@hotel-booking/ui";
import { toast } from "sonner";
import { previewPricing } from "../api";

const PricingPreviewPanel = () => {
  const [netAmount, setNetAmount] = useState("10000");
  const [taxes, setTaxes] = useState("0");
  const [fees, setFees] = useState("0");
  const [checkIn, setCheckIn] = useState("2026-07-01");
  const [checkOut, setCheckOut] = useState("2026-07-03");
  const [market, setMarket] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [agencyId, setAgencyId] = useState("");
  const [hotelId, setHotelId] = useState("");
  const [result, setResult] = useState<PricingPreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const previewMutation = useMutation({
    mutationFn: (input: PricingPreviewRequest) => previewPricing(input),
    onSuccess: (response) => {
      setResult(response);
      setPreviewError(null);
    },
    onError: (error) => {
      setResult(null);
      const message = apiErrorMessage(error, "The pricing preview could not be calculated");
      setPreviewError(message);
      toast.error("Could not preview pricing", { description: message });
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (previewMutation.isPending) return;
    const context = {
      ...(market.trim() ? { market: market.trim() } : {}),
      ...(supplierId.trim() ? { supplierId: supplierId.trim() } : {}),
      ...(agencyId.trim() ? { agencyId: agencyId.trim() } : {}),
      ...(hotelId.trim() ? { hotelId: hotelId.trim() } : {}),
    };
    previewMutation.mutate({
      netAmountMinor: Number(netAmount),
      ...(taxes.trim() ? { taxesMinor: Number(taxes) } : {}),
      ...(fees.trim() ? { feesMinor: Number(fees) } : {}),
      checkIn: checkIn.trim(),
      checkOut: checkOut.trim(),
      ...(Object.keys(context).length > 0 ? { context } : {}),
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pricing preview</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={submit}>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-preview-net">
            Net amount (minor)
            <input
              id="pricing-preview-net"
              type="number"
              min={0}
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={netAmount}
              onChange={(event) => setNetAmount(event.target.value)}
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-preview-taxes">
            Taxes (minor)
            <input
              id="pricing-preview-taxes"
              type="number"
              min={0}
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={taxes}
              onChange={(event) => setTaxes(event.target.value)}
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-preview-fees">
            Fees (minor)
            <input
              id="pricing-preview-fees"
              type="number"
              min={0}
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={fees}
              onChange={(event) => setFees(event.target.value)}
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-preview-check-in">
            Check-in
            <input
              id="pricing-preview-check-in"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={checkIn}
              onChange={(event) => setCheckIn(event.target.value)}
              placeholder="2026-07-01"
              autoComplete="off"
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-preview-check-out">
            Check-out
            <input
              id="pricing-preview-check-out"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={checkOut}
              onChange={(event) => setCheckOut(event.target.value)}
              placeholder="2026-07-03"
              autoComplete="off"
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-preview-market">
            Market
            <input
              id="pricing-preview-market"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={market}
              onChange={(event) => setMarket(event.target.value)}
              placeholder="UK"
              autoComplete="off"
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-preview-supplier">
            Supplier ID
            <input
              id="pricing-preview-supplier"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={supplierId}
              onChange={(event) => setSupplierId(event.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-preview-agency">
            Agency ID
            <input
              id="pricing-preview-agency"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={agencyId}
              onChange={(event) => setAgencyId(event.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-preview-hotel">
            Hotel ID
            <input
              id="pricing-preview-hotel"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={hotelId}
              onChange={(event) => setHotelId(event.target.value)}
              autoComplete="off"
            />
          </label>
          <div className="sm:col-span-2 lg:col-span-3">
            <Button type="submit" size="sm" disabled={previewMutation.isPending}>
              {previewMutation.isPending ? "Calculating…" : "Run preview"}
            </Button>
          </div>
        </form>

        {previewError && (
          <p role="alert" className="text-sm text-red-700">
            {previewError}
          </p>
        )}

        {result && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">GBP</Badge>
              <span className="font-medium text-slate-900">
                Applied rule: {result.appliedRuleName ?? "No rule (net price)"}
              </span>
            </div>
            <dl className="mt-3 grid gap-2 sm:grid-cols-4">
              <div>
                <dt className="text-xs text-slate-500">Selling subtotal</dt>
                <dd className="font-medium">{result.snapshot.subtotalMinor} minor</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Margin</dt>
                <dd className="font-medium">{result.snapshot.pricing.marginMinor} minor</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Taxes</dt>
                <dd className="font-medium">
                  {result.snapshot.taxesMinor} ({result.snapshot.pricing.display.taxes})
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Total</dt>
                <dd className="font-medium">{result.snapshot.totalMinor} minor</dd>
              </div>
            </dl>
            <div className="mt-3">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Rule trace
              </p>
              <ul className="mt-1 space-y-1">
                {result.snapshot.pricing.ruleTrace.map((entry) => (
                  <li key={entry.ruleId} className="text-xs text-slate-700">
                    {entry.name} · {entry.scope} · priority {entry.priority} · {entry.outcome} (
                    {entry.reason})
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default PricingPreviewPanel;
