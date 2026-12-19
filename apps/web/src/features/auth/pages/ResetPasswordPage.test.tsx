import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ResetPassword from "./ResetPasswordPage";

const TOKEN = "a".repeat(43);
const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  resetPassword: vi.fn(),
}));

vi.mock("@/shared/context/ToastContext", () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));

vi.mock("@/features/auth/api", () => ({
  resetPassword: mocks.resetPassword,
}));

function renderPage(url: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/sign-in" element={<div>sign in page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ResetPasswordPage", () => {
  beforeEach(() => {
    mocks.showToast.mockReset();
    mocks.resetPassword.mockReset();
  });

  it.each(["/reset-password", "/reset-password?token=short", "/reset-password?token=bad%20token"])(
    "explains that %s has an invalid reset link without calling the API",
    (url) => {
      renderPage(url);

      expect(screen.getByText("Invalid reset link")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /request a new link/i })).toHaveAttribute(
        "href",
        "/forgot-password",
      );
      expect(mocks.resetPassword).not.toHaveBeenCalled();
    },
  );

  it("rejects a common password using the shared schema before calling the API", async () => {
    renderPage(`/reset-password?token=${TOKEN}`);

    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: "password123" },
    });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), {
      target: { value: "password123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /reset password/i }));

    expect(
      await screen.findByText("Password is too easy to guess; choose a less common one"),
    ).toBeInTheDocument();
    expect(mocks.resetPassword).not.toHaveBeenCalled();
  });

  it("requires the confirmation to match", async () => {
    renderPage(`/reset-password?token=${TOKEN}`);

    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: "tulip-Harbour-92" },
    });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), {
      target: { value: "tulip-Harbour-93" },
    });
    fireEvent.click(screen.getByRole("button", { name: /reset password/i }));

    expect(await screen.findByText("Passwords do not match")).toBeInTheDocument();
    expect(mocks.resetPassword).not.toHaveBeenCalled();
  });

  it("submits the token and new password, then returns to sign-in", async () => {
    mocks.resetPassword.mockResolvedValue({
      message: "Your password has been reset. Please sign in with your new password.",
    });
    renderPage(`/reset-password?token=${TOKEN}`);

    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: "tulip-Harbour-92" },
    });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), {
      target: { value: "tulip-Harbour-92" },
    });
    fireEvent.click(screen.getByRole("button", { name: /reset password/i }));

    await waitFor(() =>
      expect(mocks.resetPassword).toHaveBeenCalledWith(
        {
          token: TOKEN,
          password: "tulip-Harbour-92",
        },
        expect.anything(),
      ),
    );
    expect(await screen.findByText("sign in page")).toBeInTheDocument();
    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "SUCCESS", title: "Password reset" }),
    );
  });

  it("shows the server error when the token is rejected", async () => {
    mocks.resetPassword.mockRejectedValue(new Error("bad token"));
    renderPage(`/reset-password?token=${TOKEN}`);

    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: "tulip-Harbour-92" },
    });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), {
      target: { value: "tulip-Harbour-92" },
    });
    fireEvent.click(screen.getByRole("button", { name: /reset password/i }));

    await waitFor(() =>
      expect(mocks.showToast).toHaveBeenCalledWith(
        expect.objectContaining({ type: "ERROR", title: "Could not reset password" }),
      ),
    );
  });
});
