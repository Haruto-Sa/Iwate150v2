import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextAuthConfig } from "next-auth";
import { NextRequest } from "next/server";
import { accountSubject, browserSessionId } from "@/lib/browserSessionId";

type AuthSetup = Parameters<typeof import("next-auth").default>[0];
const captured = vi.hoisted(() => ({ setup: null as AuthSetup | null, config: null as NextAuthConfig | null, sync: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ default: (setup: AuthSetup) => { captured.setup = setup; return {}; } }));
vi.mock("@/lib/authServer", () => ({ syncAppUserFromIdentity: captured.sync }));
import "@/auth";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", "test-only-session-secret");
  vi.stubEnv("NEXTAUTH_SECRET", undefined);
  if (typeof captured.setup !== "function") throw new Error("公開とサーバーのセッションが区別されていません");
  captured.config = await captured.setup(undefined);
  captured.sync.mockReset();
  captured.sync.mockResolvedValue({ id: 9, display_name: "Traveler", role: "user" });
});

/**
 * Auth.js callbackをOAuthログインの形で呼ぶ。
 * @param subject - ログインごとの初期UUID @param provider - OAuth provider
 * @returns 更新JWT
 * @example login("random-1", "google");
 */
async function login(subject: string, provider: "google" | "github") {
  const jwt = captured.config!.callbacks!.jwt!;
  return jwt({ token: { sub: subject }, user: { id: subject }, account: { provider, providerAccountId: "123", type: "oauth" }, trigger: "signIn" });
}

/** @param identity - OAuth識別子 @param appUserId - 利用者行 @returns テスト鍵で独立に計算した識別子 @example expectedSubject("oauth:google:123", 9); */
function expectedSubject(identity: string, appUserId: number) {
  return createHmac("sha256", "test-only-session-secret")
    .update(`iwate150:account-session:v1\0${appUserId}\0${identity}`).digest("base64url");
}
const subject = expectedSubject("oauth:google:123", 9);

describe("OAuth identity", () => {
  it("同期できないログインを拒否する", async () => {
    captured.sync.mockResolvedValue(null);
    await expect(login("random", "google")).rejects.toThrow();
  });

  it.each([undefined, null, 0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1, "9"])("不正な同期先ID %j でサインインしない", async id => {
    captured.sync.mockResolvedValue({ id, role: "super_admin" });
    await expect(login("random", "google")).rejects.toThrow();
  });

  it.each([
    { sub: "oauth:google:123" }, { sub: subject }, { appUserId: 9 },
    { sub: "oauth:google:123", appUserId: 9 }, { sub: subject, appUserId: 0 },
    { sub: subject, appUserId: -1 }, { sub: subject, appUserId: 1.5 },
    { sub: subject, appUserId: Number.MAX_SAFE_INTEGER + 1 },
  ])("期限内でも旧形式・不正なCookieを更新しない %#", async claims => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const jwt = captured.config!.callbacks!.jwt!;
    expect(await jwt({ token: { ...claims, exp }, account: null, user: {} })).toBeNull();
    expect(await jwt({
      token: { ...claims, exp }, account: null, user: {}, trigger: "update",
      session: { user: { id: subject, appUserId: 9, role: "super_admin" } },
    })).toBeNull();
    expect(captured.sync).not.toHaveBeenCalled();
  });

  it("同一OAuthアカウントの再ログインで同じDBキーになる", async () => {
    const first = await login("random-1", "google");
    const second = await login("random-2", "google");
    expect(first).toEqual({ sub: subject, appUserId: 9, role: "user" });
    expect(first?.sub).toBe(second?.sub);
    expect(captured.sync).toHaveBeenLastCalledWith(expect.objectContaining({ identityId: "oauth:google:123" }));
  });
  it("同じproviderAccountIdでも異なるproviderを統合しない", async () => {
    expect((await login("random-1", "google"))?.sub).not.toBe((await login("random-2", "github"))?.sub);
  });
  it("削除後に同じ秒で同じOAuthから再登録してもJWTと公開識別子が変わる", async () => {
    const setup = captured.setup;
    if (typeof setup !== "function") throw new Error("リクエスト別の設定が必要です");
    const config = await setup(new NextRequest("https://app.test/api/auth/session"));
    const callback = config.callbacks!.session!;
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const deadline = Math.floor(Date.now() / 1000) + 3600;
    const expires = new Date(deadline * 1000).toISOString();
    const ids: Array<string | undefined> = [];
    for (const appUserId of [9, 10]) {
      captured.sync.mockResolvedValueOnce({ id: appUserId, role: "super_admin" });
      const token = await login("same", "google");
      const sub = expectedSubject("oauth:google:123", appUserId);
      expect(token).toEqual({ sub, appUserId, role: "super_admin" });
      const result = await callback({
        session: { expires }, token: { ...token, sessionDeadline: deadline },
      } as unknown as Parameters<typeof callback>[0]);
      expect(result).toEqual({ expires, user: { id: browserSessionId(sub, expires), role: "super_admin" } });
      ids.push(result.user?.id);
    }
    expect(ids[0]).not.toBe(ids[1]);
    expect(captured.sync.mock.calls).toEqual([[{ identityId: "oauth:google:123" }], [{ identityId: "oauth:google:123" }]]);
  });

  it("クライアントのsession updateでidentityとroleを上書きしない", async () => {
    const token = await captured.config!.callbacks!.jwt!({
      token: { sub: subject, appUserId: 9, role: "user" }, user: { id: "attacker" }, account: null,
      trigger: "update", session: { sub: "other", appUserId: 10, user: { id: "other", appUserId: 10, role: "super_admin" } },
    });
    expect(token?.sub).toBe(subject);
    expect(token?.appUserId).toBe(9);
    expect(token?.role).toBe("user");
    expect(captured.sync).not.toHaveBeenCalled();
  });
});

