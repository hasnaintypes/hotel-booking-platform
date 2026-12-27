import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type {
  Supplier,
  SupplierConfig,
  SupplierCredential,
  SupplierKillSwitchOverview,
  SupplierKillSwitchState,
} from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import SuppliersPage from "./SuppliersPage";

const supplierApi = vi.hoisted(() => ({
  fetchSuppliers: vi.fn(),
  fetchSupplier: vi.fn(),
  createSupplier: vi.fn(),
  updateSupplier: vi.fn(),
  updateSupplierConfig: vi.fn(),
  runSupplierHealthCheck: vi.fn(),
  rotateSupplierCredential: vi.fn(),
  retireSupplierCredential: vi.fn(),
  fetchSupplierKillSwitches: vi.fn(),
  updateGlobalSupplierKillSwitch: vi.fn(),
  updateSupplierKillSwitch: vi.fn(),
}));

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("../api", () => supplierApi);
vi.mock("sonner", () => ({ toast: toastMock }));

const SUPPLIER_ID = "11111111-1111-4111-8111-111111111111";
const CREDENTIAL_ID = "22222222-2222-4222-8222-222222222222";
const CONFIG_ID = "33333333-3333-4333-8333-333333333333";

const config = (overrides: Partial<SupplierConfig> = {}): SupplierConfig => ({
  id: CONFIG_ID,
  supplierId: SUPPLIER_ID,
  environment: "production",
  enabled: true,
  liveMode: false,
  settings: {
    reconciliationEnabled: true,
    killSwitchReady: true,
    mutationLedgerReady: true,
  },
  markets: ["UK"],
  currencies: ["GBP"],
  healthStatus: "unknown",
  lastHealthCheckAt: null,
  lastHealthError: null,
  liveModeReady: false,
  liveModeBlockers: ["no_active_credentials", "credential_decryption_failed"],
  createdAt: "2026-12-27T00:00:00.000Z",
  updatedAt: "2026-12-27T00:00:00.000Z",
  ...overrides,
});

const credential = (overrides: Partial<SupplierCredential> = {}): SupplierCredential => ({
  id: CREDENTIAL_ID,
  supplierId: SUPPLIER_ID,
  environment: "production",
  name: "apiSecret",
  keyId: "dev-local-key",
  status: "active",
  version: 2,
  retiredAt: null,
  createdAt: "2026-12-27T00:00:00.000Z",
  updatedAt: "2026-12-27T00:00:00.000Z",
  ...overrides,
});

const supplier = (overrides: Partial<Supplier> = {}): Supplier => ({
  id: SUPPLIER_ID,
  key: "acme",
  name: "Acme Travel",
  adapterKind: "acme",
  enabled: true,
  configurations: [config()],
  credentials: [credential()],
  createdAt: "2026-12-27T00:00:00.000Z",
  updatedAt: "2026-12-27T00:00:00.000Z",
  ...overrides,
});

const killSwitchState = (
  overrides: Partial<SupplierKillSwitchState> = {},
): SupplierKillSwitchState => ({
  key: "supplier.mutation_kill_switch",
  supplierId: null,
  engaged: false,
  reason: null,
  updatedAt: null,
  ...overrides,
});

const killSwitchOverview = (
  overrides: Partial<SupplierKillSwitchOverview> = {},
): SupplierKillSwitchOverview => ({
  global: killSwitchState(),
  suppliers: [
    {
      supplierId: SUPPLIER_ID,
      supplierKey: "acme",
      supplierName: "Acme Travel",
      supplierEnabled: true,
      override: null,
      effectiveEngaged: false,
    },
  ],
  ...overrides,
});

