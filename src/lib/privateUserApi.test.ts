import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accountSubject, browserSessionId } from "./browserSessionId";
const expires = "2099-01-01T00:00:00.000Z";
vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ appUserId: 1, expires: "", identity: "oauth:google:A" as string | null, unavailable: false, failure: false, nullRows: false }));
vi.mock("@/auth", () => ({ auth: async () => state.identity ? { user: { id: accountSubject(state.identity, state.appUserId), appUserId: state.appUserId, role: "user" }, expires: state.expires } : null }));
const records: Record<string, Record<string, unknown>[]> = {
  users: [{ id: 1, auth_id: "oauth:google:A", role: "user" }, { id: 2, auth_id: "oauth:google:B", role: "user" }],
  favorites: [], stamps: [], municipal_stamps: [],
};
const beforeUserDelete = vi.fn();
/**
 * 所有者条件を実際に評価するインメモリDB。実RLS検証の代替ではない。
 * @param table - テーブル名 @returns Supabase風query
 * @example query("favorites");
 */
function query(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  let deletion = false;
  let fields: string[] = [];
  /** @param row - DB行 @returns selectで指定された列のみ @example project({ spot_id: 1 }); */
  function project(row: Record<string, unknown>) {
    return Object.fromEntries(fields.map(key => [key, row[key]]));
  }
  const builder = {
    select: (columns: string) => { fields = columns.split(","); return builder; },
    eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return builder; },
    in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return builder; },
    order: () => builder,
    limit: () => builder,
    range: async (start: number, end: number) => ({ data: state.nullRows ? null : records[table].filter((row) => filters.every((filter) => filter(row))).slice(start, end + 1).map(project), error: state.failure ? {} : null }),
    maybeSingle: async () => {
      const row = records[table].find(row => filters.every(filter => filter(row)));
      return { data: row ? project(row) : null, error: state.failure ? {} : null };
    },
    delete: () => { deletion = true; return builder; },
    upsert: async (rows: Record<string, unknown>[]) => {
      if (state.failure) return { error: { code: "failure" } };
      for (const row of rows) {
        if (!records[table].some((existing) => existing.user_id === row.user_id && existing.spot_id === row.spot_id)) records[table].push({ id: records[table].length + 1, ...row });
      }
      return { error: null };
    },
    then: (resolve: (result: unknown) => unknown) => {
      if (deletion && table === "users") beforeUserDelete();
      const matching = records[table].filter((row) => filters.every((filter) => filter(row)));
      if (deletion && !state.failure) {
        records[table] = records[table].filter((row) => !matching.includes(row));
        // schema.sqlの連鎖削除をモデル化する。実DB制約の検証ではない。
        if (table === "users") {
          for (const child of ["stamps", "favorites", "municipal_stamps"]) {
            records[child] = records[child].filter((row) => !matching.some((owner) => owner.id === row.user_id));
          }
        }
      }
      return Promise.resolve(resolve({ data: state.nullRows ? null : matching.map(project), error: state.failure ? {} : null }));
    },
  };
  return builder;
}
vi.mock("@/lib/authServer", () => ({ getServerAdminClient: () => state.unavailable ? null : { from: query } }));
import { GET, PUT, POST, DELETE } from "@/app/api/me/favorites/route";
import { GET as getImportOwner } from "@/app/api/me/favorites/import-owner/route";
import { GET as getStamps, POST as postStamp } from "@/app/api/me/stamps/route";
import { GET as getMunicipalStamps, POST as postMunicipalStamp, DELETE as deleteMunicipalStamp } from "@/app/api/me/municipal-stamps/route";
import { DELETE as deleteOwnData } from "@/app/api/me/route";

