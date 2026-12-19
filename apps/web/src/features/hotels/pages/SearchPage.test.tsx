import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { HotelSearchResponse, PublicHotel } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import Search from "./SearchPage";

const mocks = vi.hoisted(() => ({
  searchHotels: vi.fn(),
  suggestHotels: vi.fn(),
  saveSearchValues: vi.fn(),
  clearSearchValues: vi.fn(),
}));

vi.mock("@/features/hotels/hooks/useSearchContext", () => ({
  default: () => ({
    destination: "Brighton",
    checkIn: new Date("2030-06-01T12:00:00.000Z"),
    checkOut: new Date("2030-06-03T12:00:00.000Z"),
    adultCount: 2,
    childCount: 0,
    hotelId: "",
    saveSearchValues: mocks.saveSearchValues,
    clearSearchValues: mocks.clearSearchValues,
  }),
}));

vi.mock("@/features/hotels/api", () => ({
  searchHotels: mocks.searchHotels,
  suggestHotels: mocks.suggestHotels,
}));

const hotel = (id: string, name: string): PublicHotel => ({
  _id: id,
  name,
  city: "Brighton",
  country: "United Kingdom",
  description: "A seafront hotel",
  type: ["Hotel"],
  adultCount: 2,
  childCount: 1,
  facilities: ["Free WiFi", "Restaurant"],
  pricePerNight: 180,
  starRating: 4,
  imageUrls: ["https://example.com/hotel.jpg"],
  lastUpdated: "2026-05-01T09:00:00.000Z",
  contact: { phone: "", email: "", website: "" },
  policies: {
    checkInTime: "",
    checkOutTime: "",
    cancellationPolicy: "",
    petPolicy: "",
    smokingPolicy: "",
  },
  averageRating: 4.5,
  reviewCount: 12,
  createdAt: "2026-05-01T09:00:00.000Z",
  updatedAt: "2026-05-01T09:00:00.000Z",
});

const firstHotel = hotel("11111111-1111-4111-8111-111111111111", "Brighton Grand");
const secondHotel = hotel("22222222-2222-4222-8222-222222222222", "Brighton Marina House");

const page = (
  data: PublicHotel[],
  nextCursor: string | null,
  hasMore: boolean,
): HotelSearchResponse => ({ data, pageInfo: { nextCursor, hasMore } });

function renderSearch() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/search"]}>
        <Search />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("SearchPage", () => {
  beforeEach(() => {
    mocks.searchHotels
      .mockReset()
      .mockImplementation(async (params: { cursor?: string }) =>
        params.cursor === "cursor-2"
          ? page([secondHotel], null, false)
          : page([firstHotel], "cursor-2", true),
      );
    mocks.suggestHotels.mockReset().mockResolvedValue({ data: [] });
    mocks.saveSearchValues.mockReset();
    mocks.clearSearchValues.mockReset();
  });

  it("shows the first cursor page and requests the next page with its cursor", async () => {
    renderSearch();

    expect(await screen.findByRole("link", { name: "Brighton Grand" })).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.searchHotels).toHaveBeenCalledWith(
        expect.objectContaining({ destination: "Brighton", cursor: undefined }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /^next$/i }));

    expect(
      await screen.findByRole("link", { name: "Brighton Marina House" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.searchHotels).toHaveBeenLastCalledWith(
        expect.objectContaining({ destination: "Brighton", cursor: "cursor-2" }),
      ),
    );
  });

  it("turns an API problem code into a readable alert and retries on demand", async () => {
    mocks.searchHotels
      .mockReset()
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: { status: 503, data: { code: "SERVICE_UNAVAILABLE" } },
      })
      .mockResolvedValueOnce(page([firstHotel], null, false));
    renderSearch();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The service is temporarily unavailable. Try again shortly.");

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("link", { name: "Brighton Grand" })).toBeInTheDocument();
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderSearch();
    await screen.findByRole("link", { name: "Brighton Grand" });

    await expectNoSeriousViolations(container);
  });
});
