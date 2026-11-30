import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authRedirect, getAuthOrigin, safeLoginPath } from "./authOrigin";

beforeEach(() => {
  for (const key of ["AUTH_URL", "NEXTAUTH_URL", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "VERCEL_PROJECT_PRODUCTION_URL"]) vi.stubEnv(key, undefined);
  vi.stubEnv("NODE_ENV", "production");
});
afterEach(() => vi.unstubAllEnvs());

describe("認証の信頼境界", () => {
  it("Productionで設定なしのHostを信用しない", () => {
    expect(() => getAuthOrigin("https://attacker.example/api/auth")).toThrow();
  });
  it.each(["", "not-url", "http://trusted.example", "https://user:pass@trusted.example", "https://trusted.example?x=1", "https://trusted.example#x", "https://trusted.example/unexpected"])("不正設定 %s を拒否する", value => {
    vi.stubEnv("AUTH_URL", value);
    vi.stubEnv("NEXTAUTH_URL", "https://fallback.example");
    expect(() => getAuthOrigin("https://attacker.example/api/auth")).toThrow();
  });
  it("ローカルの本番ビルド検証に限り明示したloopback HTTPを許す", () => {
    vi.stubEnv("AUTH_URL", "http://127.0.0.1:3000");
    expect(getAuthOrigin("https://attacker.example")).toBe("http://127.0.0.1:3000");
  });
  it("Auth.jsと同じ設定の優先順位・旧URLを維持する", () => {
    vi.stubEnv("NEXTAUTH_URL", "https://legacy.example/api/auth");
    expect(getAuthOrigin("https://attacker.example")).toBe("https://legacy.example");
    vi.stubEnv("AUTH_URL", "https://primary.example");
    expect(getAuthOrigin("https://attacker.example")).toBe("https://primary.example");
  });
  it("Vercelの信頼した実行環境から正規URLを得る", () => {
    vi.stubEnv("VERCEL", "1"); vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "app.example");
    expect(getAuthOrigin("https://attacker.example")).toBe("https://app.example");
  });
  it("開発環境はクエリ付きlocalhostを利用できる", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(getAuthOrigin("http://localhost:3000/api/me/stamps?offset=0")).toBe("http://localhost:3000");
  });
  it.each(["https://evil.example", "//evil.example", "\\\\evil.example", "javascript:alert(1)", "data:text/html,x", "https://app.example.evil.example", "https://name:pass@app.example"])('外部遷移 %s を拒否する', target => {
    expect(authRedirect(target, "https://app.example")).toBe("https://app.example/");
  });
  it("同一サイトへの遷移は維持する", () => {
    expect(authRedirect("/favorites?x=1", "https://app.example")).toBe("https://app.example/favorites?x=1");
  });
});

it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/\nevil.example", "javascript:alert(1)"])("ログイン画面の外部next %s を拒否", value => {
  expect(safeLoginPath(value)).toBe("/");
});
it("ログイン画面のサイト内nextを維持", () => { expect(safeLoginPath("/stamps?x=1")).toBe("/stamps?x=1"); });
