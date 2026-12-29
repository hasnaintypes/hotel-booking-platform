import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { PricingPreviewResponse, PricingRule } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import PricingPage from "./PricingPage";

const pricingApi = vi.hoisted(() => ({
  fetchPricingRules: vi.fn(),
  fetchPricingRule: vi.fn(),
  createPricingRule: vi.fn(),
  updatePricingRule: vi.fn(),
  previewPricing: vi.fn(),
}));

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("../api", () => pricingApi);
vi.mock("sonner", () => ({ toast: toastMock }));

const RULE_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_RULE_ID = "22222222-2222-4222-8222-222222222222";

const rule = (overrides: Partial<PricingRule> = {}): PricingRule => ({
  id: RULE_ID,
  name: "UK market markup",
  scope: "market",
  scopeValue: "UK",
  kind: "percent",
  priority: 10,
  currencyCode: "GBP",
  percentBps: 1_000,
  fixedMinor: null,
  tiers: [],
  rounding: { mode: "half-up", incrementMinor: 1 },
  displayPolicy: { taxes: "separate", fees: "separate" },
  allowNegativeMargin: false,
  enabled: true,
  validFrom: null,
  validUntil: null,
  createdByUserId: "33333333-3333-4333-8333-333333333333",
  createdAt: "2026-12-27T00:00:00.000Z",
  updatedAt: "2026-12-27T00:00:00.000Z",
  ...overrides,
});

const previewResponse = (): PricingPreviewResponse => ({
  appliedRuleName: "UK market markup",
  snapshot: {
    version: 2,
    currency: "GBP",
    nights: 2,
    nightlyRates: [
      { date: "2026-07-01", amountMinor: 5_500 },
      { date: "2026-07-02", amountMinor: 5_500 },
    ],
    subtotalMinor: 11_000,
    taxesMinor: 0,
    feesMinor: 0,
    totalMinor: 11_000,
    computedAt: "2026-06-01T12:00:00.000Z",
    rounding: { mode: "half-up", currencyExponent: 2, incrementMinor: 1 },
    rules: {},
    pricing: {
      netAmountMinor: 10_000,
      marginMinor: 1_000,
      appliedRuleId: RULE_ID,
      ruleTrace: [
        {
          ruleId: RULE_ID,
          name: "UK market markup",
          scope: "market",
          priority: 10,
          outcome: "applied",
          reason: "applied",
        },
      ],
      display: { taxes: "separate", fees: "separate" },
      computedFrom: "supplier_net",
    },
  },
});

