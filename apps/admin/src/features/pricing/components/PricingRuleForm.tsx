import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiErrorMessage } from "@hotel-booking/api-client";
import type {
  CreatePricingRuleRequest,
  PricingDisplayMode,
  PricingRoundingMode,
  PricingRule,
  PricingRuleKind,
  PricingRuleScope,
  PricingRuleTier,
} from "@hotel-booking/contracts";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@hotel-booking/ui";
import { toast } from "sonner";
import { invalidateAdminPricing } from "@/shared/lib/query-invalidation";
import { createPricingRule, updatePricingRule } from "../api";

type PricingRuleFormProps = {
  rule?: PricingRule;
  onSaved: (rule: PricingRule) => void;
  onCancel: () => void;
};

const parseIsoOrNull = (value: string, label: string): string | null => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${label} must be a valid ISO date-time`);
  }
  return date.toISOString();
};

const PricingRuleForm = ({ rule, onSaved, onCancel }: PricingRuleFormProps) => {
  const queryClient = useQueryClient();
  const [name, setName] = useState(rule?.name ?? "");
  const [scope, setScope] = useState<PricingRuleScope>(rule?.scope ?? "market");
  const [scopeValue, setScopeValue] = useState(rule?.scopeValue ?? "");
  const [kind, setKind] = useState<PricingRuleKind>(rule?.kind ?? "percent");
  const [priority, setPriority] = useState(String(rule?.priority ?? 10));
  const [percentBps, setPercentBps] = useState(String(rule?.percentBps ?? 1_000));
  const [fixedMinor, setFixedMinor] = useState(String(rule?.fixedMinor ?? 0));
  const [tiers, setTiers] = useState(JSON.stringify(rule?.tiers ?? [], null, 2));
  const [roundingMode, setRoundingMode] = useState<PricingRoundingMode>(
    rule?.rounding.mode ?? "half-up",
  );
  const [roundingIncrement, setRoundingIncrement] = useState(
    String(rule?.rounding.incrementMinor ?? 1),
  );
  const [taxesDisplay, setTaxesDisplay] = useState<PricingDisplayMode>(
    rule?.displayPolicy.taxes ?? "separate",
  );
  const [feesDisplay, setFeesDisplay] = useState<PricingDisplayMode>(
    rule?.displayPolicy.fees ?? "separate",
  );
  const [allowNegativeMargin, setAllowNegativeMargin] = useState(
    rule?.allowNegativeMargin ?? false,
  );
  const [enabled, setEnabled] = useState(rule?.enabled ?? true);
  const [validFrom, setValidFrom] = useState(rule?.validFrom ?? "");
  const [validUntil, setValidUntil] = useState(rule?.validUntil ?? "");
  const [formError, setFormError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (input: CreatePricingRuleRequest) =>
      rule ? updatePricingRule(rule.id, input) : createPricingRule(input),
    onSuccess: async (saved) => {
      await invalidateAdminPricing(queryClient);
      toast.success(rule ? "Pricing rule updated" : "Pricing rule created");
      onSaved(saved);
    },
    onError: (error) => {
      toast.error("Could not save pricing rule", {
        description: apiErrorMessage(error, "The pricing rule could not be saved"),
      });
    },
  });

  const buildInput = (): CreatePricingRuleRequest => {
    const parsedPriority = Number(priority);
    const parsedIncrement = Number(roundingIncrement);
    if (!Number.isInteger(parsedPriority) || parsedPriority < 0) {
      throw new Error("Priority must be a non-negative integer");
    }
    if (!Number.isInteger(parsedIncrement) || parsedIncrement < 1) {
      throw new Error("Rounding increment must be a positive integer");
    }

    let parsedTiers: PricingRuleTier[] = [];
    if (kind === "tiered") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(tiers);
      } catch {
        throw new Error("Tiers must be valid JSON");
      }
      if (!Array.isArray(parsed)) {
        throw new Error("Tiers must be a JSON array");
      }
      parsedTiers = parsed as PricingRuleTier[];
    }

    const parsedPercent = Number(percentBps);
    const parsedFixed = Number(fixedMinor);
    if (kind === "percent" && !Number.isInteger(parsedPercent)) {
      throw new Error("Percent markup must be an integer number of basis points");
    }
    if (kind === "fixed" && !Number.isInteger(parsedFixed)) {
      throw new Error("Fixed adjustment must be an integer number of minor units");
    }

    return {
      name: name.trim(),
      scope,
      scopeValue: scopeValue.trim(),
      kind,
      priority: parsedPriority,
      currencyCode: "GBP",
      percentBps: kind === "percent" ? parsedPercent : null,
      fixedMinor: kind === "fixed" ? parsedFixed : null,
      tiers: parsedTiers,
      rounding: { mode: roundingMode, incrementMinor: parsedIncrement },
      displayPolicy: { taxes: taxesDisplay, fees: feesDisplay },
      allowNegativeMargin,
      enabled,
      validFrom: parseIsoOrNull(validFrom, "Valid from"),
      validUntil: parseIsoOrNull(validUntil, "Valid until"),
    };
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mutation.isPending) return;
    setFormError(null);
    try {
      mutation.mutate(buildInput());
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid pricing rule";
      setFormError(message);
      toast.error("Could not save pricing rule", { description: message });
    }
  };

  const valid = name.trim().length > 0 && scopeValue.trim().length > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{rule ? `Edit ${rule.name}` : "New pricing rule"}</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit} noValidate>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-rule-name">
            Rule name
            <input
              id="pricing-rule-name"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="UK market markup"
              autoComplete="off"
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-rule-scope">
            Rule scope
            <select
              id="pricing-rule-scope"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={scope}
              onChange={(event) => setScope(event.target.value as PricingRuleScope)}
            >
              <option value="market">Market</option>
              <option value="supplier">Supplier</option>
              <option value="agency">Agency</option>
              <option value="hotel">Hotel</option>
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-rule-scope-value">
            Scope value
            <input
              id="pricing-rule-scope-value"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={scopeValue}
              onChange={(event) => setScopeValue(event.target.value)}
              placeholder="UK"
              autoComplete="off"
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-rule-kind">
            Rule kind
            <select
              id="pricing-rule-kind"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={kind}
              onChange={(event) => setKind(event.target.value as PricingRuleKind)}
            >
              <option value="percent">Percent</option>
              <option value="fixed">Fixed</option>
              <option value="tiered">Tiered</option>
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-rule-priority">
            Priority
            <input
              id="pricing-rule-priority"
              type="number"
              min={0}
              max={1000}
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={priority}
              onChange={(event) => setPriority(event.target.value)}
            />
          </label>
          <div className="flex flex-col justify-end text-sm font-medium text-slate-700">
            Currency
            <span className="mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2 text-sm font-normal text-slate-600">
              GBP (single selling currency)
            </span>
          </div>

          {kind === "percent" && (
            <label className="text-sm font-medium text-slate-700" htmlFor="pricing-rule-percent">
              Percent (basis points, 1000 = 10%)
              <input
                id="pricing-rule-percent"
                type="number"
                className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
                value={percentBps}
                onChange={(event) => setPercentBps(event.target.value)}
              />
            </label>
          )}
          {kind === "fixed" && (
            <label className="text-sm font-medium text-slate-700" htmlFor="pricing-rule-fixed">
              Fixed adjustment (minor units)
              <input
                id="pricing-rule-fixed"
                type="number"
                className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
                value={fixedMinor}
                onChange={(event) => setFixedMinor(event.target.value)}
              />
            </label>
          )}
          {kind === "tiered" && (
            <label
              className="text-sm font-medium text-slate-700 sm:col-span-2"
              htmlFor="pricing-rule-tiers"
            >
              Tiers (JSON)
              <textarea
                id="pricing-rule-tiers"
                rows={4}
                className="mt-1 block w-full rounded-xl border border-slate-300 p-2 font-mono text-xs"
                value={tiers}
                onChange={(event) => setTiers(event.target.value)}
              />
            </label>
          )}

          <label
            className="text-sm font-medium text-slate-700"
            htmlFor="pricing-rule-rounding-mode"
          >
            Rounding mode
            <select
              id="pricing-rule-rounding-mode"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={roundingMode}
              onChange={(event) => setRoundingMode(event.target.value as PricingRoundingMode)}
            >
              <option value="half-up">Half up</option>
              <option value="half-even">Half even</option>
              <option value="down">Down</option>
              <option value="up">Up</option>
            </select>
          </label>
          <label
            className="text-sm font-medium text-slate-700"
            htmlFor="pricing-rule-rounding-increment"
          >
            Rounding increment (minor units)
            <input
              id="pricing-rule-rounding-increment"
              type="number"
              min={1}
              max={10000}
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={roundingIncrement}
              onChange={(event) => setRoundingIncrement(event.target.value)}
            />
          </label>
          <label
            className="text-sm font-medium text-slate-700"
            htmlFor="pricing-rule-taxes-display"
          >
            Taxes display
            <select
              id="pricing-rule-taxes-display"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={taxesDisplay}
              onChange={(event) => setTaxesDisplay(event.target.value as PricingDisplayMode)}
            >
              <option value="separate">Separate</option>
              <option value="included">Included</option>
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-rule-fees-display">
            Fees display
            <select
              id="pricing-rule-fees-display"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={feesDisplay}
              onChange={(event) => setFeesDisplay(event.target.value as PricingDisplayMode)}
            >
              <option value="separate">Separate</option>
              <option value="included">Included</option>
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-rule-valid-from">
            Valid from (ISO date-time)
            <input
              id="pricing-rule-valid-from"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={validFrom}
              onChange={(event) => setValidFrom(event.target.value)}
              placeholder="2026-01-01T00:00:00.000Z"
              autoComplete="off"
            />
          </label>
          <label className="text-sm font-medium text-slate-700" htmlFor="pricing-rule-valid-until">
            Valid until (ISO date-time)
            <input
              id="pricing-rule-valid-until"
              className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm"
              value={validUntil}
              onChange={(event) => setValidUntil(event.target.value)}
              placeholder="2027-01-01T00:00:00.000Z"
              autoComplete="off"
            />
          </label>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300"
              checked={allowNegativeMargin}
              onChange={(event) => setAllowNegativeMargin(event.target.checked)}
            />
            Allow negative margin
          </label>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            Enabled
          </label>

          {formError && (
            <p role="alert" className="text-sm text-red-700 sm:col-span-2">
              {formError}
            </p>
          )}

          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" size="sm" disabled={!valid || mutation.isPending}>
              {mutation.isPending ? "Saving…" : rule ? "Save changes" : "Create rule"}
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

export default PricingRuleForm;
