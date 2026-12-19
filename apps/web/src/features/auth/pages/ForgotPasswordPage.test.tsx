import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ForgotPassword from "./ForgotPasswordPage";

const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  requestPasswordReset: vi.fn(),
}));

vi.mock("@/shared/context/ToastContext", () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));

vi.mock("@/features/auth/api", () => ({
  requestPasswordReset: mocks.requestPasswordReset,
}));

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/forgot-password"]}>
        <ForgotPassword />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ForgotPasswordPage", () => {
  beforeEach(() => {
    mocks.showToast.mockReset();
    mocks.requestPasswordReset.mockReset();
  });

  it("validates the email with the shared contract before calling the API", async () => {
    renderPage();

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "not-an-email" },
    });
    fireEvent.click(screen.getByRole("button", { name: /send reset link/i }));

    expect(await screen.findByText("Invalid email address")).toBeInTheDocument();
    expect(mocks.requestPasswordReset).not.toHaveBeenCalled();
  });

  it("requests a reset link and shows the generic confirmation", async () => {
    mocks.requestPasswordReset.mockResolvedValue({
      message: "If that email is registered, a password reset link has been sent.",
    });
    renderPage();

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "grace@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: /send reset link/i }));

    await waitFor(() =>
      expect(mocks.requestPasswordReset).toHaveBeenCalledWith(
        "grace@example.test",
        expect.anything(),
      ),
    );
    expect(
      await screen.findByText("If that email is registered, a password reset link has been sent."),
    ).toBeInTheDocument();
    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "SUCCESS", title: "Check your email" }),
    );
  });

  it("shows an error toast when the request fails", async () => {
    mocks.requestPasswordReset.mockRejectedValue(new Error("network"));
    renderPage();

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "grace@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: /send reset link/i }));

    await waitFor(() =>
      expect(mocks.showToast).toHaveBeenCalledWith(
        expect.objectContaining({ type: "ERROR", title: "Could not send reset email" }),
      ),
    );
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
  });
});
