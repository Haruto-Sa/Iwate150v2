import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { accountSubject } from "@/lib/browserSessionId";
import StudioPage from "./page";
import StudioWorkspaceLayout from "./(workspace)/layout";
import StudioEventsPage from "./(workspace)/events/page";
import StudioSpotsPage from "./(workspace)/spots/page";

const state = vi.hoisted(() => ({ signedIn: true, appUserId: 1, role: "admin", stats: vi.fn(), users: vi.fn(), eq: vi.fn() }));
const reads = vi.hoisted(() => ({
  fetchAdminEventsPage: vi.fn(), fetchAdminEventById: vi.fn(),
  fetchAdminSpotsPage: vi.fn(), fetchAdminSpotById: vi.fn(),
}));
vi.mock("@/lib/adminServer", () => reads);
vi.mock("@/lib/supabaseClient", () => ({ fetchCities: async () => [], fetchGenres: async () => [] }));
vi.mock("@/components/studio/StudioEventsManager", () => ({ StudioEventsManager: () => null }));
vi.mock("@/components/studio/StudioSpotsManager", () => ({ StudioSpotsManager: () => null }));
vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({
  auth: async () => state.signedIn ? {
    user: { id: accountSubject("oauth:admin", state.appUserId), appUserId: state.appUserId, role: "admin" },
  } : null,
}));
vi.mock("@/lib/authServer", () => ({
  getServerAdminClient: () => ({ from: () => ({ select: () => ({ eq: state.eq }) }) }),
}));
vi.mock("@/lib/adminDashboard", () => ({ fetchAdminDashboardStats: state.stats, fetchManageableUsers: state.users }));
vi.mock("@/components/studio/StudioNav", () => ({ StudioNav: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not-found"); },
  redirect: () => { throw new Error("denied"); },
}));

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "studio-test-only");
  state.eq.mockReset().mockImplementation((column, id) => ({
    maybeSingle: async () => ({
      data: column === "id" && id === 1
        ? { id: 1, role: state.role, email: "admin@example.com", display_name: "旧管理者名", auth_id: "oauth:admin" }
        : null,
      error: null,
    }),
  }));
  state.signedIn = true; state.appUserId = 1; state.role = "admin";
  state.stats.mockReset().mockResolvedValue({ totalUsers: null, totalAdmins: null, totalSpots: 0, totalEvents: 4 });
  state.users.mockReset().mockResolvedValue([]);
});

describe("管理ダッシュボードの認可と表示", () => {
  it("未認証では集計を取得しない", async () => {
    state.signedIn = false;
    await expect(StudioPage()).rejects.toThrow("not-found");
    await expect(StudioWorkspaceLayout({ children: "管理領域" })).rejects.toThrow("denied");
    expect(state.eq).not.toHaveBeenCalled();
    expect(state.stats).not.toHaveBeenCalled();
    expect(state.users).not.toHaveBeenCalled();
  });
  it("同じ認証元で再登録した管理者の権限を旧セッションに与えない", async () => {
    state.appUserId = 2;
    await expect(StudioPage()).rejects.toThrow("denied");
    expect(state.stats).not.toHaveBeenCalled();
    expect(state.users).not.toHaveBeenCalled();
  });
  it("旧セッションでは再登録後のワークスペースを開けない", async () => {
    state.appUserId = 2;
    await expect(StudioWorkspaceLayout({ children: "管理領域" })).rejects.toThrow("denied");
  });
  it.each([
    { name: "DB障害", data: null, error: { message: "private error" } },
    { name: "別人の管理者による番号再利用", data: { id: 1, auth_id: "oauth:other", role: "admin" }, error: null },
  ])("$name では管理画面とワークスペースを開けない", async ({ data, error }) => {
    state.eq.mockReturnValue({ maybeSingle: async () => ({ data, error }) });
    await expect(StudioPage()).rejects.toThrow("denied");
    await expect(StudioWorkspaceLayout({ children: "管理領域" })).rejects.toThrow("denied");
    expect(state.stats).not.toHaveBeenCalled();
    expect(state.users).not.toHaveBeenCalled();
  });
  it("再ログインした本人は新しい管理者権限でワークスペースを開ける", async () => {
    render(await StudioWorkspaceLayout({ children: "管理領域" }));
    expect(screen.getByText("管理領域")).toBeVisible();
  });
  it("JWTがadminでもDBで降格済みなら集計を取得しない", async () => {
    state.role = "user";
    await expect(StudioWorkspaceLayout({ children: "管理領域" })).rejects.toThrow("denied");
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

for (const { name, page, list, detail } of [
  { name: "events", page: StudioEventsPage, list: reads.fetchAdminEventsPage, detail: reads.fetchAdminEventById },
  { name: "spots", page: StudioSpotsPage, list: reads.fetchAdminSpotsPage, detail: reads.fetchAdminSpotById },
]) describe(`/studio/${name} 単独での認可`, () => {
  const props = { searchParams: Promise.resolve({ page: "2", edit: "7" }) };
  beforeEach(() => {
    for (const read of Object.values(reads)) read.mockReset();
    list.mockResolvedValue({ items: [], total: 0, page: 2, pageSize: 20, hasNext: false });
    detail.mockResolvedValue({ id: 7 });
  });

  it.each(["未ログイン", "降格済み", "再登録前のCookie", "DB障害"])("%s では一覧も編集対象も読まない", async reason => {
    if (reason === "未ログイン") state.signedIn = false;
    if (reason === "降格済み") state.role = "user";
    if (reason === "再登録前のCookie") state.appUserId = 2;
    if (reason === "DB障害") state.eq.mockReturnValue({ maybeSingle: async () => ({ data: null, error: { message: "DB error" } }) });
    await expect.soft(page(props)).rejects.toThrow("denied");
    for (const read of Object.values(reads)) expect.soft(read).not.toHaveBeenCalled();
  });

  it("DBで管理者本人と確認できてから一覧と編集対象を取得する", async () => {
    const owner = Promise.withResolvers<unknown>();
    state.eq.mockReturnValue({ maybeSingle: () => owner.promise });
    const result = page(props);
    await vi.waitFor(() => expect(state.eq).toHaveBeenCalledWith("id", 1));
    for (const read of Object.values(reads)) expect(read).not.toHaveBeenCalled();
    owner.resolve({ data: { id: 1, auth_id: "oauth:admin", role: "admin" }, error: null });
    await expect(result).resolves.toBeDefined();
    expect(list).toHaveBeenCalledWith(2, 20);
    expect(detail).toHaveBeenCalledWith(7);
  });
});
