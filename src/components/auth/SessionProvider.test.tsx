import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionProvider, useAuthSession } from "./SessionProvider";

const session = vi.hoisted(() => ({
  status: "authenticated",
  data: { user: { id: "A", name: "利用者A" }, expires: "" as string | undefined },
  update: vi.fn(),
}));
vi.mock("next-auth/react", () => ({
  SessionProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => session,
  signIn: vi.fn(),
  signOut: vi.fn(),
}));

const now = Date.parse("2026-12-27T12:00:00Z");
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  session.status = "authenticated";
  session.data = { user: { id: "A", name: "利用者A" }, expires: new Date(now + 1000).toISOString() };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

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
