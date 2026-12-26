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
