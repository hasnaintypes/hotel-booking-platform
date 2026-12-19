import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CursorPage, ReportsOverview, Rollup } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import DashboardPage from "./DashboardPage";

const mocks = vi.hoisted(() => ({
  fetchInsightsDashboard: vi.fn(),
  fetchRollups: vi.fn(),
  createRollup: vi.fn(),
  suggestInsightsCopy: vi.fn(),
}));

vi.mock("../api", () => mocks);
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const overview: ReportsOverview = {
  overview: {
    totalHotels: 12,
    totalUsers: 42,
    totalBookings: 7,
    recentBookings: 2,
    totalRevenue: 1234,
    recentRevenue: 400,
    revenueGrowth: 5.5,
    cancelledBookings: 1,
    confirmedBookings: 4,
    pendingBookings: 2,
    refundedBookings: 0,
    totalRefundAmount: 0,
    cancellationRate: 14.3,
    totalReviews: 9,
    avgReviewRating: 4.5,
    avgLos: 2.4,
    adr: 176.3,
    avgPartySize: 2.1,
    verifiedReviewCount: 6,
  },
  popularDestinations: [{ _id: "Brighton", count: 3, totalRevenue: 600, avgPrice: 200 }],
  dailyBookings: [{ date: "2026-05-01", bookings: 2 }],
  hotelPerformance: [
    {
      _id: "33333333-3333-4333-8333-333333333333",
      name: "Brighton Grand",
      city: "Brighton",
      starRating: 4,
      pricePerNight: 180,
      bookingCount: 3,
      totalRevenue: 600,
    },
  ],
  bookingStatusBreakdown: [{ status: "confirmed", count: 4 }],
  paymentStatusBreakdown: [{ status: "paid", count: 5 }],
  guestMix: { adults: 14, children: 2 },
  reviewCategoryAverages: {
    cleanliness: 4.5,
    service: 4.6,
    location: 4.8,
    value: 4.2,
    amenities: 4.3,
  },
  hotelsByStar: [{ starRating: 4, count: 4 }],
  lastUpdated: "2026-05-03T09:00:00.000Z",
};

const rollup = (
  id: string,
  totalBookings: number,
  totalRevenue: number,
): Rollup => ({
  _id: id,
  date: "2026-05-03T09:00:00.000Z",
  metrics: {
    totalBookings,
    totalRevenue,
    totalUsers: 42,
    totalHotels: 12,
    averageBookingValue: 176.3,
    cancellationRate: 14.3,
    averageRating: 4.5,
  },
  breakdown: {
    byStatus: {
      pending_payment: 0,
      authorized: 0,
      confirming: 0,
      confirmed: 4,
      cancelling: 0,
      cancelled: 1,
      failed: 0,
      expired: 0,
      needs_review: 0,
    },
    byPaymentStatus: { pending: 0, paid: 5, failed: 0, refunded: 0 },
    byDestination: [],
    byHotelType: [],
  },
  createdAt: "2026-05-03T09:00:00.000Z",
  updatedAt: "2026-05-03T09:00:00.000Z",
});

const firstRollup = rollup("44444444-4444-4444-8444-444444444444", 7, 1234);
const secondRollup = rollup("55555555-5555-4555-8555-555555555555", 9, 2345);

const page = (data: Rollup[], nextCursor: string | null, hasMore: boolean): CursorPage<Rollup> => ({
  data,
  pageInfo: { nextCursor, hasMore },
});

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <DashboardPage />
    </QueryClientProvider>,
  );
}

describe("DashboardPage", () => {
  beforeEach(() => {
    mocks.fetchInsightsDashboard.mockReset().mockResolvedValue(overview);
    mocks.fetchRollups
      .mockReset()
      .mockImplementation(async (params: { cursor?: string } = {}) =>
        params.cursor === "rollups-page-2"
          ? page([secondRollup], null, false)
          : page([firstRollup], "rollups-page-2", true),
      );
    mocks.createRollup.mockReset();
    mocks.suggestInsightsCopy.mockReset();
  });

  it("loads 10 rollups per request and appends older captures on demand", async () => {
    renderPage();

    expect(await screen.findByText("7 bookings")).toBeInTheDocument();
    expect(await screen.findByText("42")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.fetchRollups).toHaveBeenCalledWith({ limit: 10, cursor: undefined }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Load more rollups" }));

    expect(await screen.findByText("9 bookings")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.fetchRollups).toHaveBeenLastCalledWith({
        limit: 10,
        cursor: "rollups-page-2",
      }),
    );
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderPage();
    await screen.findByText("7 bookings");
    await screen.findByText("42");

    await expectNoSeriousViolations(container);
  });
});
