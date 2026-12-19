import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DeadLetterList, JobQueueMetrics, SystemHealth } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import SystemPage from "./SystemPage";

const systemApi = vi.hoisted(() => ({
  fetchSystemHealth: vi.fn(),
  fetchJobMetrics: vi.fn(),
  fetchDeadLetters: vi.fn(),
  retryDeadLetter: vi.fn(),
  discardDeadLetter: vi.fn(),
}));

vi.mock("../api", () => systemApi);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const health = (): SystemHealth => ({
  status: "healthy",
  timestamp: "2026-05-03T09:00:00.000Z",
  performance: {
    memory: { usedMb: 120, totalMb: 512, percentage: 23 },
    uptime: 3600,
  },
  checks: { postgres: "connected", migrations: "ready" },
});

const metrics = (): JobQueueMetrics => ({
  enabled: true,
  queues: [{ name: "payments", queued: 2, active: 1, failed: 0, oldestReadySeconds: 12 }],
  totals: { queued: 2, active: 1, failed: 0, oldestReadySeconds: 12 },
  outbox: { pending: 0, dispatching: 0, failed: 0, oldestPendingSeconds: null },
});

const deadLetters = (): DeadLetterList => ({
  queues: [{ name: "payments.dead-letter", count: 1 }],
  jobs: [
    {
      id: "job-1",
      queue: "payments.dead-letter",
      sourceQueue: "payments",
      data: { paymentId: "payment-1" },
      retryCount: 3,
      createdAt: "2026-05-03T08:00:00.000Z",
      failedAt: "2026-05-03T08:30:00.000Z",
    },
  ],
});

const renderPage = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SystemPage />
    </QueryClientProvider>,
  );
};

describe("SystemPage", () => {
  beforeEach(() => {
    systemApi.fetchSystemHealth.mockReset().mockResolvedValue(health());
    systemApi.fetchJobMetrics.mockReset().mockResolvedValue(metrics());
    systemApi.fetchDeadLetters.mockReset().mockResolvedValue(deadLetters());
    systemApi.retryDeadLetter
      .mockReset()
      .mockResolvedValue({ queue: "payments.dead-letter", id: "job-1", status: "retried" });
    systemApi.discardDeadLetter
      .mockReset()
      .mockResolvedValue({ queue: "payments.dead-letter", id: "job-1", status: "discarded" });
  });

  it("shows live health, queue metrics and dead-letter jobs", async () => {
    renderPage();

    expect(await screen.findByText("healthy")).toBeInTheDocument();
    expect(screen.getByText("payments")).toBeInTheDocument();
    expect(screen.getByText(/job-1/)).toBeInTheDocument();
    expect(screen.getByText(/"paymentId": "payment-1"/)).toBeInTheDocument();
  });

  it("retries a dead-letter job back onto its source queue", async () => {
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^retry$/i }));

    await waitFor(() =>
      expect(systemApi.retryDeadLetter).toHaveBeenCalledWith("payments.dead-letter", "job-1"),
    );
  });

  it("requires a written reason before discarding a dead-letter job", async () => {
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^discard$/i }));
    const confirm = screen.getByRole("button", { name: /discard job/i });
    expect(confirm).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/safe to discard/i), {
      target: { value: "  no " },
    });
    expect(confirm).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/safe to discard/i), {
      target: { value: "Duplicate of payment-2" },
    });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(systemApi.discardDeadLetter).toHaveBeenCalledWith(
        "payments.dead-letter",
        "job-1",
        "Duplicate of payment-2",
      ),
    );
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderPage();
    await screen.findByText("healthy");
    await screen.findByText("payments");
    await screen.findByText(/job-1/);

    await expectNoSeriousViolations(container);
  });
});
