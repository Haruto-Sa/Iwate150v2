import { afterEach, expect, it, vi } from "vitest";
import { addFavorite, collectMunicipalStamp, fetchMunicipalStamps, fetchUserFavorites, fetchUserStamps, mergeFavorites } from "./privateUserClient";

afterEach(() => vi.unstubAllGlobals());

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

it.each([{}, { items: [{ id: 1 }], item: { id: 1 } }])("市町村の一覧や保存結果、自治体コードが欠けた応答%jを成功にしない", async result => {
  const fix = { coords: { latitude: 39.7, longitude: 141.1, accuracy: 10 }, timestamp: Date.now() } as GeolocationPosition;
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(result)).mockResolvedValueOnce(Response.json(result)));
  await expect.soft(fetchMunicipalStamps("session-A")).rejects.toThrow();
  await expect(collectMunicipalStamp("session-A", fix, false)).rejects.toThrow();
});
