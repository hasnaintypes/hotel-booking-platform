import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { PublicHotel, Review } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import HotelDetailPage from "./HotelDetailPage";

const HOTEL_ID = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  fetchHotelById: vi.fn(),
  fetchHotelReviews: vi.fn(),
}));

vi.mock("@/features/hotels/api", () => ({ fetchHotelById: mocks.fetchHotelById }));
vi.mock("@/features/reviews/api", () => ({ fetchHotelReviews: mocks.fetchHotelReviews }));
vi.mock("@/features/bookings/components/GuestInfoForm", () => ({
  default: ({ hotelId, pricePerNight }: { hotelId: string; pricePerNight: number }) => (
    <div data-testid="guest-info-form">
      {hotelId} · £{pricePerNight}
    </div>
  ),
}));

const hotel: PublicHotel = {
  _id: HOTEL_ID,
  name: "Brighton Grand",
  city: "Brighton",
  country: "United Kingdom",
  description: "A seafront hotel with views across the pier.",
  type: ["Hotel", "Resort"],
  adultCount: 2,
  childCount: 1,
  facilities: ["Free WiFi", "Parking", "Spa"],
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
};

const review: Review = {
  _id: "33333333-3333-4333-8333-333333333333",
  userId: "44444444-4444-4444-8444-444444444444",
  hotelId: HOTEL_ID,
  bookingId: "55555555-5555-4555-8555-555555555555",
  rating: 5,
  comment: "Lovely sea view and friendly staff.",
  categories: { cleanliness: 5, service: 5, location: 5, value: 4, amenities: 4 },
  isVerified: true,
  helpfulCount: 2,
  createdAt: "2026-05-02T09:00:00.000Z",
  updatedAt: "2026-05-02T09:00:00.000Z",
};

function renderDetail() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/detail/${HOTEL_ID}`]}>
        <Routes>
          <Route path="/detail/:hotelId" element={<HotelDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("HotelDetailPage", () => {
  beforeEach(() => {
    mocks.fetchHotelById.mockReset().mockResolvedValue(hotel);
    mocks.fetchHotelReviews.mockReset().mockResolvedValue({
      data: [review],
      pageInfo: { nextCursor: null, hasMore: false },
    });
  });

  it("renders the hotel and requests only the latest bounded review page", async () => {
    renderDetail();

    expect(await screen.findByRole("heading", { name: "Brighton Grand" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "4 out of 5 stars" })).toBeInTheDocument();
    expect(await screen.findByText("Lovely sea view and friendly staff.")).toBeInTheDocument();
    expect(screen.getByTestId("guest-info-form")).toHaveTextContent(`${HOTEL_ID} · £180`);
    expect(mocks.fetchHotelReviews).toHaveBeenCalledWith(HOTEL_ID, { limit: 20 });
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderDetail();
    await screen.findByRole("heading", { name: "Brighton Grand" });
    await screen.findByText("Lovely sea view and friendly staff.");

    await expectNoSeriousViolations(container);
  });
});
