"use client";

import { useMemo, useState } from "react";
import { Event } from "@/lib/types";
import { CalendarDays, ChevronLeft, ChevronRight, MapPin } from "lucide-react";
import { Button } from "@/components/ui/Button";

type Props = {
  events: Event[];
  today: Date;
};

function toDate(value?: string | null) {
  if (!value) return null;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

const weekJa = ["日", "月", "火", "水", "木", "金", "土"];

/**
 * 日ごとの予定を一覧表示する。
 * @param props - 開催予定イベントと基準日
 * @returns 縦スクロールカレンダー
 * @example <LegacyCalendarBoard events={events} today={today} />
 */
export function LegacyCalendarBoard({ events, today }: Props) {
  const [currentMonth, setCurrentMonth] = useState(
    () => new Date(today.getFullYear(), today.getMonth(), 1)
  );

  const monthEvents = useMemo(() => {
    return events.map((ev) => {
      const start = toDate(ev.start_date);
      const end = toDate(ev.end_date) ?? start;
      return { ...ev, start, end };
    });
  }, [events]);

  const monthLabel = `${currentMonth.getFullYear()}年 ${String(currentMonth.getMonth() + 1).padStart(2, "0")}月`;
  const maxDay = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0).getDate();

  const dayRows = useMemo(() => {
    return Array.from({ length: maxDay }, (_, idx) => {
      const day = idx + 1;
      const date = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
      const list = monthEvents.filter((ev) => {
        if (!ev.start) return false;
        return ev.start <= date && date <= (ev.end ?? ev.start);
      });
      return { date, day, list };
    });
  }, [maxDay, currentMonth, monthEvents]);

  return (
    <div className="glass rounded-3xl border border-app-line/10 bg-app-surface p-4 ring-1 ring-app-line/10 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-app-surface-tint text-app-ink ring-1 ring-app-line-soft/60">
            <CalendarDays className="h-5 w-5" />
          </span>
          <div>
            <p className="font-display text-xl text-app-ink-strong">イベント一覧</p>
            <p className="text-xs text-app-ink-muted">日ごとの縦スクロール表示</p>
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-app-line/10 bg-app-surface-soft px-2 py-1 text-sm text-app-ink/80">
          <Button
            iconOnly
            variant="ghost"
            onClick={() =>
              setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1))
            }
            aria-label="previous month"
            className="rounded-full hover:bg-app-surface-tint"
          >
            <ChevronLeft aria-hidden="true" className="h-5 w-5" />
          </Button>
          <span className="px-2 font-semibold text-app-ink">{monthLabel}</span>
          <Button
            iconOnly
            variant="ghost"
            onClick={() =>
              setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1))
            }
            aria-label="next month"
            className="rounded-full hover:bg-app-surface-tint"
          >
            <ChevronRight aria-hidden="true" className="h-5 w-5" />
          </Button>
        </div>
      </div>

      <div className="mt-4 max-h-[70vh] space-y-2 overflow-y-auto pr-1">
        {dayRows.map(({ date, day, list }) => {
          const weekday = date.getDay();
          const isToday =
            date.getFullYear() === today.getFullYear() &&
            date.getMonth() === today.getMonth() &&
            date.getDate() === today.getDate();
          return (
            <article
              key={date.toISOString()}
              className={`rounded-2xl border p-3 ${
                isToday
                  ? "border-emerald-400/60 bg-app-surface-soft ring-1 ring-app-line-soft/40"
                  : "border-app-line/10 bg-app-surface"
              }`}
            >
              <div className="flex gap-3">
                <div className="w-16 shrink-0 text-center">
                  <p className="text-xl font-semibold text-app-ink-strong">{day}</p>
                  <p
                    className={`text-xs ${
                      weekday === 0
                        ? "text-app-danger"
                        : weekday === 6
                          ? "text-app-info"
                          : "text-app-ink-muted"
                    }`}
                  >
                    {weekJa[weekday]}
                  </p>
                  {isToday && (
                    <p className="mt-1 rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-semibold text-white">
                      TODAY
                    </p>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  {list.length === 0 ? (
                    <p className="text-sm text-app-ink-muted">イベントなし</p>
                  ) : (
                    list.map((ev) => (
                      <div
                        key={`${date.toISOString()}-${ev.id}`}
                        className="rounded-xl border border-app-line/10 bg-app-surface-soft/60 px-3 py-2"
                      >
                        <p className="text-sm font-semibold text-app-ink-strong">{ev.title}</p>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-app-ink-muted">
                          <MapPin className="h-3.5 w-3.5" />
                          {ev.location ?? "未設定"}
                        </p>
                        <p className="mt-0.5 text-[11px] text-app-ink-muted">
                          {ev.start_date}
                          {ev.end_date && ev.end_date !== ev.start_date ? ` – ${ev.end_date}` : ""}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
