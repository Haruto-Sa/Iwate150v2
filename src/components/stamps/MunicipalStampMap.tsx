"use client";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { Browser } from "leaflet";
import { MapContainer, TileLayer, Circle } from "react-leaflet";
import { Button } from "@/components/ui/Button";
import { MAP_TILE_ATTRIBUTION, MAP_TILE_URL } from "@/lib/config";

/**
 * 本人が開いた取得地点付近だけを表示する。座標を外部リンクや検索条件へ含めない。
 * @param props - 約100m単位の地点と自治体名
 * @returns タイル失敗時の案内を含む地図
 * @example <MunicipalStampMap lat={39.7} lng={141.15} name="盛岡市" />
 */
export function MunicipalStampMap({ lat, lng, name }: { lat: number; lng: number; name: string }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    region.current?.focus({ preventScroll: true });
    region.current?.scrollIntoView({ block: "center" });
  }, [attempt]);
  return <div className="space-y-2">
    <p className="font-medium">{name}の取得地点付近</p>
    <div id="municipal-stamp-map" ref={region} role="region" tabIndex={-1} className="relative z-0 h-72 overflow-hidden rounded-xl" aria-label={`${name}の取得地点付近の地図`}>
      <MapContainer center={[lat, lng]} zoom={13} scrollWheelZoom={false} dragging={!Browser.mobile} touchZoom={false} style={{ width: "100%", height: "100%" }}>
        <TileLayer key={attempt} url={MAP_TILE_URL} attribution={MAP_TILE_ATTRIBUTION} eventHandlers={{ tileerror: () => setFailed(true) }} />
        <Circle center={[lat, lng]} radius={100} pathOptions={{ color: "#166534" }} />
      </MapContainer>
    </div>
    {failed && <>
      <p role="alert">地図を読み込めません。</p>
      <Button variant="outline" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>地図を再読み込み</Button>
    </>}
  </div>;
}
