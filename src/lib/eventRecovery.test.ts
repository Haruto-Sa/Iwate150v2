import { afterEach, expect, it, vi } from "vitest";

const from = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from }) }));
vi.mock("./exhibitions.json", () => ({ default: {
  fetchedAt: "2026-12-27T00:00:00Z",
  events: [{ title: "公式展", start_date: "2026-12-26", end_date: "2027-02-28", cancelled: false, url: "https://www.ima.or.jp/renewal/exhibitions.html#test" }],
} }));

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each(["通信例外", "タイムアウト"])("%sでも公式日程を残し、代替の公開イベントをサンプルと明示する", async mode => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-12-27T00:00:00Z"));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const query = {
    select: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    abortSignal: vi.fn<(signal: AbortSignal) => Promise<never>>(() => new Promise(() => {})),
  };
  from.mockImplementation(() => {
    if (mode === "通信例外") throw new TypeError("Network unavailable");
    return query;
  });
  const { fetchHomeEvents } = await import("./supabaseClient");
  const pending = fetchHomeEvents("2026-12-27");
  if (mode === "タイムアウト") await vi.advanceTimersByTimeAsync(10_000);
  const events = await pending;
  expect(events).toContainEqual(expect.objectContaining({ title: "公式展", officialUrl: expect.stringContaining("#test") }));
  expect(events).toContainEqual(expect.objectContaining({ title: "【サンプル】盛岡週末ナイトマーケット", sample: true }));
  if (mode === "タイムアウト") {
    expect(query.abortSignal.mock.calls[0]?.[0].aborted).toBe(true);
  }
});

it("検索でも公式日程を会場・名称・市町村で絞り、代替イベントをサンプルと明示する", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-27T00:00:00Z"));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  const { searchEvents } = await import("./supabaseClient");
  const result = await searchEvents({ keyword: "公式展", cityId: 1 });
  expect(result.items).toEqual([expect.objectContaining({
    title: "公式展", start_date: "2026-12-26", end_date: "2027-02-28",
    officialUrl: "https://www.ima.or.jp/renewal/exhibitions.html#test", fetchedAt: "2026-12-27T00:00:00Z",
  })]);
  expect((await searchEvents({ keyword: "岩手県立美術館" })).items).toEqual(result.items);
  expect((await searchEvents({ keyword: "公式展", cityId: 2 })).items).toEqual([]);
  expect((await searchEvents({ keyword: "週末ナイト" })).items).toEqual([
    expect.objectContaining({ title: "【サンプル】盛岡週末ナイトマーケット", sample: true }),
  ]);
});

it("DB側の盛岡市IDを使い、公式とDBの重複を除いてから開催順・過去順にページ分割する", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-27T00:00:00Z"));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
  const events = [
    { id: 3, title: "過去展", city_id: 42, start_date: "2026-10-01" },
    { id: 4, title: "公式展", city_id: 42, location: "岩手県立美術館", start_date: "2026-12-26" },
    { id: 5, title: "別市展", city_id: 1, start_date: "2026-12-30" },
    { id: 6, title: "新春展", city_id: 42, start_date: "2027-01-01" },
    { id: 7, title: "新年の集い", city_id: 42, start_date: "2027-01-02" },
  ];
  const range = vi.fn();
  from.mockImplementation(table => {
    const data = table === "cities" ? [{ id: 42, name: "盛岡市" }, { id: 1, name: "平泉町" }] : events;
    // PostgREST の返却上限で初回は2件しか受け取れない状態を再現する。
    const query = Object.assign(Promise.resolve({ data: data.slice(0, 2), error: null, count: data.length }), {
      range: (start: number, end: number) => {
        range(start, end);
        return Object.assign(Promise.resolve({ data: data.slice(start, end + 1), error: null, count: data.length }), {
          abortSignal: vi.fn().mockReturnThis(),
        });
      },
      select: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), abortSignal: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
    });
    return query;
  });
  const { searchEvents } = await import("./supabaseClient");
  const params = { keyword: "展", cityId: 42, pageSize: 2 };
  const first = await searchEvents(params);
  const second = await searchEvents({ ...params, page: 2 });
  expect(range).toHaveBeenCalledWith(2, expect.any(Number));
  expect(first).toMatchObject({ page: 1, pageSize: 2, total: 3, hasNext: true });
  expect(first.items).toEqual([
    expect.objectContaining({ title: "公式展", officialUrl: expect.stringContaining("#test") }),
    expect.objectContaining({ id: 6, title: "新春展" }),
  ]);
  expect(second).toMatchObject({ page: 2, pageSize: 2, total: 3, hasNext: false, items: [{ id: 3, title: "過去展" }] });
  expect((await searchEvents({ keyword: "公式展", cityId: 1 })).items).toEqual([]);
});

