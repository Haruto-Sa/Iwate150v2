"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { MAP_TILE_ATTRIBUTION, MAP_TILE_URL } from "@/lib/config";
import { eventVenues, type HomeEvent } from "@/lib/homeEvents";

/**
 * 地図の読み込みに失敗しても一覧は利用できる。
 * @param props - 一覧と共通の開催情報
 * @returns 会場マーカーと詳細へのリンク
 * @example <EventMap events={events} />
 */
export function EventMap({ events }: { events: HomeEvent[] }) {
  const element = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const container = element.current;
    if (!container) return;
    let active = true;
    let map: import("leaflet").Map | undefined;
    void import("leaflet").then(L => {
      if (!active) return;
      const venues = eventVenues(events);
      map = L.map(container, { scrollWheelZoom: false, dragging: !L.Browser.mobile, touchZoom: false });
      map.fitBounds(venues.map(v => [v.lat, v.lng]), { padding: [24, 24], maxZoom: 15 });
      L.tileLayer(MAP_TILE_URL, { attribution: MAP_TILE_ATTRIBUTION })
        .on("tileerror", () => { if (active) setFailed(true); }).addTo(map);
      for (const venue of venues) {
        const popup = document.createElement("div");
        for (const event of venue.events) {
          const link = document.createElement("a");
          link.href = `#home-event-${event.id}`;
          link.className = "block py-2 underline";
          link.textContent = [event.title, [event.start_date, event.end_date].filter(Boolean).join("〜"), event.location].join(" · ");
          popup.append(link);
        }
        const title = venue.events.map(event => event.title).join("、");
        const icon = L.divIcon({ className: "rounded-full bg-app-accent-ink text-app-surface grid place-items-center border-2 border-white shadow", html: String(venue.events.length), iconSize: [44, 44] });
        const marker = L.marker([venue.lat, venue.lng], { icon, title }).addTo(map).bindPopup(popup, { maxHeight: 155, maxWidth: 210 });
        // divIconではaltが反映されず、表示件数だけが読み上げられる。
        marker.getElement()?.setAttribute("aria-label", `${venue.events[0].location}のイベント${venue.events.length}件`);
      }
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; map?.remove(); };
  }, [events, attempt]);

  if (!eventVenues(events).length) return null;
  return (
    <div className="space-y-2">
      <div ref={element} role="region" aria-label="イベント開催地" className="relative isolate z-0 h-72 overflow-hidden rounded-2xl" />
      {failed && <button className="action-link" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>地図を読み込み直す</button>}
    </div>
  );
}
