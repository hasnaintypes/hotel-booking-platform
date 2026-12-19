import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AuditLogEntry } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import AuditLogPage from "./AuditLogPage";

const auditApi = vi.hoisted(() => ({
  fetchAuditLog: vi.fn(),
}));

vi.mock("../api", () => auditApi);

const entry = (overrides: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: "11111111-1111-4111-8111-111111111111",
  actorUserId: "22222222-2222-4222-8222-222222222222",
  actorRole: "admin",
  action: "booking.status_changed",
  entityType: "booking",
  entityId: "booking-1",
  before: { status: "confirmed" },
  after: { status: "cancelled" },
  reason: "Guest asked to cancel",
  requestId: "req-1",
  ip: "203.0.113.7",
  createdAt: "2026-05-03T09:00:00.000Z",
  ...overrides,
});

const renderPage = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuditLogPage />
    </QueryClientProvider>,
  );
};

describe("AuditLogPage", () => {
  beforeEach(() => {
    auditApi.fetchAuditLog.mockReset().mockResolvedValue({
      data: [entry()],
      pageInfo: { nextCursor: null, hasMore: false },
    });
  });

  it("renders an audit row with its actor, reason and change summary", async () => {
    renderPage();

    expect(await screen.findByText("booking.status_changed")).toBeInTheDocument();
    expect(screen.getByText(/guest asked to cancel/i)).toBeInTheDocument();
    expect(screen.getByText(/status: confirmed/)).toBeInTheDocument();
    expect(screen.getByText(/status: cancelled/)).toBeInTheDocument();
  });

  it("only refetches with the filters that were applied", async () => {
    renderPage();
    await screen.findByText("booking.status_changed");

    fireEvent.change(screen.getByLabelText(/^action$/i), {
      target: { value: " payment.refunded " },
    });
    fireEvent.click(screen.getByRole("button", { name: /apply filters/i }));

    await waitFor(() =>
      expect(auditApi.fetchAuditLog).toHaveBeenLastCalledWith({
        action: "payment.refunded",
        cursor: undefined,
      }),
    );
  });

  it("clears every filter and refetches the unfiltered log", async () => {
    renderPage();
    await screen.findByText("booking.status_changed");

    fireEvent.change(screen.getByLabelText(/^entity type$/i), { target: { value: "hotel" } });
    fireEvent.click(screen.getByRole("button", { name: /apply filters/i }));
    await waitFor(() =>
      expect(auditApi.fetchAuditLog).toHaveBeenLastCalledWith({
        entityType: "hotel",
        cursor: undefined,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /clear/i }));
    await waitFor(() =>
      expect(auditApi.fetchAuditLog).toHaveBeenLastCalledWith({ cursor: undefined }),
    );
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderPage();
    await screen.findByText("booking.status_changed");

    await expectNoSeriousViolations(container);
  });
});
