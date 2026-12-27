import type { Event } from "./types";
import { getCurrentDateKey, getUpcomingEvents } from "./eventFilters";
import { IWATE_PUBLIC_BOUNDS as bounds } from "./config";
import snapshot from "./exhibitions.json";

export type HomeEvent = Event & {
  lat?: number;
  lng?: number;
  officialUrl?: string;
  fetchedAt?: string;
  sample?: boolean;
};

/**
 * 同じ公式URLは最後の掲載を採用し、中止・日程変更前の重複も除く。
 * @param catalog - 公開カタログ
 * @param source - 美術館の確認済み日程
 * @returns 終了済みを含む重複のない日程
 * @example mergeEvents([])
 */
export function mergeEvents(catalog: HomeEvent[], source = snapshot): HomeEvent[] {
  const byUrl = new Map(source.events.map(row => [row.url, row]));

  const rows = new Map<number, HomeEvent>();
  for (const event of catalog) {
    // 別会期の同名展は残す。公式URLが一致する場合は延期前の日程も置き換える。
    if (event.officialUrl && byUrl.has(event.officialUrl)) continue;
    if (event.location?.includes("岩手県立美術館") && source.events.some(row =>
      row.title.normalize("NFKC").trim() === event.title.normalize("NFKC").trim() &&
      event.start_date && event.start_date <= row.end_date && (event.end_date ?? event.start_date) >= row.start_date
    )) continue;
    const { id, title, location, start_date, end_date, city_id, lat, lng, sample } = event;
    rows.set(id, { id, title: sample ? "【サンプル】" + title : title, location, start_date, end_date, city_id, lat, lng, sample });
  }
  let id = -1;
  for (const row of byUrl.values()) {
    if (row.cancelled) continue;
    while (rows.has(id)) id--;
    rows.set(id, {
      id, title: row.title, start_date: row.start_date, end_date: row.end_date,
      location: "岩手県立美術館（盛岡市本宮字松幅12-3）",
      lat: 39.6935664, lng: 141.124859, officialUrl: row.url, fetchedAt: source.fetchedAt,
    });
  }
  return [...rows.values()];
}

/**
 * ホームでは検索と共通の日程から開催中・予定だけを表示する。
 * @param catalog - 公開カタログ
 * @param today - 日本時間の基準日
 * @param source - 確認済み日程
 * @returns 開催中・予定の一覧
 * @example homeEvents([])
 */
export function homeEvents(catalog: HomeEvent[], today = getCurrentDateKey(), source = snapshot): HomeEvent[] {
  return getUpcomingEvents(mergeEvents(catalog, source), today);
}

/**
 * 位置が公開範囲内の会場だけを座標別にまとめる。
 * @param events - 一覧と共通のイベント
 * @returns 会場と開催内容
 * @example eventVenues([])
 */
export function eventVenues(events: HomeEvent[]) {
  const venues = new Map<string, { lat: number; lng: number; events: HomeEvent[] }>();
  for (const event of events) {
    const { lat, lng } = event;
    if (!event.location || typeof lat !== "number" || typeof lng !== "number" ||
      !(lat >= bounds.minLat && lat <= bounds.maxLat && lng >= bounds.minLng && lng <= bounds.maxLng)) continue;
    const key = `${lat},${lng}`;
    const venue = venues.get(key) ?? { lat, lng, events: [] };
    venue.events.push(event);
    venues.set(key, venue);
  }
  return [...venues.values()];
}