describe("プロフィール最小化", () => {
  it("OAuthプロフィールをDB同期へ渡さず、既存JWTからも削除する", async () => {
    const token = await captured.config!.callbacks!.jwt!({
      token: { sub: "oauth:google:123", email: "old@example.com", name: "Old Name", picture: "https://example.com/photo", displayName: "Old Name" },
      user: { id: "123", email: "new@example.com", name: "New Name", image: "https://example.com/new" },
      account: { provider: "google", providerAccountId: "123", type: "oauth" }, trigger: "signIn",
    });
    expect(captured.sync).toHaveBeenCalledWith({ identityId: "oauth:google:123" });
    expect(token).toEqual({ sub: subject, appUserId: 9, role: "user" });
  });

  it("未定義のロールを管理権限にしない", async () => {
    const callback = captured.config!.callbacks!.session!;
    const result = await callback({
      session: { expires: "2030-01-01", user: { role: "super_admin" } },
      token: { sub: subject, appUserId: 9, role: "unknown" },
    } as unknown as Parameters<typeof callback>[0]);
    expect(result.user).toEqual({ id: subject, appUserId: 9, role: "user" });
  });

  it("サーバーセッションには照合値・利用者行ID・ロールだけを渡す", async () => {
    const callback = captured.config!.callbacks!.session!;
    const result = await callback({
      session: { user: { id: "123", email: "test@example.com", name: "Name", image: "https://example.com/photo" }, expires: "2030-01-01" },
      token: { sub: subject, appUserId: 9, role: "user" },
    } as unknown as Parameters<typeof callback>[0]);
    expect(result.user).toEqual({ id: subject, appUserId: 9, role: "user" });
  });
});

describe("通常のセッション確認", () => {
  it("既存Cookieの読み取りではDB同期せず、プロフィールだけ除く", async () => {
    const token = await captured.config!.callbacks!.jwt!({
      token: { sub: expectedSubject("oauth:github:123", 9), appUserId: 9, role: "admin", email: "old@example.com", name: "Old", picture: "photo", displayName: "Old" },
      user: { id: "ignored" }, account: null,
    });
    expect(token).toEqual({ sub: expectedSubject("oauth:github:123", 9), appUserId: 9, role: "admin" });
    expect(captured.sync).not.toHaveBeenCalled();
  });

  it("OAuth callbackでないuser.idから本人IDや行を作らない", async () => {
    const token = await captured.config!.callbacks!.jwt!({ token: {}, user: { id: "unverified" }, account: null });
    expect(token).toBeNull();
    expect(captured.sync).not.toHaveBeenCalled();
  });

  it("同期先に行がなくてもCookie更新で再作成せず、再ログイン時だけ同期する", async () => {
    captured.sync.mockResolvedValue(null);
    const jwt = captured.config!.callbacks!.jwt!;
    const existing = { sub: subject, appUserId: 9, role: "user" } as const;
    await jwt({ token: { ...existing }, user: { id: "123" }, account: null });
    await jwt({ token: { ...existing }, user: { id: "123" }, account: null, trigger: "update", session: {} });
    expect(captured.sync).not.toHaveBeenCalled();
    await expect(login("new-id", "google")).rejects.toThrow();
    expect(captured.sync).toHaveBeenCalledTimes(1);
  });
});

