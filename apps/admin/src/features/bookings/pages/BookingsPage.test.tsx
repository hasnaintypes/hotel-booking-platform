import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Booking, CursorPage } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import BookingsPage from "./BookingsPage";

const mocks = vi.hoisted(() => ({
  fetchBookings: vi.fn(),
  cancelBooking: vi.fn(),
}));

vi.mock("../api", () => mocks);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const booking = (id: string, firstName: string, lastName: string): Booking => ({
  _id: id,
  publicReference: `ref-${id.slice(-4)}`,
  userId: "11111111-1111-4111-8111-111111111111",
  hotelId: "22222222-2222-4222-8222-222222222222",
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

const page = (
  data: Booking[],
  nextCursor: string | null,
  hasMore: boolean,
): CursorPage<Booking> => ({
  data,
  pageInfo: { nextCursor, hasMore },
});

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <BookingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("BookingsPage", () => {
  beforeEach(() => {
    mocks.fetchBookings
      .mockReset()
      .mockImplementation(async (params: { cursor?: string } = {}) =>
        params.cursor === "bookings-page-2"
          ? page([secondBooking], null, false)
          : page([firstBooking], "bookings-page-2", true),
      );
    mocks.cancelBooking.mockReset();
  });

  it("loads the first booking page with its cursor and appends the next page", async () => {
    renderPage();

    expect(await screen.findByText("Gus Guest")).toBeInTheDocument();
    await waitFor(() => expect(mocks.fetchBookings).toHaveBeenCalledWith({ cursor: undefined }));

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    expect(await screen.findByText("Mae Marina")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.fetchBookings).toHaveBeenLastCalledWith({ cursor: "bookings-page-2" }),
    );
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderPage();
    await screen.findByText("Gus Guest");

    await expectNoSeriousViolations(container);
  });
});
