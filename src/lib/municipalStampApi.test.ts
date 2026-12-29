import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountSubject, browserSessionId } from "./browserSessionId";
const expires = "2099-01-01T00:00:00.000Z";
vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ appUserId: 1, identity: "A" as string | null, failure: false, location: { status: "inside", code: "03201", name: "盛岡市", boundaryDistanceMeters: 500 } as Record<string, unknown> }));
vi.mock("@/auth", () => ({ auth: async () => state.identity ? { user: { id: accountSubject(state.identity, state.appUserId), appUserId: state.appUserId, role: "user" }, expires } : null }));
vi.mock("./municipalBoundaryServer", () => ({ locateIwateMunicipality: async () => state.location }));
const rows: Record<string, Record<string, unknown>[]> = { users: [], municipal_stamps: [] };
/** @param table - テーブル @returns 所有者条件・一意制約を評価するDBモデル @example query("municipal_stamps"); */
function query(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  let fields = "*"; let remove = false;
  /** @returns 選択列だけの本人レコード @example selected(); */
  function selected() { return rows[table].filter(row => filters.every(f => f(row))).map(row => fields === "*" ? row : Object.fromEntries(fields.split(",").map(key => [key, row[key]]))); }
  const builder = {
    select: (value: string) => { fields = value; return builder; },
    eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return builder; },
    order: () => builder,
    limit: async (count: number) => ({ data: selected().slice(0, count), error: state.failure ? {} : null }),
    maybeSingle: async () => ({ data: selected()[0] ?? null, error: state.failure ? {} : null }),
    delete: () => { remove = true; return builder; },
    upsert: async (row: Record<string, unknown>) => {
      if (!state.failure && !rows[table].some(old => old.user_id === row.user_id && old.municipality_code === row.municipality_code)) rows[table].push({ id: rows[table].length + 1, ...row });
      return { error: state.failure ? {} : null };
    },
    then: (resolve: (value: unknown) => unknown) => {
      if (remove && !state.failure) rows[table] = rows[table].filter(row => !filters.every(f => f(row)));
      return Promise.resolve(resolve({ error: state.failure ? {} : null }));
    },
  };
  return builder;
}
vi.mock("./authServer", () => ({ getServerAdminClient: () => ({ from: query }) }));
import { handleMunicipalStamps } from "./municipalStampApi";
/** @param method - 操作 @param body - 本文 @param identity - 画面のセッション照合値 @returns API要求 @example request("GET"); */
function request(method = "GET", body?: unknown, identity = state.identity ? browserSessionId(accountSubject(state.identity, state.appUserId), expires) : "") {
  return new Request("https://app.example/api/me/municipal-stamps", { method, headers: { origin: "https://app.example", "content-type": "application/json", "x-session-user": identity }, ...(body ? {body: JSON.stringify(body)} : {}) });
}
/** @returns 現在の測位fixture @example fix(); */
function fix() { return { lat: 39.701234, lng: 141.154321, accuracy: 20, timestamp: Date.now(), saveLocation: true }; }
beforeEach(() => {
  state.appUserId = 1;
  vi.stubEnv("AUTH_SECRET", "synthetic-test-only-secret");
  vi.stubEnv("NEXTAUTH_SECRET", undefined);
  vi.stubEnv("AUTH_URL", "https://app.example");
  state.identity = "A"; state.failure = false;
  state.location = { status: "inside", code: "03201", name: "盛岡市", boundaryDistanceMeters: 500 };
  rows.users = [{ id: 1, auth_id: "A", role: "user" }, { id: 2, auth_id: "B", role: "user" }];
  rows.municipal_stamps = [{ id: 1, user_id: 2, municipality_code: "03201", collected_on: "2026-01-01", approximate_lat: 39.7, approximate_lng: 141.15 }];
});
afterEach(() => vi.unstubAllEnvs());
describe("市町村記録の本人境界", () => {
  it("未認証・別利用者の操作を拒否", async () => {
    expect((await handleMunicipalStamps(request("GET", undefined, "B"))).status).toBe(409);
    state.identity = null;
    expect((await handleMunicipalStamps(request())).status).toBe(401);
  });
  it("生の本人ID・他人・別期限の照合値では取得地点を開示しない", async () => {
    for (const value of ["A", browserSessionId(accountSubject("B", 2), expires), browserSessionId(accountSubject("A", 1), "2099-01-02T00:00:00.000Z")]) {
      const response = await handleMunicipalStamps(request("GET", undefined, value));
      expect(response.status).toBe(409);
      expect(await response.json()).not.toHaveProperty("items");
    }
  });
  it("再登録後の地点は旧Cookieで参照・追加・削除できず、新Cookieでも旧画面を拒否する", async () => {
    const old = request().headers.get("x-session-user")!;
    rows.users[0].id = 3;
    rows.municipal_stamps.push({ ...rows.municipal_stamps[0], id: 2, user_id: 3 });
    state.location.code = "03202";
    const before = structuredClone(rows);
    for (const [id, status] of [[1, 503], [3, 409]] as const) {
      state.appUserId = id;
      for (const req of [request("GET", undefined, old), request("POST", fix(), old), request("DELETE", { municipalityCode: "03201" }, old)]) {
        const response = await handleMunicipalStamps(req);
        expect(response.status).toBe(status);
        const result = await response.json();
        expect(result).not.toHaveProperty("items");
        expect(result).not.toHaveProperty("item");
        expect(rows).toEqual(before);
      }
    }
    const { items } = await (await handleMunicipalStamps(request())).json();
    expect(items).toEqual([expect.objectContaining({ id: 2, municipality_code: "03201" })]);
  });

  it("一覧は本人のみ、位置付き応答をキャッシュしない", async () => {
    const response = await handleMunicipalStamps(request());
    expect(await response.json()).toEqual({ items: [] });
    expect(response.headers.get("cache-control")).toContain("no-store");
  });
  it("所有者の入力を拒否し他人の記録を変更しない", async () => {
    expect((await handleMunicipalStamps(request("POST", { ...fix(), user_id: 2 }))).status).toBe(400);
    expect(rows.municipal_stamps).toHaveLength(1);
  });
  it("地点を丸め、日時・精度を保存せず、再送で上書きしない", async () => {
    const response = await handleMunicipalStamps(request("POST", fix()));
    expect(response.status).toBe(200);
    const first = (await response.json()).item;
    expect(first).toMatchObject({ approximate_lat: 39.701, approximate_lng: 141.154 });
    expect(JSON.stringify(rows.municipal_stamps)).not.toContain("39.701234");
    expect(rows.municipal_stamps[1].user_id).toBe(1);
    expect(rows.municipal_stamps[1]).not.toHaveProperty("timestamp");
    expect(rows.municipal_stamps[1]).not.toHaveProperty("accuracy");
    await handleMunicipalStamps(request("POST", { ...fix(), lat: 39.8 }));
    expect(rows.municipal_stamps).toHaveLength(2);
    expect(rows.municipal_stamps[1].approximate_lat).toBe(39.701);
  });
  it("同意しない場合は地点を残さない", async () => {
    const response = await handleMunicipalStamps(request("POST", { ...fix(), saveLocation: false }));
    expect((await response.json()).item).toMatchObject({ approximate_lat: null, approximate_lng: null });
  });
  it.each([{ accuracy: 101 }, { timestamp: 0 }, { lat: 91 }, { lng: 181 }, { saveLocation: "true" }])("不正/不十分な測位を拒否 %j", async change => {
    expect((await handleMunicipalStamps(request("POST", { ...fix(), ...change }))).status).toBe(400);
    expect(rows.municipal_stamps).toHaveLength(1);
  });
  it.each(["outside", "boundary", "ambiguous"])("区域の%sを拒否", async status => {
    state.location = { status };
    expect((await handleMunicipalStamps(request("POST", fix()))).status).toBe(400);
  });
  it("精度円が境界に近ければ拒否", async () => {
    state.location.boundaryDistanceMeters = 40;
    expect((await handleMunicipalStamps(request("POST", fix()))).status).toBe(400);
  });
  it("同じ自治体でも他人の記録を削除しない", async () => {
    await handleMunicipalStamps(request("POST", fix()));
    expect((await handleMunicipalStamps(request("DELETE", { municipalityCode: "03201" }))).status).toBe(200);
    expect(rows.municipal_stamps).toHaveLength(1);
    expect(rows.municipal_stamps[0].user_id).toBe(2);
  });
  it("DB障害を成功や空の一覧に置き換えない", async () => {
    state.failure = true;
    expect((await handleMunicipalStamps(request())).status).toBe(503);
    expect((await handleMunicipalStamps(request("POST", fix()))).status).toBe(503);
  });
});
