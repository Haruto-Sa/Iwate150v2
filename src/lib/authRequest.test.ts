import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));
import { handleAuthRequest } from "./authRequest";

beforeEach(() => vi.stubEnv("AUTH_URL", "https://app.example"));
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
/** @param origin - Origin値 @param body - 本文 @returns 認証POST @example post(); */
function post(origin = "https://app.example", body = "csrfToken=test") {
  return new NextRequest("https://internal.example/api/auth/signin/google", { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded", "x-forwarded-host": "evil.example", "x-forwarded-proto": "http" }, body });
}
it.each(["https://evil.example", "null", ""])("不正Origin %s はAuth.jsへ渡さない", async origin => {
  const handler = vi.fn();
  expect((await handleAuthRequest(post(origin), handler)).status).toBe(403);
  expect(handler).not.toHaveBeenCalled();
});
it("本文上限を超える認証POSTを拒否する", async () => {
  const handler = vi.fn();
  expect((await handleAuthRequest(post(undefined, "x".repeat(16385)), handler)).status).toBe(413);
  expect(handler).not.toHaveBeenCalled();
});
it("正規URLへ固定し、CSRF本文を改変せずAuth.jsへ渡す", async () => {
  const handler = vi.fn(async (request: NextRequest) => {
    expect(request.url).toBe("https://app.example/api/auth/signin/google");
    expect(request.headers.get("x-forwarded-host")).toBeNull();
    expect(await request.text()).toBe("csrfToken=test");
    return new Response("ok");
  });
  const response = await handleAuthRequest(post(), handler);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
});
it("外部OAuthからのGET callbackはOriginなしで通す", async () => {
  const handler = vi.fn(async () => new Response("callback"));
  expect((await handleAuthRequest(new NextRequest("https://app.example/api/auth/callback/google?state=test"), handler)).status).toBe(200);
  expect(handler).toHaveBeenCalledOnce();
});
it("不正設定では認証ハンドラーを呼ばない", async () => {
  vi.stubEnv("AUTH_URL", "broken");
  const handler = vi.fn();
  expect((await handleAuthRequest(post(), handler)).status).toBe(503);
  expect(handler).not.toHaveBeenCalled();
});
it("終わらない認証本文を5秒で取消す", async () => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  const request = { url: "https://app.example/api/auth/signin/google", method: "POST", headers: new Headers({origin: "https://app.example", "content-type": "application/json"}), body: new ReadableStream({ cancel }) } as NextRequest;
  const handler = vi.fn();
  const result = handleAuthRequest(request, handler);
  await vi.advanceTimersByTimeAsync(5000);
  expect((await result).status).toBe(408);
  expect(cancel).toHaveBeenCalledOnce();
  expect(handler).not.toHaveBeenCalled();
});