describe("OAuthセッションの有効期限", () => {
  it("再発行されたJWTでも初回の有効期限を過ぎると無効にする", async () => {
    const jwt = captured.config!.callbacks!.jwt!;
    const now = Math.floor(Date.now() / 1000);
    const original = { sub: subject, appUserId: 9, role: "user", exp: now + 3600 } as const;
    const first = await jwt({ token: { ...original }, account: null, user: {} });
    const refreshed = await jwt({
      token: { ...first, exp: now + 86400 }, account: null, user: {}, trigger: "update",
      session: { exp: now + 86400, sessionDeadline: now + 86400 },
    });
    const callback = captured.config!.callbacks!.session!;
    const result = await callback({
      session: { expires: new Date((now + 86400) * 1000).toISOString() }, token: refreshed,
    } as unknown as Parameters<typeof callback>[0]);
    expect(result.expires).toBe(new Date(original.exp * 1000).toISOString());
    const clock = vi.spyOn(Date, "now").mockReturnValue(original.exp * 1000);
    try {
      expect(await jwt({ token: { ...refreshed, exp: now + 86400 }, account: null, user: {} })).toBeNull();
    } finally {
      clock.mockRestore();
    }
    expect(captured.sync).not.toHaveBeenCalled();
  });

  it("旧Cookieも既存の期限以降は更新しない", async () => {
    const exp = Math.floor(Date.now() / 1000) - 1;
    expect(await captured.config!.callbacks!.jwt!({
      token: { sub: "oauth:github:123", exp }, account: null, user: {},
    })).toBeNull();
  });
});

describe("ブラウザーとサーバーの本人識別子", () => {
  it("公開GETと更新POSTは初回の期限で同じ照合値を返し、サーバーだけに利用者行IDを渡す", async () => {
    const setup = captured.setup;
    if (typeof setup !== "function") throw new Error("リクエスト別の設定が必要です");
    const identity = subject;
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const expires = new Date(exp * 1000).toISOString();
    const id = createHmac("sha256", "test-only-session-secret")
      .update(`iwate150:browser-session:v1\0${expires}\0${identity}`).digest("base64url");
    expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const get = await setup(new NextRequest("https://app.test/api/auth/session"));
    const post = await setup(new NextRequest("https://app.test/api/auth/session", { method: "POST" }));
    const initial = await get.callbacks!.jwt!({ token: { sub: identity, appUserId: 9, exp, role: "admin" }, account: null, user: {} });
    const renewed = await post.callbacks!.jwt!({
      token: { ...initial, exp: exp + 3600 }, account: null, user: {}, trigger: "update",
      session: { user: { id: "other" }, sessionDeadline: exp + 3600 },
    });
    for (const [config, token, expected] of [[get, initial, id], [post, renewed, id], [captured.config!, renewed, identity]] as const) {
      const callback = config.callbacks!.session!;
      const result = await callback({
        session: { user: { id: identity, name: "Test", email: "a@example.test" }, expires: new Date((exp + 3600) * 1000).toISOString() },
        token,
      } as unknown as Parameters<typeof callback>[0]);
      expect(result).toEqual({ expires, user: { id: expected, role: "admin", ...(config === captured.config && { appUserId: 9 }) } });
    }
    expect(captured.sync).not.toHaveBeenCalled();
  });

  it("照合値は本人・期限・秘密値ごとに異なり、秘密値がなければ生成しない", () => {
    const identity = "oauth:google:123";
    const expires = "2099-01-01T00:00:00.000Z";
    const id = browserSessionId(identity, expires);
    expect(accountSubject(identity, 9)).toBe(subject);
    expect(browserSessionId("oauth:github:123", expires)).not.toBe(id);
    expect(browserSessionId(identity, "2099-01-02T00:00:00.000Z")).not.toBe(id);
    vi.stubEnv("NEXTAUTH_SECRET", "backup-test-secret");
    expect(browserSessionId(identity, expires)).toBe(id);
    vi.stubEnv("AUTH_SECRET", undefined);
    expect(accountSubject(identity, 9)).not.toBe(subject);
    expect(browserSessionId(identity, expires)).not.toBe(id);
    vi.stubEnv("NEXTAUTH_SECRET", "test-only-session-secret");
    expect(accountSubject(identity, 9)).toBe(subject);
    expect(browserSessionId(identity, expires)).toBe(id);
    vi.stubEnv("NEXTAUTH_SECRET", undefined);
    expect(() => browserSessionId(identity, expires)).toThrow();
    expect(() => accountSubject(identity, 9)).toThrow();
  });
});
