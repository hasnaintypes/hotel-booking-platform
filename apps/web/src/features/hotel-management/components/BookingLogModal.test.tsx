import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Booking, CursorPage } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import BookingLogModal from "./BookingLogModal";

const HOTEL_ID = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  fetchHotelBookings: vi.fn(),
}));

vi.mock("@/features/hotel-management/api", () => ({
  fetchHotelBookings: mocks.fetchHotelBookings,
}));

vi.mock("@/features/bookings/components/CancelBookingButton", () => ({
  default: () => null,
}));

const booking = (
  id: string,
  firstName: string,
  lastName: string,
): Booking => ({
  _id: id,
  publicReference: `ref-${id.slice(-4)}`,
  userId: "22222222-2222-4222-8222-222222222222",
  hotelId: HOTEL_ID,
  firstName,
  lastName,
  email: `${firstName.toLowerCase()}@example.com`,
  phone: "+44 1273 000000",
  adultCount: 2,
  childCount: 0,
  checkIn: "2030-06-01T15:00:00.000Z",
  checkOut: "2030-06-03T11:00:00.000Z",
  totalCost: 250,
  status: "confirmed",
  allowedTransitions: ["cancelling", "cancelled"],
  paymentStatus: "paid",
  refundAmount: 0,
  createdAt: "2026-05-01T09:00:00.000Z",
  updatedAt: "2026-05-01T09:00:00.000Z",
});

const firstBooking = booking("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "Gus", "Guest");
const secondBooking = booking("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "Mae", "Marina");

const page = (data: Booking[], nextCursor: string | null, hasMore: boolean): CursorPage<Booking> => ({
  data,
  pageInfo: { nextCursor, hasMore },
});

function renderModal() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <BookingLogModal
        isOpen
        onClose={vi.fn()}
        hotelId={HOTEL_ID}
        hotelName="Brighton Grand"
      />
    </QueryClientProvider>,
  );
}

describe("BookingLogModal", () => {
  beforeEach(() => {
    mocks.fetchHotelBookings
      .mockReset()
      .mockImplementation(
        async (_hotelId: string, params: { cursor?: string } = {}) =>
          params.cursor === "next-bookings"
            ? page([secondBooking], null, false)
            : page([firstBooking], "next-bookings", true),
      );
  });

  it("loads 25 bookings at a time and appends older pages on demand", async () => {
    renderModal();

    expect(await screen.findByRole("heading", { name: "Gus Guest" })).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.fetchHotelBookings).toHaveBeenCalledWith(HOTEL_ID, {
        limit: 25,
        cursor: undefined,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Load more bookings" }));

    expect(await screen.findByRole("heading", { name: "Mae Marina" })).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.fetchHotelBookings).toHaveBeenLastCalledWith(HOTEL_ID, {
        limit: 25,
        cursor: "next-bookings",
      }),
    );
    expect(screen.getByRole("heading", { name: "Gus Guest" })).toBeInTheDocument();
  });

  it("has no serious accessibility violations while open", async () => {
    const { baseElement } = renderModal();
    await screen.findByRole("heading", { name: "Gus Guest" });

    await expectNoSeriousViolations(baseElement);
  });
});
