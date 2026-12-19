import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AdminUserListItem, CursorPage } from "@hotel-booking/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import UsersPage from "./UsersPage";

const mocks = vi.hoisted(() => ({
  fetchUsers: vi.fn(),
  updateUserRole: vi.fn(),
  revokeUserSessions: vi.fn(),
}));

vi.mock("../api", () => mocks);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const user = (
  id: string,
  firstName: string,
  lastName: string,
  email: string,
): AdminUserListItem => ({
  _id: id,
  email,
  firstName,
  lastName,
  role: "user",
  isActive: true,
  emailVerified: true,
  createdAt: "2026-05-01T09:00:00.000Z",
  updatedAt: "2026-05-01T09:00:00.000Z",
  totalBookings: 3,
  totalSpent: 420,
});

const firstUser = user(
  "11111111-1111-4111-8111-111111111111",
  "Ada",
  "Lovelace",
  "ada@example.com",
);
const secondUser = user(
  "22222222-2222-4222-8222-222222222222",
  "Grace",
  "Hopper",
  "grace@example.com",
);

const page = (
  data: AdminUserListItem[],
  nextCursor: string | null,
  hasMore: boolean,
): CursorPage<AdminUserListItem> => ({ data, pageInfo: { nextCursor, hasMore } });

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <UsersPage />
    </QueryClientProvider>,
  );
}

describe("UsersPage", () => {
  beforeEach(() => {
    mocks.fetchUsers
      .mockReset()
      .mockImplementation(async (params: { cursor?: string } = {}) =>
        params.cursor === "users-page-2"
          ? page([secondUser], null, false)
          : page([firstUser], "users-page-2", true),
      );
    mocks.updateUserRole.mockReset();
    mocks.revokeUserSessions.mockReset();
  });

  it("loads 25 users at a time and appends the next page on demand", async () => {
    renderPage();

    expect(await screen.findByText("Ada Lovelace")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.fetchUsers).toHaveBeenCalledWith({ limit: 25, cursor: undefined }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    expect(await screen.findByText("Grace Hopper")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.fetchUsers).toHaveBeenLastCalledWith({
        limit: 25,
        cursor: "users-page-2",
      }),
    );
  });

  it("has no serious accessibility violations", async () => {
    const { container } = renderPage();
    await screen.findByText("Ada Lovelace");

    await expectNoSeriousViolations(container);
  });
});
