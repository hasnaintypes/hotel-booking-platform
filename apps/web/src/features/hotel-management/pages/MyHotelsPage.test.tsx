import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CursorPage, ManageHotelListItem } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import MyHotelsPage from "./MyHotelsPage";

const mocks = vi.hoisted(() => ({
  fetchMyHotels: vi.fn(),
  fetchHotelBookings: vi.fn(),
  updateMyHotelActive: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock("@/features/hotel-management/api", () => ({
  fetchMyHotels: mocks.fetchMyHotels,
  fetchHotelBookings: mocks.fetchHotelBookings,
  updateMyHotelActive: mocks.updateMyHotelActive,
}));

vi.mock("@/features/auth/hooks/useAuth", () => ({
  default: () => ({ isLoggedIn: true }),
}));

vi.mock("@/shared/context/ToastContext", () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));

vi.mock("@/features/bookings/components/CancelBookingButton", () => ({
  default: () => null,
}));

const hotel = (
  id: string,
  name: string,
  city: string,
): ManageHotelListItem => ({
  _id: id,
  name,
  city,
  country: "United Kingdom",
  description: "A seafront hotel with views across the pier.",
  type: ["Hotel", "Resort"],
  adultCount: 2,
  childCount: 1,
  facilities: ["Free WiFi", "Parking"],
  pricePerNight: 180,
  starRating: 4,
  imageUrls: ["https://example.com/hotel.jpg"],
  lastUpdated: "2026-05-01T09:00:00.000Z",
  contact: {
    phone: "+44 1273 000000",
    email: "stay@example.com",
    website: "https://example.com",
  },
  policies: {
    checkInTime: "15:00",
    checkOutTime: "11:00",
    cancellationPolicy: "Free cancellation up to 48 hours before arrival",
    petPolicy: "Pets welcome on request",
    smokingPolicy: "No smoking indoors",
  },
  averageRating: 4.5,
  reviewCount: 12,
  createdAt: "2026-05-01T09:00:00.000Z",
  updatedAt: "2026-05-01T09:00:00.000Z",
  userId: "11111111-1111-4111-8111-111111111111",
  totalBookings: 8,
  totalRevenue: 1440,
  occupancyRate: 72,
  isActive: true,
  isFeatured: false,
  upcomingBookings: 3,
  completedBookings: 4,
  cancelledBookings: 1,
});

const firstHotel = hotel(
  "22222222-2222-4222-8222-222222222222",
  "Brighton Grand",
  "Brighton",
);
const secondHotel = hotel(
  "33333333-3333-4333-8333-333333333333",
  "Cornwall Lodge",
  "Cornwall",
);

const page = (
  data: ManageHotelListItem[],
  nextCursor: string | null,
  hasMore: boolean,
): CursorPage<ManageHotelListItem> => ({ data, pageInfo: { nextCursor, hasMore } });

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <MyHotelsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("MyHotelsPage", () => {
  beforeEach(() => {
    mocks.fetchMyHotels
      .mockReset()
      .mockImplementation(async (params: { cursor?: string } = {}) =>
        params.cursor === "next-hotels"
          ? page([secondHotel], null, false)
          : page([firstHotel], "next-hotels", true),
      );
    mocks.fetchHotelBookings.mockReset();
    mocks.updateMyHotelActive.mockReset();
    mocks.showToast.mockReset();
  });

  it("loads bounded hotel pages and appends the next page on demand", async () => {
    renderPage();

    expect(await screen.findByText("Brighton Grand")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.fetchMyHotels).toHaveBeenCalledWith({ limit: 12, cursor: undefined }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Load more hotels" }));

    expect(await screen.findByText("Cornwall Lodge")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.fetchMyHotels).toHaveBeenLastCalledWith({
        limit: 12,
        cursor: "next-hotels",
      }),
    );
    expect(screen.getByText("Brighton Grand")).toBeInTheDocument();
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderPage();
    await screen.findByText("Brighton Grand");
    await screen.findByRole("button", { name: "Load more hotels" });

    await expectNoSeriousViolations(container);
  });
});