const renderPage = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <PricingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe("PricingPage", () => {
  beforeEach(() => {
    pricingApi.fetchPricingRules.mockReset().mockResolvedValue({
      data: [rule()],
      pageInfo: { nextCursor: null, hasMore: false },
    });
    pricingApi.fetchPricingRule.mockReset().mockResolvedValue(rule());
    pricingApi.createPricingRule.mockReset().mockResolvedValue(rule());
    pricingApi.updatePricingRule
      .mockReset()
      .mockResolvedValue(rule({ name: "UK raised markup", enabled: false }));
    pricingApi.previewPricing.mockReset().mockResolvedValue(previewResponse());
    toastMock.success.mockReset();
    toastMock.error.mockReset();
  });

  it("renders rules, selected rule details and the preview panel", async () => {
    renderPage();

    expect(await screen.findByRole("heading", { name: "Pricing rules" })).toBeInTheDocument();
    expect((await screen.findAllByText("UK market markup")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/market · UK · Percent · 1000 bps/).length).toBeGreaterThanOrEqual(
      1,
    );
    expect(screen.getByText("half-up · increment 1 minor")).toBeInTheDocument();
    expect(screen.getByText("taxes separate · fees separate")).toBeInTheDocument();
    expect(screen.getByText("Pricing preview")).toBeInTheDocument();
    expect(pricingApi.fetchPricingRules).toHaveBeenCalledWith({
      limit: 25,
      cursor: undefined,
    });
  });

  it("applies and clears scope, kind, status and search filters", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Pricing rules" });

    fireEvent.change(screen.getByLabelText("Search rules"), { target: { value: " uk " } });
    fireEvent.change(screen.getByLabelText("Scope"), { target: { value: "market" } });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "percent" } });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "true" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));

    await waitFor(() =>
      expect(pricingApi.fetchPricingRules).toHaveBeenLastCalledWith({
        limit: 25,
        scope: "market",
        kind: "percent",
        enabled: "true",
        q: "uk",
        cursor: undefined,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByLabelText("Search rules")).toHaveValue("");
    expect(screen.getByLabelText("Status")).toHaveValue("");
    await waitFor(() =>
      expect(pricingApi.fetchPricingRules).toHaveBeenLastCalledWith({
        limit: 25,
        cursor: undefined,
      }),
    );
  });

  it("creates a fixed pricing rule from the inline form", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Pricing rules" });

    fireEvent.click(screen.getByRole("button", { name: "New rule" }));
    fireEvent.change(screen.getByLabelText("Rule name"), { target: { value: " Fixed fee " } });
    fireEvent.change(screen.getByLabelText("Scope value"), { target: { value: " UK " } });
    fireEvent.change(screen.getByLabelText("Rule kind"), { target: { value: "fixed" } });
    fireEvent.change(screen.getByLabelText("Fixed adjustment (minor units)"), {
      target: { value: "250" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create rule" }));

    await waitFor(() => {
      expect(pricingApi.createPricingRule).toHaveBeenCalledWith({
        name: "Fixed fee",
        scope: "market",
        scopeValue: "UK",
        kind: "fixed",
        priority: 10,
        currencyCode: "GBP",
        percentBps: null,
        fixedMinor: 250,
        tiers: [],
        rounding: { mode: "half-up", incrementMinor: 1 },
        displayPolicy: { taxes: "separate", fees: "separate" },
        allowNegativeMargin: false,
        enabled: true,
        validFrom: null,
        validUntil: null,
      });
      expect(toastMock.success).toHaveBeenCalledWith("Pricing rule created");
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Create rule" })).not.toBeInTheDocument(),
    );
  });

  it("edits a rule and toggles its enabled state", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Pricing rules" });
    fireEvent.click(await screen.findByRole("button", { name: "Edit rule" }));
    fireEvent.change(screen.getByLabelText("Rule name"), {
      target: { value: "UK raised markup" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(pricingApi.updatePricingRule).toHaveBeenCalledWith(
        RULE_ID,
        expect.objectContaining({
          name: "UK raised markup",
          kind: "percent",
          currencyCode: "GBP",
          percentBps: 1_000,
          fixedMinor: null,
          tiers: [],
        }),
      );
      expect(toastMock.success).toHaveBeenCalledWith("Pricing rule updated");
    });

    fireEvent.click(screen.getByRole("button", { name: "Disable rule" }));
    await waitFor(() =>
      expect(pricingApi.updatePricingRule).toHaveBeenCalledWith(RULE_ID, { enabled: false }),
    );
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("Pricing rule disabled"));
  });

  it("validates form input and reports mutation failures", async () => {
    pricingApi.createPricingRule.mockReset().mockRejectedValue(new Error("Validation failed"));
    renderPage();
    await screen.findByRole("heading", { name: "Pricing rules" });

    fireEvent.click(screen.getByRole("button", { name: "New rule" }));
    fireEvent.change(screen.getByLabelText("Rule name"), { target: { value: "Broken rule" } });
    fireEvent.change(screen.getByLabelText("Scope value"), { target: { value: "UK" } });
    fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Create rule" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Priority must be a non-negative integer",
    );
    expect(pricingApi.createPricingRule).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Create rule" }));
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith(
        "Could not save pricing rule",
        expect.objectContaining({ description: expect.any(String) }),
      ),
    );
  });

  it("runs a pricing preview and shows the applied rule and trace", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Pricing rules" });

    fireEvent.click(screen.getByRole("button", { name: "Run preview" }));

    await waitFor(() =>
      expect(pricingApi.previewPricing).toHaveBeenCalledWith({
        netAmountMinor: 10_000,
        taxesMinor: 0,
        feesMinor: 0,
        checkIn: "2026-07-01",
        checkOut: "2026-07-03",
      }),
    );
    expect(await screen.findByText("Applied rule: UK market markup")).toBeInTheDocument();
    expect(screen.getByText(/applied \(applied\)/)).toBeInTheDocument();
    expect(screen.getAllByText("11000 minor").length).toBeGreaterThanOrEqual(1);
  });

  it("surfaces preview errors and allows retrying", async () => {
    pricingApi.previewPricing
      .mockReset()
      .mockRejectedValueOnce(new Error("Privilege missing"))
      .mockResolvedValueOnce(previewResponse());
    renderPage();
    await screen.findByRole("heading", { name: "Pricing rules" });

    fireEvent.click(screen.getByRole("button", { name: "Run preview" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The pricing preview could not be calculated",
    );
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith(
        "Could not preview pricing",
        expect.objectContaining({ description: expect.any(String) }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Run preview" }));
    expect(await screen.findByText("Applied rule: UK market markup")).toBeInTheDocument();
  });

  it("loads the next cursor page", async () => {
    const second = rule({
      id: SECOND_RULE_ID,
      name: "UK fixed fee",
      kind: "fixed",
      percentBps: null,
      fixedMinor: 500,
    });
    pricingApi.fetchPricingRules
      .mockReset()
      .mockResolvedValueOnce({
        data: [rule()],
        pageInfo: { nextCursor: "cursor-2", hasMore: true },
      })
      .mockResolvedValueOnce({
        data: [second],
        pageInfo: { nextCursor: null, hasMore: false },
      });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await waitFor(() =>
      expect(pricingApi.fetchPricingRules).toHaveBeenLastCalledWith({
        limit: 25,
        cursor: "cursor-2",
      }),
    );
    expect(await screen.findByText("UK fixed fee")).toBeInTheDocument();
  });

  it("shows an empty state when there are no rules", async () => {
    pricingApi.fetchPricingRules.mockReset().mockResolvedValue({
      data: [],
      pageInfo: { nextCursor: null, hasMore: false },
    });
    renderPage();

    expect(await screen.findByText("No pricing rules yet")).toBeInTheDocument();
    expect(screen.getByText("Select a rule")).toBeInTheDocument();
  });

  it("shows an error state when rules fail to load", async () => {
    pricingApi.fetchPricingRules.mockReset().mockRejectedValue(new Error("database unavailable"));
    renderPage();

    expect(await screen.findByText("Could not load pricing rules.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderPage();
    await screen.findByRole("heading", { name: "Pricing rules" });

    await expectNoSeriousViolations(container);
  });
});
