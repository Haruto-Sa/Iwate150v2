import { expect, it } from "vitest";
import { eventVenues, homeEvents } from "./homeEvents";

const exhibition = { title: "展覧会", start_date: "2026-12-20", end_date: "2027-01-04", url: "https://www.ima.or.jp/renewal/exhibitions.html#test", cancelled: false };
const source = { fetchedAt: "2026-12-27T00:00:00Z", events: [exhibition] };

it("日程変更・重複・中止・終了を一覧と地図へ反映する", () => {
  const old = { ...exhibition, start_date: "2026-12-15" };
  const catalog = [{ ...old, id: 1, location: "岩手県立美術館" }];
  const updated = homeEvents(catalog, "2027-01-04", { ...source, events: [old, exhibition] });
  expect(updated).toHaveLength(1);
  expect(updated[0].start_date).toBe(exhibition.start_date);
  expect(homeEvents(catalog, "2027-01-05", source)).toEqual([]);
  expect(homeEvents(catalog, "2026-12-30", { ...source, events: [old, { ...exhibition, cancelled: true }] })).toEqual([]);
});

it("座標不明のサンプルも一覧に残し、同一会場は一つのマーカーにまとめる", () => {
  const events = homeEvents([{ id: 2, title: "祭", sample: true, start_date: "2026-12-29" }], "2026-12-27", {
    ...source, events: [exhibition, { ...exhibition, title: "展示2", url: exhibition.url + "2" }],
  });
  expect(events).toHaveLength(3);
  expect(events[2].title).toContain("サンプル");
  const venues = eventVenues([...events, { ...events[0], lat: NaN }, { ...events[0], lng: 0 }]);
  expect(venues).toHaveLength(1);
  expect(venues[0].events.map(e => e.title)).toEqual(["展示2", "展覧会"]);
});

it("会場もタイトルも同じ別会期は残し、同じ公式URLの延期前の情報は取り除く", () => {
  const later = { id: 12, title: exhibition.title, location: "岩手県立美術館", start_date: "2027-03-10" };
  expect(homeEvents([later], "2026-12-30", source)).toHaveLength(2);
  expect(homeEvents([{ ...later, officialUrl: exhibition.url }], "2026-12-30", source)).toHaveLength(1);
});
