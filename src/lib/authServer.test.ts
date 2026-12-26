import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ from: vi.fn(), select: vi.fn(), maybeSingle: vi.fn(), single: vi.fn(), insert: vi.fn(), update: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: db.from }) }));
import { fetchAppUserByIdentity, syncAppUserFromIdentity } from "./authServer";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only");
  const query = { select: db.select, eq: vi.fn(), maybeSingle: db.maybeSingle, single: db.single, insert: db.insert, update: db.update };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  db.from.mockReturnValue(query);
  db.insert.mockReturnValue(query);
  db.update.mockReturnValue(query);
});

afterEach(() => vi.unstubAllEnvs());

it("管理認可はIDと権限だけを取得する", async () => {
  db.maybeSingle.mockResolvedValueOnce({ data: { id: 3, role: "admin", email: "old@example.com", auth_id: "oauth:google:123" }, error: null });
  expect(await fetchAppUserByIdentity("oauth:google:123")).toEqual({ id: 3, role: "admin" });
  expect(db.select.mock.calls).toEqual([["id,role"]]);
});

describe("プロフィールを保存しないユーザー同期", () => {
  it("検索失敗時は未登録と見なさず書き込まない", async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: "lookup failed" } });
    db.single.mockResolvedValue({ data: { id: 3, role: "user" }, error: null });
    const result = await syncAppUserFromIdentity({ identityId: "oauth:google:123" });
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });

  it("削除済みプロフィールは書き込まず毎回DBの現在の権限を返す", async () => {
    const existing = { id: 1, role: "admin", email: null, display_name: "Traveler" };
    db.single.mockResolvedValue({ data: existing, error: null });
    db.maybeSingle.mockResolvedValueOnce({ data: existing, error: null })
      .mockResolvedValueOnce({ data: { ...existing, role: "user" }, error: null });
    expect(await syncAppUserFromIdentity({ identityId: "oauth:google:123" })).toEqual({ id: 1, role: "admin" });
    expect(db.update).not.toHaveBeenCalled();
    expect(await syncAppUserFromIdentity({ identityId: "oauth:google:123" })).toEqual({ id: 1, role: "user" });
    expect(db.maybeSingle).toHaveBeenCalledTimes(2);
    expect(db.select.mock.calls).toEqual([["id,role,email,display_name"], ["id,role,email,display_name"]]);
    expect(db.update).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
  });

  it.each([
    { email: "old@example.com", display_name: "Traveler" },
    { email: null, display_name: "Old Name" },
  ])("一方のプロフィールだけが残っていても削除する: %j", async (profile) => {
    const existing = { id: 1, role: "user", ...profile };
    db.maybeSingle.mockResolvedValue({ data: existing, error: null });
    db.single.mockResolvedValue({ data: { ...existing, email: null, display_name: "Traveler" }, error: null });
    await syncAppUserFromIdentity({ identityId: "oauth:google:123" });
    expect(db.update).toHaveBeenCalledWith({ email: null, display_name: "Traveler" });
  });

  it("新規登録では識別子・固定表示名・一般ロールだけを保存する", async () => {
    db.maybeSingle.mockResolvedValue({ data: null, error: null });
    db.single.mockResolvedValue({ data: { id: 1, role: "user" }, error: null });
    expect(await syncAppUserFromIdentity({ identityId: "oauth:google:123" })).toEqual({ id: 1, role: "user" });
    expect(db.select.mock.calls).toEqual([["id,role,email,display_name"], ["id,role"]]);
    expect(db.insert).toHaveBeenCalledWith({ auth_id: "oauth:google:123", email: null, display_name: "Traveler", role: "user" });
  });

  it("初回ログインが競合した場合も再取得はIDと権限に限定する", async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: { id: 3, role: "user" }, error: null });
    db.single.mockResolvedValueOnce({ data: null, error: { code: "23505" } });
    expect(await syncAppUserFromIdentity({ identityId: "oauth:google:123" })).toEqual({ id: 3, role: "user" });
    expect(db.insert).toHaveBeenCalledOnce();
    expect(db.select.mock.calls).toEqual([["id,role,email,display_name"], ["id,role"], ["id,role"]]);
  });

  it("既存管理者の権限・IDを変更せずプロフィールを消去する", async () => {
    const existing = { id: 1, role: "super_admin", email: "old@example.com", display_name: "Old Name" };
    db.maybeSingle.mockResolvedValue({ data: existing, error: null });
    db.single.mockResolvedValue({ data: { ...existing, email: null, display_name: "Traveler" }, error: null });
    const result = await syncAppUserFromIdentity({ identityId: "oauth:google:123" });
    expect(db.update).toHaveBeenCalledWith({ email: null, display_name: "Traveler" });
    expect(result).toEqual({ id: 1, role: "super_admin" });
    expect(db.select.mock.calls).toEqual([["id,role,email,display_name"], ["id,role"]]);
    expect(db.insert).not.toHaveBeenCalled();
  });
});
