"use client";

import type { AnchorHTMLAttributes } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Home from "@/app/page";
import type { City, Event, Spot } from "@/lib/types";

const mockFetchCities = vi.fn();
const mockFetchEvents = vi.fn();
const mockFetchSpots = vi.fn();

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/ui/GlassCard", () => ({
  GlassCard: ({
    title,
    children,
  }: {
    title: string;
    children: React.ReactNode;
  }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));

vi.mock("@/lib/storage", () => ({
  getImageUrl: (path: string) => path,

}));

vi.mock("@/lib/storageServer", () => ({
  resolveServerStorageUrls: vi.fn().mockResolvedValue(new Map<string, string>()),
}));

vi.mock("@/lib/supabaseClient", () => ({
  fetchCities: (...args: unknown[]) => mockFetchCities(...args),
  fetchHomeEvents: (...args: unknown[]) => mockFetchEvents(...args),
  fetchSpots: (...args: unknown[]) => mockFetchSpots(...args),
}));

const cities: City[] = [{ id: 1, name: "盛岡市" }];
const spots: Spot[] = [
  {
    id: 1,
    name: "盛岡城跡公園",
    description: "歴史ある公園です。",
    city_id: 1,
    genre_id: 1,
    lat: 39.7,
    lng: 141.1,
  },
];
const events: Event[] = [
  {
    id: 10,
    title: "盛岡春まつり",
    location: "盛岡市",
    start_date: "2026-03-20",
    end_date: "2026-03-21",
    city_id: 1,
  },
];

describe("Home page", () => {
  beforeEach(() => {
    mockFetchCities.mockReset();
    mockFetchEvents.mockReset();
    mockFetchSpots.mockReset();
    mockFetchCities.mockResolvedValue(cities);
    mockFetchEvents.mockResolvedValue(events);
    mockFetchSpots.mockResolvedValue(spots);
  });

  afterEach(() => vi.useRealTimers());

  it("イベント取得と両カレンダーはサーバーで決めた日本時間の基準日を使う", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-19T15:00:00Z"));
    const home = await Home();
    expect(mockFetchEvents).toHaveBeenCalledExactlyOnceWith("2026-03-20");

    // 端末の時計が翌月でも、初回描画と表示切り替えで同じ日を示す。
    vi.setSystemTime(new Date("2026-04-01T12:00:00Z"));
    render(home);
    expect(screen.getByRole("button", { name: "2026年3月20日、イベント1件" })).toHaveAttribute("aria-current", "date");
    await userEvent.click(screen.getByRole("button", { name: "縦スクロール表示" }));
    expect(screen.getByText("2026年 03月")).toBeVisible();
    const currentDay = screen.getByText("TODAY").closest("article");
    expect(currentDay).toHaveTextContent(/^20/);
    expect(currentDay).toHaveTextContent("盛岡春まつり");
  });

  it("shows upcoming picks when events exist", async () => {
    render(await Home());

    expect(screen.getByRole("heading", { name: /^イベント$/ })).toBeInTheDocument();
    expect(screen.getByText("盛岡春まつり")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "イベントを探す" })).toHaveAttribute("href", "/search?tab=event");
    expect(screen.getByRole("link", { name: /詳細を見る/ })).toHaveAttribute("href", "/spots/1");
  });

  it("shows the empty fallback when there are no upcoming events", async () => {
    mockFetchEvents.mockResolvedValue([]);

    render(await Home());

    expect(screen.getByText("近日開催予定のイベントはありません")).toBeInTheDocument();
  });
});