const renderPage = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SuppliersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe("SuppliersPage", () => {
  beforeEach(() => {
    supplierApi.fetchSuppliers.mockReset().mockResolvedValue({
      data: [supplier()],
      pageInfo: { nextCursor: null, hasMore: false },
    });
    supplierApi.fetchSupplier.mockReset().mockResolvedValue(supplier());
    supplierApi.createSupplier.mockReset().mockResolvedValue(supplier());
    supplierApi.updateSupplier.mockReset().mockResolvedValue(supplier({ enabled: false }));
    supplierApi.updateSupplierConfig.mockReset().mockResolvedValue(config());
    supplierApi.runSupplierHealthCheck
      .mockReset()
      .mockResolvedValue(config({ healthStatus: "ok" }));
    supplierApi.rotateSupplierCredential.mockReset().mockResolvedValue(credential({ version: 3 }));
    supplierApi.retireSupplierCredential
      .mockReset()
      .mockResolvedValue(credential({ status: "retired", retiredAt: "2026-12-27T01:00:00.000Z" }));
    supplierApi.fetchSupplierKillSwitches.mockReset().mockResolvedValue(killSwitchOverview());
    supplierApi.updateGlobalSupplierKillSwitch
      .mockReset()
      .mockResolvedValue(killSwitchState({ engaged: true, reason: "provider outage" }));
    supplierApi.updateSupplierKillSwitch
      .mockReset()
      .mockResolvedValue(
        killSwitchState({ supplierId: SUPPLIER_ID, engaged: true, reason: "rate limit incident" }),
      );
    toastMock.success.mockReset();
    toastMock.error.mockReset();
  });

  it("renders the registry, selected supplier, live-mode blockers and credential metadata", async () => {
    renderPage();

    expect(await screen.findByText("Live mode blockers")).toBeInTheDocument();
    expect(screen.getAllByText("Acme Travel").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Key acme · adapter kind acme/)).toBeInTheDocument();
    expect(screen.getByText("no_active_credentials")).toBeInTheDocument();
    expect(screen.getByText("credential_decryption_failed")).toBeInTheDocument();
    expect(screen.getByText("apiSecret")).toBeInTheDocument();
    expect(screen.getByText(/v2 · key dev-local-key/)).toBeInTheDocument();
    expect(screen.getByText("Health: unknown")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Configure sandbox" })).toBeInTheDocument();
    expect(supplierApi.fetchSupplier).toHaveBeenCalledWith(SUPPLIER_ID);
  });

  it("applies search and enabled filters", async () => {
    renderPage();
    await screen.findByText("Live mode blockers");

    fireEvent.change(screen.getByLabelText("Search suppliers"), {
      target: { value: " acme " },
    });
    fireEvent.change(screen.getByLabelText("Status"), {
      target: { value: "true" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));

    await waitFor(() =>
      expect(supplierApi.fetchSuppliers).toHaveBeenLastCalledWith({
        limit: 25,
        enabled: "true",
        q: "acme",
        cursor: undefined,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByLabelText("Search suppliers")).toHaveValue("");
    expect(screen.getByLabelText("Status")).toHaveValue("");
    await waitFor(() =>
      expect(supplierApi.fetchSuppliers).toHaveBeenLastCalledWith({
        limit: 25,
        cursor: undefined,
      }),
    );
  });

  it("creates a supplier from the inline form", async () => {
    renderPage();
    await screen.findByText("Live mode blockers");

    fireEvent.click(screen.getByRole("button", { name: "New supplier" }));
    fireEvent.change(screen.getByLabelText("Supplier key"), {
      target: { value: "  new-acme  " },
    });
    fireEvent.change(screen.getByLabelText("Display name"), {
      target: { value: " New Acme " },
    });
    fireEvent.change(screen.getByLabelText("Adapter kind"), {
      target: { value: " acme " },
    });
    fireEvent.click(screen.getByLabelText("Enable immediately"));
    fireEvent.click(screen.getByRole("button", { name: "Create supplier" }));

    await waitFor(() => {
      expect(supplierApi.createSupplier).toHaveBeenCalledWith({
        key: "new-acme",
        name: "New Acme",
        adapterKind: "acme",
        enabled: true,
      });
      expect(toastMock.success).toHaveBeenCalledWith("Supplier created");
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Create supplier" })).not.toBeInTheDocument(),
    );
  });

  it("disables a supplier and reports config errors, including 412 live-mode refusals", async () => {
    supplierApi.updateSupplierConfig
      .mockReset()
      .mockRejectedValue(new Error("Live mode is blocked: no_active_credentials"));
    renderPage();
    await screen.findByText("Live mode blockers");

    fireEvent.click(screen.getByRole("button", { name: "Enable live mode" }));
    await waitFor(() =>
      expect(supplierApi.updateSupplierConfig).toHaveBeenCalledWith(SUPPLIER_ID, "production", {
        liveMode: true,
      }),
    );
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith(
        "Could not update configuration",
        expect.objectContaining({ description: expect.any(String) }),
      ),
    );
    const disableConfig = screen.getByRole("button", {
      name: "Disable production configuration",
    });
    await waitFor(() => expect(disableConfig).toBeEnabled());
    fireEvent.click(disableConfig);
    await waitFor(() =>
      expect(supplierApi.updateSupplierConfig).toHaveBeenCalledWith(SUPPLIER_ID, "production", {
        enabled: false,
        liveMode: false,
      }),
    );

    const disableSupplier = screen.getByRole("button", { name: "Disable supplier" });
    fireEvent.click(disableSupplier);
    await waitFor(() =>
      expect(supplierApi.updateSupplier).toHaveBeenCalledWith(SUPPLIER_ID, {
        enabled: false,
      }),
    );
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith(
        "Supplier disabled",
        expect.objectContaining({ description: expect.any(String) }),
      ),
    );
  });

  it("runs a health check and configures missing environments", async () => {
    renderPage();
    await screen.findByText("Live mode blockers");

    fireEvent.click(screen.getByRole("button", { name: "Run health check" }));
    await waitFor(() =>
      expect(supplierApi.runSupplierHealthCheck).toHaveBeenCalledWith(SUPPLIER_ID, "production"),
    );
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("Health check: ok"));

    fireEvent.click(screen.getByRole("button", { name: "Configure sandbox" }));
    await waitFor(() =>
      expect(supplierApi.updateSupplierConfig).toHaveBeenCalledWith(SUPPLIER_ID, "sandbox", {
        enabled: true,
      }),
    );
  });

  it("rotates and retires credentials with a confirmation step", async () => {
    renderPage();
    await screen.findByText("Live mode blockers");

    const rotateButton = screen.getByRole("button", { name: "Rotate credential" });
    expect(rotateButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Credential name (production)"), {
      target: { value: " apiSecret " },
    });
    fireEvent.change(screen.getByLabelText("New credential value (production)"), {
      target: { value: "new-secret-value" },
    });
    fireEvent.click(rotateButton);

    await waitFor(() =>
      expect(supplierApi.rotateSupplierCredential).toHaveBeenCalledWith(SUPPLIER_ID, {
        environment: "production",
        name: "apiSecret",
        value: "new-secret-value",
      }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("New credential value (production)")).toHaveValue(""),
    );
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith(
        "Credential rotated",
        expect.objectContaining({ description: expect.any(String) }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Retire apiSecret" }));
    expect(supplierApi.retireSupplierCredential).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm retire" }));

    await waitFor(() =>
      expect(supplierApi.retireSupplierCredential).toHaveBeenCalledWith(SUPPLIER_ID, CREDENTIAL_ID),
    );
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("Credential retired"));
  });

  it("loads the next cursor page", async () => {
    const second = supplier({
      id: "44444444-4444-4444-8444-444444444444",
      key: "beta",
      name: "Beta Travel",
    });
    supplierApi.fetchSuppliers
      .mockReset()
      .mockResolvedValueOnce({
        data: [supplier()],
        pageInfo: { nextCursor: "cursor-2", hasMore: true },
      })
      .mockResolvedValueOnce({
        data: [second],
        pageInfo: { nextCursor: null, hasMore: false },
      });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await waitFor(() =>
      expect(supplierApi.fetchSuppliers).toHaveBeenLastCalledWith({
        limit: 25,
        cursor: "cursor-2",
      }),
    );
    // The newly appended supplier appears in the registry.
    expect(await screen.findByText("Beta Travel")).toBeInTheDocument();
  });

  it("engages and reports the global mutation kill switch with a reason", async () => {
    supplierApi.fetchSupplierKillSwitches.mockReset().mockResolvedValue(killSwitchOverview());
    renderPage();
    await screen.findByText("Mutation kill switches");
    await waitFor(() => expect(supplierApi.fetchSupplierKillSwitches).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText("Global kill switch reason"), {
      target: { value: "  provider outage  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Engage global kill switch" }));

    await waitFor(() =>
      expect(supplierApi.updateGlobalSupplierKillSwitch).toHaveBeenCalledWith({
        engaged: true,
        reason: "provider outage",
      }),
    );
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith("Global kill switch engaged"),
    );
    await waitFor(() => expect(screen.getByLabelText("Global kill switch reason")).toHaveValue(""));
  });

  it("toggles the selected supplier override and surfaces failures", async () => {
    supplierApi.fetchSupplierKillSwitches.mockReset().mockResolvedValue(killSwitchOverview());
    supplierApi.updateSupplierKillSwitch
      .mockReset()
      .mockRejectedValueOnce(new Error("Request failed with status 403"))
      .mockResolvedValueOnce(
        killSwitchState({ supplierId: SUPPLIER_ID, engaged: true, reason: "rate limit incident" }),
      );
    renderPage();
    await screen.findByText("Mutation kill switches");
    await waitFor(() => expect(screen.getByText("Acme Travel override")).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("Supplier kill switch reason (acme)"), {
      target: { value: "rate limit incident" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Engage supplier kill switch" }));
    await waitFor(() =>
      expect(supplierApi.updateSupplierKillSwitch).toHaveBeenCalledWith(SUPPLIER_ID, {
        engaged: true,
        reason: "rate limit incident",
      }),
    );
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith(
        "Could not update the supplier kill switch",
        expect.objectContaining({ description: expect.any(String) }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Engage supplier kill switch" }));
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith("Supplier kill switch engaged"),
    );
    expect(supplierApi.updateSupplierKillSwitch).toHaveBeenCalledTimes(2);
  });

  it("shows the effective engaged state when the global switch covers a supplier", async () => {
    supplierApi.fetchSupplierKillSwitches.mockReset().mockResolvedValue(
      killSwitchOverview({
        global: killSwitchState({ engaged: true, reason: "provider outage" }),
        suppliers: [
          {
            supplierId: SUPPLIER_ID,
            supplierKey: "acme",
            supplierName: "Acme Travel",
            supplierEnabled: true,
            override: null,
            effectiveEngaged: true,
          },
        ],
      }),
    );
    renderPage();
    await screen.findByText("Mutation kill switches");
    expect(screen.getByText(/provider outage/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Release global kill switch" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("effective: engaged")).toBeInTheDocument());
  });

  it("shows an empty state when the registry has no suppliers", async () => {
    supplierApi.fetchSuppliers.mockReset().mockResolvedValue({
      data: [],
      pageInfo: { nextCursor: null, hasMore: false },
    });
    renderPage();

    expect(await screen.findByText("No suppliers yet")).toBeInTheDocument();
    expect(screen.getByText("Select a supplier")).toBeInTheDocument();
    expect(supplierApi.fetchSupplier).not.toHaveBeenCalled();
  });

  it("shows an error state when suppliers fail to load", async () => {
    supplierApi.fetchSuppliers.mockReset().mockRejectedValue(new Error("database unavailable"));
    renderPage();

    expect(await screen.findByText("Could not load suppliers.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderPage();
    await screen.findByText("Live mode blockers");

    await expectNoSeriousViolations(container);
  });
});
