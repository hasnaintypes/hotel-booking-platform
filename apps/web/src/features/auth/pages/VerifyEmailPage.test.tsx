import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import VerifyEmail from "./VerifyEmailPage";

const TOKEN = "b".repeat(43);
const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  verifyEmail: vi.fn(),
}));

vi.mock("@/shared/context/ToastContext", () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));

vi.mock("@/features/auth/api", () => ({
  verifyEmail: mocks.verifyEmail,
}));

function renderPage(url: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/sign-in" element={<div>sign in page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("VerifyEmailPage", () => {
  beforeEach(() => {
    mocks.showToast.mockReset();
    mocks.verifyEmail.mockReset();
  });

  it("verifies the token once and confirms success", async () => {
    mocks.verifyEmail.mockResolvedValue({
      message: "Your email address has been verified.",
    });
    renderPage(`/verify-email?token=${TOKEN}`);

    await waitFor(() => expect(mocks.verifyEmail).toHaveBeenCalledTimes(1));
    expect(mocks.verifyEmail).toHaveBeenCalledWith(TOKEN);
    expect(await screen.findByText("Your email address has been verified.")).toBeInTheDocument();
    expect(screen.getByText("Email verified")).toBeInTheDocument();
    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "SUCCESS", title: "Email verified" }),
    );
    expect(screen.getByRole("link", { name: /continue to sign in/i })).toHaveAttribute(
      "href",
      "/sign-in",
    );
  });

  it("shows the error when the token is invalid or expired", async () => {
    mocks.verifyEmail.mockRejectedValue(new Error("expired"));
    renderPage(`/verify-email?token=${TOKEN}`);

    expect(await screen.findByText("Verification failed")).toBeInTheDocument();
    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "ERROR", title: "Could not verify email" }),
    );
  });

  it.each(["/verify-email", "/verify-email?token=short"])(
    "does not call the API for an invalid link %s",
    (url) => {
      renderPage(url);

      expect(screen.getByText("Verification failed")).toBeInTheDocument();
      expect(screen.getByText(/incomplete or malformed/i)).toBeInTheDocument();
      expect(mocks.verifyEmail).not.toHaveBeenCalled();
      expect(mocks.showToast).not.toHaveBeenCalled();
    },
  );
});
