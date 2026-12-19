import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { HotelSuggestResponse } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import { SearchContextProvider } from "@/features/hotels/context/SearchContext";
import Home from "./HomePage";

const mocks = vi.hoisted(() => ({ suggestHotels: vi.fn() }));

vi.mock("@/features/hotels/api", () => ({
  suggestHotels: mocks.suggestHotels,
}));

const homeSuggestion = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Brighton Grand",
  city: "Brighton",
  country: "United Kingdom",
  thumbnail: null,
};

const placeSuggestion = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Cornwall Lodge",
  city: "Cornwall",
  country: "United Kingdom",
  thumbnail: null,
};

function renderHome() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SearchContextProvider>
          <Home />
        </SearchContextProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("HomePage", () => {
  beforeEach(() => {
    mocks.suggestHotels.mockReset().mockImplementation(
      async (params: { limit?: number }): Promise<HotelSuggestResponse> => ({
        data: params.limit === 12 ? [placeSuggestion] : [homeSuggestion],
      }),
    );
  });

  it("loads bounded suggestions for home cards and popular destinations", async () => {
    renderHome();

    const cardLink = await screen.findByRole("link", { name: /Brighton Grand/ });
    expect(cardLink).toHaveAttribute("href", `/detail/${homeSuggestion.id}`);
    expect(await screen.findByRole("button", { name: "Cornwall" })).toBeInTheDocument();

    await waitFor(() =>
      expect(mocks.suggestHotels).toHaveBeenCalledWith({ limit: 6 }),
    );
    expect(mocks.suggestHotels).toHaveBeenCalledWith({ limit: 12 });
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderHome();
    await screen.findByRole("link", { name: /Brighton Grand/ });
    await screen.findByRole("button", { name: "Cornwall" });

    await expectNoSeriousViolations(container);
  });
});
