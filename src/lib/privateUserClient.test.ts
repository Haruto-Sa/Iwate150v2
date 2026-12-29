import { createHash, webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { addFavorite, collectMunicipalStamp, fetchFavoriteImportOwner, fetchMunicipalStamps, fetchUserFavorites, fetchUserStamps, mergeFavorites } from "./privateUserClient";

afterEach(() => vi.unstubAllGlobals());

it("旧保存の照合にはセッションごとのダイジェストだけを送り、生の旧IDを送らない", async () => {
  const previous = "oauth:google:old-user";
  const owner = "a".repeat(43);
  vi.stubGlobal("crypto", webcrypto);
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ owner }))
    .mockResolvedValueOnce(Response.json({ owner: null }));
  vi.stubGlobal("fetch", fetchMock);
  for (const [index, identity] of ["session-A", "session-B"].entries()) {
    expect(await fetchFavoriteImportOwner(identity, previous)).toBe(index === 0 ? owner : null);
    const [path, init] = fetchMock.mock.calls[index];
    expect(path).toBe("/api/me/favorites/import-owner");
    expect(init).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store" });
    expect(init.body).toBeUndefined();
    const headers = new Headers(init.headers);
    expect(headers.get("x-session-user")).toBe(identity);
    expect(headers.get("x-import-owner")).toBe(createHash("sha256").update(`${identity}\0${previous}`).digest("hex"));
    expect([...headers.values()].join(" ")).not.toContain(previous);
  }
});

it("旧所有者がない場合は照合用ヘッダーを送らない", async () => {
  const owner = "a".repeat(43);
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ owner }));
  vi.stubGlobal("fetch", fetchMock);
  expect(await fetchFavoriteImportOwner("session-A", null)).toBe(owner);
  const headers = new Headers(fetchMock.mock.calls[0][1].headers);
  expect(headers.get("x-session-user")).toBe("session-A");
  expect(headers.has("x-import-owner")).toBe(false);
});

it.each([{}, { owner: "" }, { owner: "oauth:google:old-user" }, { owner: "!".repeat(43) }, { owner: 42 }])(
  "端末の照合結果%jが不正なら取り込みに使わない", async payload => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(payload)));
    await expect(fetchFavoriteImportOwner("session-A", null)).rejects.toThrow();
  },
);

it("本人APIのページを順に取得し、同一オリジン・セッション情報を維持する", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ items: [{ spot_id: 1 }], nextOffset: 100 }))
    .mockResolvedValueOnce(Response.json({ items: [{ spot_id: 2 }], nextOffset: null }));
  vi.stubGlobal("fetch", fetchMock);
  expect(await fetchUserFavorites("session-A")).toEqual([{ spot_id: 1 }, { spot_id: 2 }]);
  expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(["/api/me/favorites?offset=0", "/api/me/favorites?offset=100"]);
  expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: "same-origin", cache: "no-store", headers: { "X-Session-User": "session-A" } });
});

it("取得途中の失敗を部分一覧に変換しない", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ items: [{ spot_id: 1 }], nextOffset: 100 }))
    .mockResolvedValueOnce(new Response(null, { status: 500 })));
  await expect(fetchUserFavorites("session-A")).rejects.toThrow("保存サービスに接続できません");
});

it("保存確認済みIDだけを返し、空の同期は送信しない", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ items: [{ spot_id: 4 }] }));
  vi.stubGlobal("fetch", fetchMock);
  expect(await mergeFavorites("session-A", [])).toEqual([]);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await addFavorite("session-A", 3)).toBeNull();
  expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "PUT", body: JSON.stringify({ spotId: 3 }) });
});

it.each([
  { nextOffset: null },
  { items: "invalid", nextOffset: null },
  { items: [{ id: 1 }], nextOffset: null },
  { items: [] },
  { items: [], nextOffset: 100 },
  { items: [], nextOffset: 0 },
])("不正な2ページ目 %j を受けたら取得を打ち切り部分一覧を返さない", async page => {
  for (const load of [fetchUserFavorites, fetchUserStamps]) {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ items: [{ spot_id: 1 }], nextOffset: 100 }))
      .mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(Response.json({ items: [], nextOffset: null }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(load("session-A")).rejects.toThrow("一覧を確認できません");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }
});

it.each([{}, { persistedSpotIds: [3, 5] }])("同期結果%jに確認済みIDがないか未送信のIDを含む場合は拒否する", async result => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(result)));
  await expect(mergeFavorites("session-A", [3, 4])).rejects.toThrow("保存結果を確認できません");
});

const fix = { coords: { latitude: 39.701, longitude: 141.154, accuracy: 10 }, timestamp: Date.now() } as GeolocationPosition;
const stamp = { id: 1, municipality_code: "03201", collected_on: "2026-10-16", approximate_lat: 39.701, approximate_lng: 141.154 };

it("地点の有無が異なる市町村スタンプを取得し、保存済みの記録を返す", async () => {
  const items = [stamp, { ...stamp, id: 2, municipality_code: "03202", approximate_lat: null, approximate_lng: null }];
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ items })).mockResolvedValueOnce(Response.json({ item: stamp })));
  await expect(fetchMunicipalStamps("session-A")).resolves.toEqual(items);
  await expect(collectMunicipalStamp("session-A", fix, true)).resolves.toEqual(stamp);
});

it("同じ市町村の記録を重複して件数に含めない", async () => {
  const items = [stamp, { ...stamp, id: 2 }];
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ items })));
  await expect(fetchMunicipalStamps("session-A")).rejects.toThrow();
});

it.each([
  ["県内にない自治体コード", { municipality_code: "03999" }],
  ["経度のみ", { approximate_lat: null }],
  ["緯度のみ", { approximate_lng: null }],
  ["範囲外の緯度", { approximate_lat: 91 }],
  ["範囲外の経度", { approximate_lng: 181 }],
  ["取得日の欠損", { collected_on: undefined }],
  ["存在しない取得日", { collected_on: "2026-02-30" }],
] as const)("市町村スタンプの%sを一覧・保存の両方で拒否する", async (_, patch) => {
  const item = { ...stamp, ...patch };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ items: [item] })).mockResolvedValueOnce(Response.json({ item })));
  await expect.soft(fetchMunicipalStamps("session-A")).rejects.toThrow();
  await expect(collectMunicipalStamp("session-A", fix, true)).rejects.toThrow();
});

it.each([{}, { items: [{ id: 1 }], item: { id: 1 } }])("市町村の一覧や保存結果、自治体コードが欠けた応答%jを成功にしない", async result => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(result)).mockResolvedValueOnce(Response.json(result)));
  await expect.soft(fetchMunicipalStamps("session-A")).rejects.toThrow();
  await expect(collectMunicipalStamp("session-A", fix, false)).rejects.toThrow();
});
