import type { MunicipalStamp, SavedSpot, StampCatalog } from "./types";
import { mockStampCatalog } from "./mockData";
import { isStampLocation } from "./stampProgress";
import manifest from "../../data/municipalities/manifest.json";

// ─────────────────────────────────────────────────────────────
// 本人データはサーバーセッションを検証するAPI経由でのみ操作する。

/**
 * 本人APIへリクエストする。失敗を空一覧や保存成功に変換しない。
 *
 * @param path - API名
 * @param identity - 開始時のセッションID（所有者指定には使わない）
 *
 * @param method - HTTP method
 * @param body - 本文
 * @param importProof - 旧端末保存がある場合の所有者照合値
 *
 * @returns API結果
 *
 * @example await requestPrivateData("favorites", identity);
 */
async function requestPrivateData<T>(path: string, identity: string, method = "GET", body?: unknown, importProof?: string): Promise<T> {
  const response = await fetch(`/api/me/${path}`, {
    method, credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json", "X-Session-User": identity, ...(importProof && { "X-Import-Owner": importProof }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error("保存サービスに接続できません。再読み込みしてお試しください。", { cause: response.status });
  const result = await response.json();
  if (method === "DELETE" && result?.success !== true) throw new Error("削除結果を確認できません。再試行してください。");
  return result as T;
}

/**
 * 本人の一覧を上限付きで全ページ取得する。
 *
 * @param table - 一覧名
 * @param identity - 開始時セッション
 *
 * @returns 本人の保存済みレコード
 *
 * @example await fetchPrivateRecords("favorites", identity);
 */
async function fetchPrivateRecords(table: "favorites" | "stamps", identity: string): Promise<SavedSpot[]> {
  const items: SavedSpot[] = [];
  let offset: number | null = 0;
  for (let page = 0; page < 100 && offset !== null; page++) {
    const result: { items: SavedSpot[]; nextOffset: number | null } = await requestPrivateData(`${table}?offset=${offset}`, identity);
    if (!Array.isArray(result.items) || result.items.some(item => !Number.isSafeInteger(item?.spot_id) || item.spot_id <= 0)
      || (result.nextOffset !== null && (!Number.isSafeInteger(result.nextOffset) || result.nextOffset <= offset))) {
      throw new Error("一覧を確認できません。再試行してください。");
    }
    items.push(...result.items);
    offset = result.nextOffset;
  }
  if (offset !== null) throw new Error("保存件数が多すぎます。サポートへお問い合わせください。");
  return items;
}

/**
 * 本人のスタンプを取得する。
 *
 * @param identity - 開始時セッションID
 * @returns 保存済みスタンプ
 *
 * @example await fetchUserStamps(user.id);
 */
export async function fetchUserStamps(identity: string): Promise<SavedSpot[]> {
  return fetchPrivateRecords("stamps", identity);
}

/**
 * 本人のスタンプを冪等に保存する。
 *
 * @param identity - 開始時セッションID
 * @param spotId - スポットID
 *
 * @returns 保存確認済みスタンプ
 *
 * @example await createStamp(user.id, 10);
 */
export async function createStamp(identity: string, spotId: number): Promise<SavedSpot | null> {
  const result = await requestPrivateData<{ items: SavedSpot[] }>("stamps", identity, "POST", { spotId });
  return result.items.find((item) => item.spot_id === spotId) ?? null;
}

/**
 * 本人のお気に入りを取得する。
 *
 * @param identity - 開始時セッションID
 * @returns 保存済みお気に入り
 *
 * @example await fetchUserFavorites(user.id);
 */
export async function fetchUserFavorites(identity: string): Promise<SavedSpot[]> {
  return fetchPrivateRecords("favorites", identity);
}

/**
 * 旧端末の所有者をセッション単位の照合値に変換する。スポットは送らない。
 * @param identity - 画面のセッションID
 * @param previousOwner - 以前の取り込み先または未割当
 * @returns 本人用の取り込みキー。別人ならnull
 * @example await fetchFavoriteImportOwner(identity, previous.owner);
 */
export async function fetchFavoriteImportOwner(identity: string, previousOwner: string | null): Promise<string | null> {
  let proof: string | undefined;
  if (previousOwner !== null) {
    const data = new TextEncoder().encode(`${identity}\0${previousOwner}`);
    const digest = await crypto.subtle.digest("SHA-256", data);
    proof = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }
  const { owner } = await requestPrivateData<{ owner: unknown }>("favorites/import-owner", identity, "GET", undefined, proof);
  if (owner === null || (typeof owner === "string" && /^[A-Za-z0-9_-]{43}$/.test(owner))) return owner;
  throw new Error("取り込み先を確認できません。");
}

/**
 * 本人のお気に入りを冪等に追加する。
 *
 * @param identity - 開始時セッションID
 * @param spotId - スポットID
 *
 * @returns 保存確認済みお気に入り
 *
 * @example await addFavorite(user.id, 10);
 */
export async function addFavorite(identity: string, spotId: number): Promise<SavedSpot | null> {
  const result = await requestPrivateData<{ items: SavedSpot[] }>("favorites", identity, "PUT", { spotId });
  return result.items.find((item) => item.spot_id === spotId) ?? null;
}

/**
 * 本人のお気に入りだけを削除する。
 *
 * @param identity - 開始時セッションID
 * @param spotId - スポットID
 *
 * @returns 成功時true、通信失敗時は例外
 *
 * @example await removeFavorite(user.id, 10);
 */
export async function removeFavorite(identity: string, spotId: number): Promise<boolean> {
  await requestPrivateData("favorites", identity, "DELETE", { spotId });
  return true;
}

/**
 * 一回の同期で保存を確認したIDを返す。
 *
 * @param identity - 開始時セッションID
 * @param spotIds - 最大100件のスポットID
 *
 * @returns 保存確認済みID
 *
 * @example await mergeFavorites(user.id, [1, 2]);
 */
export async function mergeFavorites(identity: string, spotIds: number[]): Promise<number[]> {
  if (!spotIds.length) return [];
  const result = await requestPrivateData<{ persistedSpotIds: number[] }>("favorites", identity, "POST", { spotIds });
  if (!Array.isArray(result.persistedSpotIds) || result.persistedSpotIds.some(id => !spotIds.includes(id))) {
    throw new Error("保存結果を確認できません。再試行してください。");
  }
  return result.persistedSpotIds;
}


/**
 * 出所情報を保った公開スタンプカタログを同一オリジンから取得する。
 * @returns 公開対象。通信失敗時は閲覧専用サンプル
 * @example const catalog = await fetchStampCatalog();
 */
export async function fetchStampCatalog(): Promise<StampCatalog> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch("/api/stamps/catalog", { cache: "no-store", signal: controller.signal });
    if (!response.ok) return mockStampCatalog;
    const catalog = await response.json() as StampCatalog;
    if (!Array.isArray(catalog.spots) || !Array.isArray(catalog.cities) || typeof catalog.isSample !== "boolean") return mockStampCatalog;
    return catalog;
  } catch {
    return mockStampCatalog;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * 一覧の件数・取得日・地図に使える市町村記録かを確認する。
 * @param item - 本人APIから受け取った記録
 * @returns 対象自治体と日付が有効で、地点が未保存または有効な緯度経度ならtrue
 * @example isMunicipalRecord(result.item);
 */
function isMunicipalRecord(item: MunicipalStamp | null | undefined): boolean {
  if (!item || !manifest.municipalities.some(city => city.code === item.municipality_code)) return false;
  const { collected_on: date, approximate_lat: lat, approximate_lng: lng } = item;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
    || new Date(date).toISOString().slice(0, 10) !== date) return false;
  if (lat === null || lng === null) return lat === null && lng === null;
  return isStampLocation({ lat, lng });
}

/** @param identity - 開始時の本人ID @returns 本人の市町村記録 @example fetchMunicipalStamps(user.id); */
export async function fetchMunicipalStamps(identity: string): Promise<MunicipalStamp[]> {
  const result = await requestPrivateData<{items: MunicipalStamp[]}>("municipal-stamps", identity);
  if (!Array.isArray(result.items) || !result.items.every(isMunicipalRecord)
    || new Set(result.items.map(item => item.municipality_code)).size !== result.items.length) {
    throw new Error("市町村の記録を確認できません。再試行してください。");
  }
  return result.items;
}
/** @param identity - 本人ID @param fix - 明示取得した測位 @param saveLocation - 地点保存の同意 @returns 保存確認済み記録 @example collectMunicipalStamp(id, position, false); */
export async function collectMunicipalStamp(identity: string, fix: GeolocationPosition, saveLocation: boolean): Promise<MunicipalStamp> {
  const result = await requestPrivateData<{item: MunicipalStamp}>("municipal-stamps", identity, "POST", {
    lat: fix.coords.latitude, lng: fix.coords.longitude, accuracy: fix.coords.accuracy, timestamp: fix.timestamp, saveLocation,
  });
  if (!isMunicipalRecord(result.item)) throw new Error("保存結果を確認できません。再試行してください。");
  return result.item;
}
/** @param identity - 本人ID @param municipalityCode - 削除する市町村 @returns 完了 @example deleteMunicipalStamp(id, "03201"); */
export async function deleteMunicipalStamp(identity: string, municipalityCode: string): Promise<void> {
  await requestPrivateData("municipal-stamps", identity, "DELETE", { municipalityCode });
}
