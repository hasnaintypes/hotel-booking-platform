import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import SignInPage from "./SignInPage";

const mocks = vi.hoisted(() => ({ signIn: vi.fn() }));

vi.mock("../api", () => ({
  signIn: mocks.signIn,
}));

vi.mock("../hooks/useAuth", () => ({
  default: () => ({ isLoggedIn: false }),
}));

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/sign-in"]}>
        <SignInPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Admin SignInPage", () => {
  beforeEach(() => {
    mocks.signIn.mockReset();
  });

  it("maps an API problem code to a readable sign-in error", async () => {
    mocks.signIn.mockRejectedValue({
      isAxiosError: true,
      response: { status: 401, data: { code: "UNAUTHENTICATED" } },
    });
    renderPage();

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ops@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "secret123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Please sign in again to continue.");
    expect(mocks.signIn).toHaveBeenCalledWith(
      {
        email: "ops@example.com",
        password: "secret123",
      },
      expect.anything(),
    );
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderPage();
    await screen.findByRole("heading", { name: "Admin sign in" });

    await expectNoSeriousViolations(container);
  });
});
