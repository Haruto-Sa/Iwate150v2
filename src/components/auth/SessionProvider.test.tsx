import { act, cleanup, fireEvent, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionProvider, useAuthSession } from "./SessionProvider";

const session = vi.hoisted(() => ({
  status: "authenticated",
  data: { user: { id: "A", name: "利用者A" }, expires: "" as string | undefined },
  update: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("next-auth/react", () => ({
  SessionProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => session,
  signIn: vi.fn(),
  signOut: session.signOut,
}));

const now = Date.parse("2026-12-27T12:00:00Z");
beforeEach(() => {
  session.signOut.mockReset().mockResolvedValue({ url: "/" });
  session.update.mockReset();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  session.status = "authenticated";
  session.data = { user: { id: "A", name: "利用者A" }, expires: new Date(now + 1000).toISOString() };
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("開いたままの画面からセッション期限ちょうどに本人情報を取り除く", () => {
  const { result } = renderHook(useAuthSession, { wrapper: SessionProvider });
  act(() => vi.advanceTimersByTime(999));
  expect(result.current).toMatchObject({ status: "authenticated", user: { id: "A" } });
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toMatchObject({ status: "unauthenticated", user: null });
});

it.each([undefined, "invalid", new Date(now).toISOString()])("期限が無効または満了済みなら初回から本人情報を公開しない (%s)", expires => {
  session.data.expires = expires;
  const { result } = renderHook(useAuthSession, { wrapper: SessionProvider });
  expect(result.current).toMatchObject({ status: "unauthenticated", user: null });
});

it.each(["pageshow", "visibilitychange"])("タイマー休止中に過ぎた期限を%sで再確認する", event => {
  const { result } = renderHook(useAuthSession, { wrapper: SessionProvider });
  expect(result.current.user?.id).toBe("A");
  vi.setSystemTime(now + 2000);
  const target = event === "pageshow" ? window : document;
  act(() => { target.dispatchEvent(new Event(event)); });
  expect(result.current).toMatchObject({ status: "unauthenticated", user: null });
});

it("切り替え中の旧ユーザーを隠し、新しいユーザーと延長した期限をそれぞれ反映する", () => {
  const { result, rerender } = renderHook(useAuthSession, { wrapper: SessionProvider });
  expect(result.current.user?.id).toBe("A");
  session.status = "loading";
  rerender();
  expect(result.current).toMatchObject({ status: "loading", user: null });
  session.status = "unauthenticated";
  rerender();
  expect(result.current).toMatchObject({ status: "unauthenticated", user: null });
  session.status = "authenticated";
  session.data = { user: { id: "B", name: "利用者B" }, expires: new Date(now + 2000).toISOString() };
  rerender();
  act(() => vi.advanceTimersByTime(1000));
  expect(result.current.user?.id).toBe("B");
  session.data = { ...session.data, expires: new Date(now + 3000).toISOString() };
  rerender();
  act(() => vi.advanceTimersByTime(1000));
  expect(result.current.user?.id).toBe("B");
  act(() => vi.advanceTimersByTime(1000));
  expect(result.current).toMatchObject({ status: "unauthenticated", user: null });
});

it("復帰確認が未認証なら古い本人情報を隠し、別タブから同期された新しい利用者を反映する", async () => {
  session.update.mockResolvedValueOnce(null);
  const { result, rerender } = renderHook(useAuthSession, { wrapper: SessionProvider });
  expect(result.current.user?.id).toBe("A");
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  // Auth.js の update は null 応答でも直前の data を保持する。
  rerender();
  expect(result.current).toMatchObject({ status: "unauthenticated", user: null });
  session.data = { user: { id: "B", name: "利用者B" }, expires: new Date(now + 2000).toISOString() };
  rerender();
  expect(result.current).toMatchObject({ status: "authenticated", user: { id: "B", name: "利用者B" } });
});

it("ログアウト中は本人を隠し、二重送信を防ぎ、完了後のno-store GETが200 nullなら成功する", async () => {
  let finish!: () => void;
  session.signOut.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  const verify = vi.fn().mockResolvedValue(Response.json(null));
  vi.stubGlobal("fetch", verify);
  const { result } = renderHook(useAuthSession, { wrapper: SessionProvider });
  const { signOut } = result.current;
  let pending!: Promise<void>;
  act(() => { pending = signOut(); void signOut(); });
  expect(session.signOut).toHaveBeenCalledExactlyOnceWith({ redirect: false });
  expect(verify).not.toHaveBeenCalled();
  expect(result.current.user).toBeNull();
  await act(async () => { finish(); await pending; });
  expect(verify).toHaveBeenCalledExactlyOnceWith("/api/auth/session", expect.objectContaining({ cache: "no-store" }));
  expect(verify.mock.calls[0][1].method ?? "GET").toBe("GET");
  expect(result.current).toMatchObject({ status: "unauthenticated", user: null });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each(["503", "201", "不正JSON", "識別子欠落", "セッション残存", "通信失敗"])("ログアウト確認が%sなら本人を隠して再試行を案内する", async failure => {
  const verify = vi.fn();
  if (failure === "通信失敗") verify.mockRejectedValueOnce(new Error("offline"));
  else if (failure === "不正JSON") verify.mockResolvedValueOnce(new Response("invalid"));
  else if (failure === "識別子欠落") verify.mockResolvedValueOnce(Response.json({ user: {} }));
  else if (failure === "セッション残存") verify.mockResolvedValueOnce(Response.json(session.data));
  else verify.mockResolvedValueOnce(Response.json(null, { status: Number(failure) }));
  vi.stubGlobal("fetch", verify);
  const { result } = renderHook(useAuthSession, { wrapper: SessionProvider });
  await act(async () => { await result.current.signOut(); });
  expect(result.current.user).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("ログアウトを確認できません");
  expect(screen.getByRole("button", { name: "ログアウトを再試行" })).toBeEnabled();
});

it("ログアウトが未確認でも別の利用者に切り替わったら旧利用者の再試行を出さない", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("offline")));
  const { result, rerender } = renderHook(useAuthSession, { wrapper: SessionProvider });
  await act(async () => { await result.current.signOut(); });
  expect(screen.getByRole("button", { name: "ログアウトを再試行" })).toBeVisible();
  session.data = { user: { id: "B", name: "利用者B" }, expires: new Date(now + 2000).toISOString() };
  rerender();
  expect(screen.queryByRole("button", { name: "ログアウトを再試行" })).not.toBeInTheDocument();
  expect(result.current.user?.id).toBe("B");
  expect(session.signOut).toHaveBeenCalledTimes(1);
});

it("ログアウト未確認の同じ利用者が再試行し、未認証を確認できたら警告を解除する", async () => {
  const verify = vi.fn().mockImplementation(async () =>
    Response.json(session.signOut.mock.calls.length > 1 ? null : session.data)
  );
  vi.stubGlobal("fetch", verify);
  const { result } = renderHook(useAuthSession, { wrapper: SessionProvider });
  await act(async () => { await result.current.signOut(); });
  const retry = screen.getByRole("button", { name: "ログアウトを再試行" });
  await act(async () => { fireEvent.click(retry); });
  expect(session.signOut).toHaveBeenCalledTimes(2);
  expect(result.current).toMatchObject({ status: "unauthenticated", user: null });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "ログアウトを再試行" })).not.toBeInTheDocument();
});

it("Auth.jsがまだAを示しても再照会がBなら再試行でBをログアウトさせない", async () => {
  const changed = { user: { id: "B", name: "利用者B" }, expires: new Date(now + 2000).toISOString() };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(changed)));
  const { result } = renderHook(useAuthSession, { wrapper: SessionProvider });
  await act(async () => { await result.current.signOut(); });
  expect(screen.queryByRole("button", { name: "ログアウトを再試行" })).not.toBeInTheDocument();
  expect(result.current.user?.id).not.toBe("A");
  expect(session.signOut).toHaveBeenCalledTimes(1);
});

it.each([null, "B"])("再試行時にセッションが%sに変わっていればログアウトを再送しない", async id => {
  const verify = vi.fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json(id ? { user: { id } } : null));
  vi.stubGlobal("fetch", verify);
  const { result } = renderHook(useAuthSession, { wrapper: SessionProvider });
  await act(async () => { await result.current.signOut(); });
  const retry = screen.getByRole("button", { name: "ログアウトを再試行" });
  await act(async () => { fireEvent.click(retry); });
  expect(verify).toHaveBeenCalledTimes(2);
  expect(verify).toHaveBeenLastCalledWith("/api/auth/session", expect.objectContaining({ cache: "no-store" }));
  expect(session.signOut).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "ログアウトを再試行" })).not.toBeInTheDocument();
  expect(result.current.user).toBeNull();
  if (id) expect(screen.getByRole("alert")).toBeVisible();
  else {
    expect(result.current.status).toBe("unauthenticated");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  }
});