it("イベントだけ取得に失敗してもサンプルをDB側の同じ番号の別市に混ぜない", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-27T00:00:00Z"));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  from.mockImplementation(table => {
    if (table === "events") throw new TypeError("Network unavailable");
    return {
      select: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [{ id: 42, name: "盛岡市" }, { id: 1, name: "平泉町" }], error: null }),
    };
  });
  const { searchEvents } = await import("./supabaseClient");
  expect((await searchEvents({ cityId: 1, keyword: "週末ナイト" })).items).toEqual([]);
  expect((await searchEvents({ cityId: 42, keyword: "週末ナイト" })).items).toEqual([
    expect.objectContaining({ title: "【サンプル】盛岡週末ナイトマーケット", sample: true }),
  ]);
});

it("市町村だけ取得に失敗した場合はサンプルIDと同じDBイベントを別市の結果に出さない", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-27T00:00:00Z"));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  from.mockImplementation(table => {
    const result = table === "cities"
      ? { data: null, error: { message: "unavailable" } }
      : { data: [{ id: 5, title: "平泉の公演", location: "平泉町", city_id: 1, start_date: "2026-12-30" }], count: 1, error: null };
    return Object.assign(Promise.resolve(result), {
      select: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), abortSignal: vi.fn().mockReturnThis(),
    });
  });
  const { searchEvents } = await import("./supabaseClient");
  expect((await searchEvents({ cityId: 1, keyword: "公演" })).items).toEqual([]);
  expect((await searchEvents({ keyword: "公演" })).items).toEqual([expect.objectContaining({ title: "平泉の公演" })]);
});

it.each(["障害", "復旧"])("初期表示後に市町村APIが%sしても、選んだ市町村を別の同番号の地域と取り違えない", async mode => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  let offline = mode === "復旧";
  from.mockImplementation(table => {
    const result = table === "cities"
      ? offline
        ? { data: null, error: { message: "offline" } }
        : { data: [{ id: 1, name: "平泉町" }, { id: 42, name: "盛岡市" }], error: null }
      : { data: [{ id: 5, city_id: 1, title: "平泉の公演", start_date: "2027-01-01" }], count: 1, error: null };
    return Object.assign(Promise.resolve(result), {
      select: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), abortSignal: vi.fn().mockReturnThis(),
    });
  });
  const { fetchCities } = await import("./supabaseClient");
  const cities = await fetchCities();
  offline = !offline;
  const { GET } = await import("@/app/api/search/route");
  const { NextRequest } = await import("next/server");
  for (const name of ["平泉町", "盛岡市"]) {
    const city = cities.find(item => item.name === name)!;
    const query = new URLSearchParams({ tab: "event", cityId: String(city.id), cityName: city.name });
    const response = await GET(new NextRequest(`https://example.com/api/search?${query}`));
    expect(response.status).toBe(200);
    const result = await response.json();
    const expected = name === "盛岡市" ? ["公式展"] : offline ? [] : ["平泉の公演"];
    expect(result.items.map((item: { title: string }) => item.title)).toEqual(expected);
  }
});
