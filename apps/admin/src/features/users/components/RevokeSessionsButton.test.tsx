import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RevokeSessionsButton from "./RevokeSessionsButton";

const usersApi = vi.hoisted(() => ({ revokeUserSessions: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("../api", () => usersApi);
vi.mock("sonner", () => ({ toast }));

const renderButton = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RevokeSessionsButton userId="user-1" email="grace@example.test" />
    </QueryClientProvider>,
  );
};

describe("RevokeSessionsButton", () => {
  beforeEach(() => {
    usersApi.revokeUserSessions.mockReset();
    toast.success.mockReset();
    toast.error.mockReset();
  });

  it("asks for confirmation before revoking sessions", async () => {
    usersApi.revokeUserSessions.mockResolvedValue({ revoked: 2 });
    renderButton();

    fireEvent.click(
      screen.getByRole("button", { name: /revoke sessions for grace@example.test/i }),
    );
    expect(usersApi.revokeUserSessions).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /confirm revoke/i }));

    await waitFor(() => expect(usersApi.revokeUserSessions).toHaveBeenCalledWith("user-1"));
    expect(toast.success).toHaveBeenCalledWith("Sessions revoked", {
      description: "2 sessions signed out.",
    });
    expect(await screen.findByRole("button", { name: /revoke sessions for/i })).toBeInTheDocument();
  });

  it("can be dismissed without calling the API", () => {
    renderButton();

    fireEvent.click(
      screen.getByRole("button", { name: /revoke sessions for grace@example.test/i }),
    );
    fireEvent.click(screen.getByRole("button", { name: /keep sessions/i }));

    expect(usersApi.revokeUserSessions).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: /revoke sessions for grace@example.test/i }),
    ).toBeInTheDocument();
  });

  it("shows an error toast when the revoke fails", async () => {
    usersApi.revokeUserSessions.mockRejectedValue(new Error("forbidden"));
    renderButton();

    fireEvent.click(
      screen.getByRole("button", { name: /revoke sessions for grace@example.test/i }),
    );
    fireEvent.click(screen.getByRole("button", { name: /confirm revoke/i }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Failed to revoke sessions",
        expect.objectContaining({ description: expect.any(String) }),
      ),
    );
  });
});