/** @param method - HTTP method @param body - 本文 @param origin - 送信元 @returns request @example request("PUT", {spotId: 3}); */
function request(method = "GET", body?: unknown, origin = "https://app.test"): Request {
  return new Request("https://app.test/api/me/favorites", { method,
    headers: { origin, "content-type": "application/json", "x-session-user": state.identity ? browserSessionId(accountSubject(state.identity, state.appUserId), expires) : "" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

beforeEach(() => {
  beforeUserDelete.mockReset();
  state.appUserId = 1;
  vi.stubEnv("AUTH_SECRET", "synthetic-test-only-secret");
  vi.stubEnv("NEXTAUTH_SECRET", undefined);
  vi.stubEnv("AUTH_URL", undefined);
  vi.stubEnv("NEXTAUTH_URL", undefined);
  state.expires = expires;
  state.identity = "oauth:google:A"; state.unavailable = false; state.failure = false; state.nullRows = false;
  records.users = [{ id: 1, auth_id: "oauth:google:A", role: "user" }, { id: 2, auth_id: "oauth:google:B", role: "user" }];
  records.favorites = [{ id: 1, user_id: 1, spot_id: 10 }, { id: 2, user_id: 2, spot_id: 20 }];
  records.stamps = [{ id: 1, user_id: 2, spot_id: 20 }];
  records.municipal_stamps = [1, 2].map(user_id => ({
    id: user_id, user_id, municipality_code: "03201", collected_on: "2026-12-27",
    approximate_lat: 39.701, approximate_lng: 141.154,
  }));
});

describe("本人の保存データを全削除", () => {
  it("削除本文のサイズ超過とタイムアウトで記録を変更しない", async () => {
    expect((await deleteOwnData(request("DELETE", { confirmation: "x".repeat(8192) }))).status).toBe(413);
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      const stalled = {
        url: "https://app.test/api/me", method: "DELETE",
        headers: new Headers({ origin: "https://app.test", "content-type": "application/json", "x-session-user": browserSessionId(accountSubject("oauth:google:A", 1), expires) }),
        body: new ReadableStream<Uint8Array>({ cancel }),
      } as Request;
      const response = deleteOwnData(stalled);
      await vi.advanceTimersByTimeAsync(5000);
      expect((await response).status).toBe(408);
      expect(cancel).toHaveBeenCalledOnce();
      expect(records.users).toHaveLength(2);
      expect(records.favorites).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });

  it("NEXTAUTH_URLに合わせた送信元でのみ削除する", async () => {
    vi.stubEnv("NEXTAUTH_URL", "https://trusted.test/api/auth");
    expect((await deleteOwnData(request("DELETE", { confirmation: "delete" }))).status).toBe(403);
    expect(records.users).toHaveLength(2);
    expect((await deleteOwnData(request("DELETE", { confirmation: "delete" }, "https://trusted.test"))).status).toBe(200);
    expect(records.users.map(user => user.auth_id)).toEqual(["oauth:google:B"]);
  });
  it.each(["AUTH_URL", "NEXTAUTH_URL"])("不正な%sでは削除しない", async key => {
    vi.stubEnv(key, "not-a-url");
    expect((await deleteOwnData(request("DELETE", { confirmation: "delete" }))).status).toBe(503);
    expect(records.users).toHaveLength(2);
  });
  it("Aの登録と記録だけを削除し、Bを保持して再送も成功する", async () => {
    records.stamps.push({ id: 2, user_id: 1, spot_id: 30 });
    const otherStamp = records.municipal_stamps[1];
    expect((await (await getMunicipalStamps(request())).json()).items).toHaveLength(1);
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await deleteOwnData(request("DELETE", { confirmation: "delete" }));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
    expect(records.users).toEqual([{ id: 2, auth_id: "oauth:google:B", role: "user" }]);
    expect(records.favorites).toEqual([{ id: 2, user_id: 2, spot_id: 20 }]);
    expect(records.stamps).toEqual([{ id: 1, user_id: 2, spot_id: 20 }]);
    expect(records.municipal_stamps).toEqual([otherStamp]);
    // 再ログイン時の同期で同じ認証IDに新しい登録行ができても、消去済みの記録は戻らない。
    records.users.push({ id: 3, auth_id: "oauth:google:A", role: "user" });
    state.appUserId = 3;
    for (const read of [GET, getStamps, getMunicipalStamps]) {
      const response = await read(request());
      expect(response.status).toBe(200);
      expect((await response.json()).items).toEqual([]);
    }
  });

  it("本人確認から削除実行までに登録が入れ替わっても新しい行を消さない", async () => {
    const replacements = [
      { id: 1, auth_id: "oauth:google:C", role: "user" },
      { id: 3, auth_id: "oauth:google:A", role: "user" },
    ];
    beforeUserDelete.mockImplementationOnce(() => { records.users = structuredClone(replacements); });
    await deleteOwnData(request("DELETE", { confirmation: "delete" }));
    expect(beforeUserDelete).toHaveBeenCalledOnce();
    expect(records.users).toEqual(replacements);
  });

  it("未認証・確認なし・所有者指定・別Origin・利用者変更を拒否する", async () => {
    expect((await deleteOwnData(request("DELETE", {}))).status).toBe(400);
    expect((await deleteOwnData(request("DELETE", { confirmation: "delete", userId: 2 }))).status).toBe(400);
    expect((await deleteOwnData(request("DELETE", { confirmation: "delete" }, "https://evil.test"))).status).toBe(403);
    const oldRequest = request("DELETE", { confirmation: "delete" });
    state.identity = "oauth:google:B";
    state.appUserId = 2;
    expect((await deleteOwnData(oldRequest)).status).toBe(409);
    state.identity = null;
    expect((await deleteOwnData(request("DELETE", { confirmation: "delete" }))).status).toBe(401);
    expect(records.users).toHaveLength(2);
    expect(records.favorites).toHaveLength(2);
  });

  it("DB障害・設定不足で削除成功を返さない", async () => {
    state.failure = true;
    expect((await deleteOwnData(request("DELETE", { confirmation: "delete" }))).status).toBe(503);
    state.failure = false;
    state.unavailable = true;
    expect((await deleteOwnData(request("DELETE", { confirmation: "delete" }))).status).toBe(503);
    expect(records.users).toHaveLength(2);
    expect(records.favorites).toHaveLength(2);
  });

  it("削除済みでもDB障害で行の不在を確認できなければ再送を成功扱いしない", async () => {
    expect((await deleteOwnData(request("DELETE", { confirmation: "delete" }))).status).toBe(200);
    state.failure = true;
    const response = await deleteOwnData(request("DELETE", { confirmation: "delete" }));
    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty("success");
  });

  it("本人確認ヘッダーなしとクエリでの所有者指定を拒否する", async () => {
    const missingIdentity = request("DELETE", { confirmation: "delete" });
    missingIdentity.headers.delete("x-session-user");
    expect((await deleteOwnData(missingIdentity)).status).toBe(409);
    const withQuery = new Request("https://app.test/api/me?userId=2", {
      method: "DELETE", headers: { origin: "https://app.test", "x-session-user": browserSessionId(accountSubject("oauth:google:A", 1), expires), "content-type": "application/json" },
      body: JSON.stringify({ confirmation: "delete" }),
    });
    expect((await deleteOwnData(withQuery)).status).toBe(400);
    expect(records.users).toHaveLength(2);
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("本人API", () => {
  const operations = [
    [GET, "GET", undefined],
    [PUT, "PUT", { spotId: 30 }],
    [POST, "POST", { spotIds: [30] }],
    [DELETE, "DELETE", { spotId: 10 }],
    [getStamps, "GET", undefined],
    [postStamp, "POST", { spotId: 30 }],
    [getMunicipalStamps, "GET", undefined],
    [postMunicipalStamp, "POST", { lat: 39.7, lng: 141.1, accuracy: 10, timestamp: Date.now(), saveLocation: false }],
    [deleteMunicipalStamp, "DELETE", { municipalityCode: "03201" }],
    [deleteOwnData, "DELETE", { confirmation: "delete" }],
  ] as const;

  it("削除前のCookieと画面が揃っても再登録した本人のデータを読み書きできない", async () => {
    expect((await deleteOwnData(request("DELETE", { confirmation: "delete" }))).status).toBe(200);
    records.users.push({ id: 3, auth_id: "oauth:google:A", role: "user" });
    records.favorites.push({ id: 3, user_id: 3, spot_id: 10 });
    records.stamps.push({ id: 3, user_id: 3, spot_id: 10 });
    records.municipal_stamps.push({ ...records.municipal_stamps[0], id: 3, user_id: 3 });
    const before = structuredClone(records);
    for (const [handler, method, body] of operations) {
      const response = await handler(request(method, body));
      expect.soft(response.status, method).toBe(handler === deleteOwnData ? 200 : 503);
      expect.soft(await response.json()).not.toHaveProperty("items");
      expect.soft(records).toEqual(before);
    }
    const response = await getImportOwner(request());
    expect.soft(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty("owner");
  });

  it("再登録したCookieでは同じ期限の旧画面から操作できない", async () => {
    const old = request().headers.get("x-session-user")!;
    records.users[0].id = 3;
    state.appUserId = 3;
    const before = structuredClone(records);
    for (const [handler, method, body] of [...operations, [getImportOwner, "GET", undefined]] as const) {
      const req = request(method, body);
      req.headers.set("x-session-user", old);
      expect.soft((await handler(req)).status, method).toBe(409);
    }
    expect(records).toEqual(before);
  });

  it("登録番号が別人に割り当てられた場合は取り込みキーを含む全操作を拒否する", async () => {
    records.users[0].auth_id = "oauth:google:C";
    const before = structuredClone(records);
    for (const [handler, method, body] of [...operations, [getImportOwner, "GET", undefined]] as const) {
      const response = await handler(request(method, body));
      expect.soft(response.status, method).toBe(503);
      expect.soft(await response.json()).not.toHaveProperty("owner");
    }
    expect(records).toEqual(before);
  });

  it.each([null, "", "生のID", "別人", "別期限", "旧形式"])("利用者ヘッダーが%jなら本人の全操作を拒否する", async kind => {
    const value = kind === "生のID" ? "oauth:google:A"
      : kind === "旧形式" ? browserSessionId("oauth:google:A", expires)
      : kind === "別人" ? browserSessionId(accountSubject("oauth:google:B", 2), expires)
      : kind === "別期限" ? browserSessionId(accountSubject("oauth:google:A", 1), "2099-01-02T00:00:00.000Z") : kind;
    const before = structuredClone(records);
    for (const [handler, method, body] of [...operations, [getImportOwner, "GET", undefined]] as const) {
      const req = request(method, body);
      if (value === null) req.headers.delete("x-session-user");
      else req.headers.set("x-session-user", value);
      expect.soft((await handler(req)).status, method).toBe(409);
    }
    expect(records).toEqual(before);
  });

  it("お気に入りとスタンプの保存・一覧でspot_id以外の列を返さない", async () => {
    records.favorites[0].created_at = "2026-10-16";
    records.stamps.push({ id: 2, user_id: 1, spot_id: 10, created_at: "2026-10-16" });
    for (const [handler, method, body] of [
      [PUT, "PUT", { spotId: 10 }],
      [POST, "POST", { spotIds: [10] }],
      [postStamp, "POST", { spotId: 10 }],
      [GET, "GET"],
      [getStamps, "GET"],
    ] as const) {
      const response = await handler(request(method, body));
      expect(response.status).toBe(200);
      expect.soft((await response.json()).items).toEqual([{ spot_id: 10 }]);
    }
  });

  it("DBエラーなしでも一覧・保存確認のdataがnullなら503にする", async () => {
    state.nullRows = true;
    for (const [handler, method, body] of operations) {
      if (method === "DELETE" || handler === postMunicipalStamp) continue;
      const response = await handler(request(method, body));
      expect.soft(response.status, method).toBe(503);
      expect.soft(await response.json()).not.toHaveProperty("items");
    }
  });

  it("NEXTAUTH_URLだけでも設定済みoriginからの更新を受理する", async () => {
    vi.stubEnv("NEXTAUTH_URL", "https://trusted.test/api/auth");
    expect((await PUT(request("PUT", { spotId: 30 }, "https://trusted.test"))).status).toBe(200);
    expect(records.favorites).toContainEqual({ id: 3, user_id: 1, spot_id: 30 });
  });
  it("NEXTAUTH_URLがある場合はrequest URLと一致しても別originの更新を拒否する", async () => {
    vi.stubEnv("NEXTAUTH_URL", "https://trusted.test");
    expect((await PUT(request("PUT", { spotId: 30 }))).status).toBe(403);
    expect(records.favorites).toHaveLength(2);
  });
  it("Auth.jsと同じくAUTH_URLをNEXTAUTH_URLより優先する", async () => {
    vi.stubEnv("AUTH_URL", "https://app.test");
    vi.stubEnv("NEXTAUTH_URL", "https://legacy.test");
    expect((await PUT(request("PUT", { spotId: 30 }, "https://legacy.test"))).status).toBe(403);
    expect((await PUT(request("PUT", { spotId: 30 }))).status).toBe(200);
  });
  it.each(["AUTH_URL", "NEXTAUTH_URL"])("不正な%sをrequest URLへフォールバックしない", async key => {
    vi.stubEnv(key, "not-a-url");
    const response = await PUT(request("PUT", { spotId: 30 }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "保存サービスを利用できません。" });
    expect(records.favorites).toHaveLength(2);
  });

  it("全操作で未認証を401にしキャッシュを禁止する", async () => {
    state.identity = null;
    for (const [handler, method] of [[GET, "GET"], [PUT, "PUT"], [POST, "POST"], [DELETE, "DELETE"], [getStamps, "GET"], [postStamp, "POST"]] as const) {
      const response = await handler(request(method));
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
  });
  it("同一APIでもセッションA/Bの一覧を分離する", async () => {
    expect((await (await GET(request())).json()).items.map((row: { spot_id: number }) => row.spot_id)).toEqual([10]);
    state.identity = "oauth:google:B";
    state.appUserId = 2;
    expect((await (await GET(request())).json()).items.map((row: { spot_id: number }) => row.spot_id)).toEqual([20]);
  });
  it("本文とクエリの所有者指定を拒否する", async () => {
    expect((await PUT(request("PUT", { spotId: 20, userId: 2 }))).status).toBe(400);
    expect((await GET(new Request("https://app.test/api/me/favorites?userId=2"))).status).toBe(400);
    expect(records.favorites).toHaveLength(2);
  });
  it("Bのスポットを削除してもBの行を消さず、新規保存はAに紐づく", async () => {
    expect((await DELETE(request("DELETE", { spotId: 20 }))).status).toBe(200);
    expect(records.favorites).toContainEqual({ id: 2, user_id: 2, spot_id: 20 });
    await PUT(request("PUT", { spotId: 20 }));
    expect(records.favorites).toContainEqual({ id: 3, user_id: 1, spot_id: 20 });
  });
  it("CSRFと送信中のユーザー変更を拒否する", async () => {
    expect((await PUT(request("PUT", { spotId: 30 }, "https://evil.test"))).status).toBe(403);
    const oldRequest = request("PUT", { spotId: 30 });
    state.identity = "oauth:google:B";
    state.appUserId = 2;
    expect((await PUT(oldRequest)).status).toBe(409);
    expect(records.favorites).toHaveLength(2);
  });
  it("同期の再送が重複せずDB保存済みIDのみ返る", async () => {
    for (let n = 0; n < 2; n++) {
      const response = await POST(request("POST", { spotIds: [10, 30, 30] }));
      expect((await response.json()).persistedSpotIds).toEqual([10, 30]);
    }
    expect(records.favorites.filter((row) => row.user_id === 1)).toHaveLength(2);
  });
  it("stampでも本人の所有者だけを使い再送は冪等", async () => {
    expect((await (await getStamps(request())).json()).items).toEqual([]);
    await postStamp(request("POST", { spotId: 20 }));
    await postStamp(request("POST", { spotId: 20 }));
    expect(records.stamps.filter((row) => row.user_id === 1)).toHaveLength(1);
    expect(records.stamps.filter((row) => row.user_id === 2)).toHaveLength(1);
  });
  it("DB障害/設定不足は保存成功やモックを返さない", async () => {
    state.failure = true;
    expect((await POST(request("POST", { spotIds: [30] }))).status).toBe(503);
    state.failure = false; state.unavailable = true;
    expect((await getStamps(request())).status).toBe(503);
    expect(records.favorites).toHaveLength(2);
  });
  it("不正ID・多すぎる項目・過大本文を拒否する", async () => {
    expect((await PUT(request("PUT", { spotId: -1 }))).status).toBe(400);
    expect((await POST(request("POST", { spotIds: Array(101).fill(1) }))).status).toBe(400);
    expect((await POST(request("POST", { spotIds: ["x".repeat(9000)] }))).status).toBe(413);
  });
});

describe("端末のお気に入り取り込みの所有者確認", () => {
  const identity = "oauth:google:A";
  const owner = createHmac("sha256", "synthetic-test-only-secret")
    .update(`iwate150:favorite-import:v1\0${identity}`).digest("base64url");

  /** @param candidate - 端末に残る旧IDまたは安定キー @returns 本人の画面に結び付けた照合要求 @example ownerRequest(owner); */
  function ownerRequest(candidate?: string) {
    const id = browserSessionId(accountSubject(identity, state.appUserId), state.expires);
    const req = new Request("https://app.test/api/me/favorites/import-owner", { headers: { "x-session-user": id } });
    if (candidate !== undefined) {
      req.headers.set("x-import-owner", createHash("sha256").update(`${id}\0${candidate}`).digest("hex"));
    }
    return req;
  }

  it("再ログイン後も本人の旧IDと安定キーだけを同じ取り込み専用キーに解決する", async () => {
    const oldProof = ownerRequest(owner).headers.get("x-import-owner")!;
    for (const deadline of [expires, "2099-01-02T00:00:00.000Z"]) {
      state.expires = deadline;
      for (const candidate of [undefined, identity, owner, "oauth:google:B", "B".repeat(43)]) {
        const response = await getImportOwner(ownerRequest(candidate));
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toContain("no-store");
        expect(await response.json()).toEqual({ owner: !candidate || candidate === identity || candidate === owner ? owner : null });
      }
    }
    const req = ownerRequest();
    req.headers.set("x-import-owner", oldProof);
    expect(await (await getImportOwner(req)).json()).toEqual({ owner: null });
  });

  it("再登録後も取り込みキーは変わらず、同じ期限でも旧画面の証明を使えない", async () => {
    const oldProof = ownerRequest(owner).headers.get("x-import-owner")!;
    records.users[0].id = 3;
    state.appUserId = 3;
    for (const candidate of [identity, owner]) {
      expect(await (await getImportOwner(ownerRequest(candidate))).json()).toEqual({ owner });
    }
    const req = ownerRequest();
    req.headers.set("x-import-owner", oldProof);
    expect(await (await getImportOwner(req)).json()).toEqual({ owner: null });
  });

  it("本人確認のDB障害では取り込みキーを返さない", async () => {
    state.failure = true;
    const response = await getImportOwner(ownerRequest());
    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty("owner");
  });

  it("不正な照合形式とクエリを拒否する", async () => {
    for (const value of ["", identity, owner, "A".repeat(64), "0".repeat(63), "g".repeat(64)]) {
      const req = ownerRequest();
      req.headers.set("x-import-owner", value);
      expect((await getImportOwner(req)).status).toBe(400);
    }
    const req = ownerRequest();
    expect((await getImportOwner(new Request(req.url + "?owner=a", { headers: req.headers }))).status).toBe(400);
  });

  it("本人不一致・未認証ではキーを返さない", async () => {
    for (const [user, status] of [["oauth:google:B", 409], [null, 401]] as const) {
      state.identity = user;
      const response = await getImportOwner(ownerRequest());
      expect(response.status).toBe(status);
      expect(await response.json()).not.toHaveProperty("owner");
    }
  });
});
