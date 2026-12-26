import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import StudioPage from "./page";

const state = vi.hoisted(() => ({ signedIn: true, role: "admin", stats: vi.fn(), users: vi.fn() }));
vi.mock("@/auth", () => ({ auth: async () => state.signedIn ? { user: { id: "A", role: "admin" } } : null }));
vi.mock("@/lib/authServer", () => ({ fetchAppUserByIdentity: async () => ({ id: 1, role: state.role, email: "admin@example.com", display_name: "旧管理者名", auth_id: "oauth:admin" }) }));
vi.mock("@/lib/adminDashboard", () => ({ fetchAdminDashboardStats: state.stats, fetchManageableUsers: state.users }));
vi.mock("@/components/studio/StudioNav", () => ({ StudioNav: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not-found"); },
  redirect: () => { throw new Error("denied"); },
}));

afterEach(cleanup);

beforeEach(() => {
  state.signedIn = true; state.role = "admin";
  state.stats.mockReset().mockResolvedValue({ totalUsers: null, totalAdmins: null, totalSpots: 0, totalEvents: 4 });
  state.users.mockReset().mockResolvedValue([]);
});

describe("管理ダッシュボードの認可と表示", () => {
  it("未認証では集計を取得しない", async () => {
    state.signedIn = false;
    await expect(StudioPage()).rejects.toThrow("not-found");
    expect(state.stats).not.toHaveBeenCalled();
    expect(state.users).not.toHaveBeenCalled();
  });
  it("JWTがadminでもDBで降格済みなら集計を取得しない", async () => {
    state.role = "user";
    await expect(StudioPage()).rejects.toThrow("denied");
    expect(state.stats).not.toHaveBeenCalled();
    expect(state.users).not.toHaveBeenCalled();
  });
  it("管理者には不明・0件・実件数を区別して表示する", async () => {
    render(await StudioPage());
    expect(screen.getAllByText("取得できません")).toHaveLength(2);
    expect(screen.getByText("0")).toBeVisible();
    expect(screen.getByText("4")).toBeVisible();
    expect(screen.getByRole("heading", { name: "管理" })).toBeVisible();
  });
  it("内部IDと権限を表示し、管理者と利用者の旧プロフィールやOAuth IDは出力しない", async () => {
    state.users.mockResolvedValue([{ id: 3, role: "user", auth_id: "oauth:member", email: "member@example.com", display_name: "旧利用者名" }]);
    const { container } = render(await StudioPage());
    expect(screen.getByText("利用者 #1")).toBeVisible();
    expect(screen.getByText("利用者 #3")).toBeVisible();
    expect(screen.getByText("user")).toBeVisible();
    expect(container.innerHTML).not.toMatch(/oauth:|@example\.com|旧管理者名|旧利用者名/);
  });
  it("利用者一覧が空なら0件と表示する", async () => {
    render(await StudioPage());
    expect(screen.getByText("利用者はいません。")).toBeVisible();
  });
  it("利用者一覧の取得失敗を空一覧として表示しない", async () => {
    state.users.mockResolvedValue(null);
    render(await StudioPage());
    expect(screen.getByRole("alert")).toHaveTextContent("利用者一覧を取得できません");
    expect(screen.queryByText("利用者はいません。")).not.toBeInTheDocument();
  });
});
