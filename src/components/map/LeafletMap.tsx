"use client";

import "leaflet/dist/leaflet.css";
// 等倍版はLeaflet CSSが登録する。同じPNGをNext画像としても読み込むとSerwistのキャッシュ定義が競合する。
import markerIcon from "leaflet/dist/images/marker-icon-2x.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DivIcon, Icon, Map as Leaflet, Marker as LeafletMarker } from "leaflet";
import type { MarkerProps } from "react-leaflet";
import { MAP_TILE_ATTRIBUTION, MAP_TILE_URL } from "@/lib/config";
import { Button } from "@/components/ui/Button";
import { ConfirmedExternalLink } from "@/components/ui/ExternalNavigation";
import { Spot } from "@/lib/types";
import { getImageUrl } from "@/lib/storage";
import { useResolvedStorageUrls } from "@/lib/storageSignedClient";
import { getSpotHref } from "@/lib/spotRoutes";

const MapContainer = dynamic(
  async () => (await import("react-leaflet")).MapContainer,
  { ssr: false },
);
const TileLayer = dynamic(
  async () => (await import("react-leaflet")).TileLayer,
  {
    ssr: false,
  },
);
// 印とPopupを同時に読み込み、印だけ操作可能になる瞬間を作らない。
const MapMarker = dynamic<MarkerProps>(
  async () => {
    const { Marker, Popup } = await import("react-leaflet");
    /**
     * 印とその説明を同じロード境界で描画する。
     * @param props - 印の位置・表示設定と説明
     * @returns ポップアップ付きの印
     * @example <MapMarker position={[39.7, 141.1]}>説明</MapMarker>
     */
    function MapMarkerInner({ children, ...props }: MarkerProps) {
      const marker = useRef<LeafletMarker>(null);
      useEffect(() => {
        // 画像からスタンプの印に切り替わるとLeafletはDOM要素を作り直す。
        if (props.alt) marker.current?.getElement()?.setAttribute("aria-label", props.alt);
      }, [props.alt, props.icon]);
      return (
        <Marker ref={marker} {...props}>
          <Popup>{children}</Popup>
        </Marker>
      );
    }
    return MapMarkerInner;
  },
  { ssr: false },
);

type AutoFitMapViewProps = {
  points: Array<{ lat: number; lng: number }>;
  fitKey: string;
  onStampView?: (map: Leaflet) => void;
};

const AutoFitMapView = dynamic<AutoFitMapViewProps>(
  async () => {
    const { useMap } = await import("react-leaflet");
    const { latLngBounds } = await import("leaflet");

    /**
     * 表示対象ポイントに合わせて地図表示範囲を自動調整する。
     *
     * @param props - 自動フィット設定
     * @returns 描画要素なし
     */
    function AutoFitMapViewInner({ points, fitKey, onStampView }: AutoFitMapViewProps) {
      const map = useMap();
      const pointsRef = useRef(points);

      useEffect(() => {
        pointsRef.current = points;
      }, [points]);

      useEffect(() => {
        const nextPoints = pointsRef.current;
        if (nextPoints.length === 0) return;

        if (nextPoints.length === 1) {
          const only = nextPoints[0];
          const targetZoom = Math.min(map.getMaxZoom() ?? 18, 14);
          map.setView([only.lat, only.lng], targetZoom, { animate: false });
          return;
        }

        const bounds = latLngBounds(
          nextPoints.map((point) => [point.lat, point.lng] as [number, number]),
        );
        map.fitBounds(bounds, {
          animate: false,
          padding: [24, 24],
          // 近接スポットを選びやすい縮尺まで拡大する。
          maxZoom: 16,
        });
      }, [fitKey, map]);

      useEffect(() => {
        if (!onStampView) return;
        /**
         * 最新の縮尺を親へ渡す。
         * @returns なし
         * @example refresh();
         */
        const refresh = () => onStampView(map);
        refresh();
        map.on("zoomend", refresh);
        return () => { map.off("zoomend", refresh); };
      }, [map, onStampView]);

      return null;
    }

    return AutoFitMapViewInner;
  },
  { ssr: false },
);

type Props = {
  center: { lat: number; lng: number };
  zoom?: number;
  autoFit?: boolean;
  spots: Spot[];
  showUser?: boolean;
  /** 詳細内ではページのスクロールを優先し、地図操作は全画面へ委ねる。 */
  embedded?: boolean;
  showImages?: boolean;
  showDetailLinks?: boolean;
  visitedSpotIds?: number[];
  stampProgressKnown?: boolean;
  userPosition?: { lat: number; lng: number } | null;
  /** スポットへのルート検索リクエスト時に呼ばれるコールバック */
  onRouteRequest?: (
    destination: { lat: number; lng: number },
    trigger?: HTMLElement,
  ) => void;
};

/**
 * Leaflet 地図コンポーネント
 *
 * スポットマーカーの表示、ユーザー現在地表示、ルート検索導線を提供する。
 *
 * @param props.center - 地図中心座標
 * @param props.zoom - ズームレベル
 * @param props.autoFit - 全地点に合わせて中心と縮尺を変更するか
 * @param props.spots - マーカー表示するスポット配列
 * @param props.embedded - 詳細ページ用の操作しないコンパクト地図
 * @param props.showUser - ユーザー現在地マーカーの表示有無
 * @param props.showImages - ポップアップ画像の取得・表示有無
 * @param props.showDetailLinks - 実スポット詳細へのリンク表示有無
 * @param props.userPosition - ユーザー現在地座標
 * @param props.onRouteRequest - ルート検索リクエスト時のコールバック
 * @param props.visitedSpotIds - スタンプ表示時の取得済みID。指定時は専用の印を使う
 * @param props.stampProgressKnown - 本人の進捗が取得済みか
 * @returns LeafletMap コンポーネント
 * @example <LeafletMap center={center} spots={spots} showUser={false} visitedSpotIds={[]} />
 */
export function LeafletMap({
  center,
  zoom = 8,
  autoFit = true,
  spots,
  showUser = true,
  embedded = false,
  showImages = true,
  showDetailLinks = true,
  userPosition,
  onRouteRequest,
  visitedSpotIds,
  stampProgressKnown = false,
}: Props) {
  const [tileFailed, setTileFailed] = useState(false);
  const [tileAttempt, setTileAttempt] = useState(0);
  const markers = useMemo(() => spots ?? [], [spots]);
  const [locatedUserPos, setLocatedUserPos] = useState<{ lat: number; lng: number } | null>(
    null,
  );
  const userPos = userPosition ?? locatedUserPos;
  const [defaultIcon, setDefaultIcon] = useState<Icon | null>(null);
  const [stampIcons, setStampIcons] = useState<{
    group: (count: number) => DivIcon;
    target: DivIcon;
    earned: DivIcon;
  } | null>(null);
  const [userIcon, setUserIcon] = useState<DivIcon | null>(null);
  const centerKey = `${center.lat.toFixed(6)}:${center.lng.toFixed(6)}`;
  const [stampView, setStampView] = useState<{ map: Leaflet; zoom: number } | null>(null);
  /**
   * スタンプ地図の表示縮尺を記録する。
   * @param map - 操作中の地図
   * @returns なし
   * @example updateStampView(map);
   */
  const updateStampView = useCallback((map: Leaflet) => setStampView({ map, zoom: map.getZoom() }), []);
  const stampMode = visitedSpotIds !== undefined;
  const markerGroups = useMemo(() => {
    if (!stampMode || !stampView) return markers.map(spot => [spot]);
    // 表示座標で重なる印は一つにまとめ、拡大時に元の地点へ戻す。
    const groups: { x: number; y: number; spots: Spot[] }[] = [];
    for (const spot of markers) {
      const { x, y } = stampView.map.project([spot.lat, spot.lng], stampView.zoom);
      const match = groups.find(group => Math.abs(group.x - x) < 32 && Math.abs(group.y - y) < 32);
      if (match) match.spots.push(spot);
      else groups.push({ x, y, spots: [spot] });
    }
    return groups.map(group => group.spots);
  }, [markers, stampMode, stampView]);
  const markerImagePaths = useMemo(
    () =>
      showImages
        ? markers.map(
            (spot) => spot.image_thumb_path ?? spot.image_path ?? null,
          )
        : [],
    [markers, showImages],
  );
  const resolvedImageMap = useResolvedStorageUrls(markerImagePaths, "image");

  useEffect(() => {
    let cancelled = false;
    import("leaflet").then(({ Icon, divIcon }) => {
      if (cancelled) return;
      setStampIcons({
        /**
         * 重なる地点数を表示する。
         * @param count - グループ内の施設数
         * @returns 地図の印
         * @example stampIcons.group(3);
         */
        group: count => divIcon({
          className: "stamp-map-marker",
          html: `<span style="display:grid;place-items:center;width:30px;height:30px;border:2px solid #205442;border-radius:50%;background:#fff;color:#205442;font-size:16px;font-weight:bold">${count}<span class="sr-only">件のスポット</span></span>`,
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        }),
        target: divIcon({
          className: "stamp-map-marker",
          html: '<span style="display:grid;place-items:center;width:30px;height:30px;border:2px solid #205442;border-radius:50%;background:#fff;color:#205442;font-size:20px">○</span>',
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        }),
        earned: divIcon({
          className: "stamp-map-marker",
          html: '<span style="display:grid;place-items:center;width:30px;height:30px;border:2px solid #fff;border-radius:50%;background:#205442;color:#fff;font-size:20px">✓</span>',
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        }),
      });
      setDefaultIcon(
        new Icon({
          iconUrl: markerIcon.src,
          shadowUrl: markerShadow.src,
          iconSize: [25, 41],
          iconAnchor: [12, 41],
        }),
      );
      setUserIcon(
        divIcon({
          className: "user-marker",
          html: `<div style="width:18px;height:18px;border-radius:50%;background:#e53935;box-shadow:0 0 0 6px rgba(229,57,53,0.25);border:2px solid white;"></div>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (userPosition) return;
    if (!showUser || typeof navigator === "undefined" || !navigator.geolocation)
      return;
    let cancelled = false;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!cancelled) setLocatedUserPos({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        // silently ignore
      },
      { enableHighAccuracy: true, timeout: 5000 },
    );
    return () => { cancelled = true; };
  }, [showUser, userPosition]);

  const markerPointsKey = useMemo(
    () =>
      markers
        .map(
          (spot) => `${spot.id}:${spot.lat.toFixed(6)}:${spot.lng.toFixed(6)}`,
        )
        .join("|"),
    [markers],
  );
  const fitUserPos = useMemo(
    () => (userPos ? { lat: userPos.lat, lng: userPos.lng } : null),
    [userPos],
  );
  const fitKey = useMemo(
    () => `${markerPointsKey}|user:${showUser && fitUserPos ? "1" : "0"}`,
    [fitUserPos, markerPointsKey, showUser],
  );
  const fitPoints = useMemo(() => {
    const points = markers.map((spot) => ({ lat: spot.lat, lng: spot.lng }));
    if (showUser && fitUserPos) {
      points.push(fitUserPos);
    }
    return points;
  }, [fitUserPos, markers, showUser]);

  return (
    <div
      className={`relative z-0 isolate w-full overflow-hidden rounded-2xl border border-app-line/10 ${embedded ? "" : "shadow-xl ring-1 ring-white/10"}`}
      onFocusCapture={({ target }) => {
        // Firefoxでは一部だけ見えている地図へTabで入ってもスクロールされない。
        if (target.matches(".leaflet-container:focus-visible")) {
          target.scrollIntoView({ block: "center", inline: "nearest" });
        } else if (target.matches(".leaflet-marker-icon:focus-visible")) {
          // WebKitの自動スクロールとLeafletによる印の移動を待って地図を中央へ戻す。
          requestAnimationFrame(() => {
            if (target === document.activeElement) {
              target.closest(".leaflet-container")?.scrollIntoView({ block: "center", inline: "nearest" });
            }
          });
        }
      }}
    >
      <MapContainer
        key={`${centerKey}:${autoFit}`}
        center={[center.lat, center.lng]}
        zoom={zoom}
        className={embedded ? "h-64 w-full" : "h-[60vh] w-full"}
        scrollWheelZoom={!embedded}
        dragging={!embedded}
        touchZoom={!embedded}
        doubleClickZoom={!embedded}
        boxZoom={!embedded}
        keyboard={!embedded}
        zoomControl={!embedded}
      >
        <TileLayer key={tileAttempt} url={MAP_TILE_URL} attribution={MAP_TILE_ATTRIBUTION} eventHandlers={{ tileerror: () => setTileFailed(true) }} />
        {autoFit && <AutoFitMapView points={fitPoints} fitKey={fitKey} onStampView={stampMode ? updateStampView : undefined} />}
        {markerGroups.map(([spot, ...nearby]) => {
          const imagePath = showImages
            ? (spot.image_thumb_path ?? spot.image_path ?? null)
            : null;
          const imageUrl = imagePath
            ? (resolvedImageMap.get(imagePath) ?? getImageUrl(imagePath))
            : null;
          const stampStatus =
            visitedSpotIds === undefined
              ? null
              : stampProgressKnown && visitedSpotIds.includes(spot.id)
                ? "取得済み"
                : "対象スポット";
          const icon =
            stampStatus && stampIcons
              ? nearby.length ? stampIcons.group(nearby.length + 1)
                : stampStatus === "取得済み" ? stampIcons.earned : stampIcons.target
              : defaultIcon;
          const title = `${spot.name}${stampStatus ? `（${stampStatus}）` : ""}`;
          return (
            <MapMarker
              // Leafletのtitleは生成時設定なので、取得状態が変わった印を作り直す。
              key={`${spot.id}:${stampStatus ?? "spot"}`}
              position={[spot.lat, spot.lng]}
              title={title}
              alt={nearby.length ? `${title}ほか、計${nearby.length + 1}件のスポット` : title}
              zIndexOffset={stampStatus === "取得済み" ? 1000 : 0}
              {...(icon ? { icon } : {})}
            >
              <div className={nearby.length ? "max-h-48 space-y-1 overflow-y-auto text-sm" : "space-y-1 text-sm"}>
                <p className="font-semibold">{spot.name}</p>
                {stampStatus && <p>{stampStatus}</p>}
                {imageUrl && (
                  <img
                    src={imageUrl}
                    alt={spot.name}
                    className="h-20 w-full rounded-lg object-cover"
                  />
                )}
                {spot.reference_url && (
                  <ConfirmedExternalLink
                    className="text-emerald-700 underline underline-offset-2"
                    href={spot.reference_url}
                  >
                    関連リンク
                  </ConfirmedExternalLink>
                )}
                <div className="flex items-center gap-2">
                  {showDetailLinks && (
                    <a
                      className="text-emerald-700 underline text-sm"
                      href={getSpotHref(spot)}
                    >
                      詳細を見る
                    </a>
                  )}
                  {onRouteRequest && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={(event) =>
                        onRouteRequest(
                          { lat: spot.lat, lng: spot.lng },
                          event.currentTarget,
                        )
                      }
                    >
                      ルート検索
                    </Button>
                  )}
                </div>
                {nearby.map(other => (
                  <div key={other.id} className="border-t pt-2">
                    <p className="font-semibold">{other.name}</p>
                    <p>{stampProgressKnown && visitedSpotIds?.includes(other.id) ? "取得済み" : "対象スポット"}</p>
                    {other.reference_url && <ConfirmedExternalLink className="block underline" href={other.reference_url}>関連リンク</ConfirmedExternalLink>}
                    {showDetailLinks && <a className="block underline" href={getSpotHref(other)}>詳細を見る</a>}
                  </div>
                ))}
              </div>
            </MapMarker>
          );
        })}
        {userPos && userIcon && (
          <MapMarker position={[userPos.lat, userPos.lng]} icon={userIcon} alt="現在地">
            <div className="text-sm font-semibold text-emerald-700">現在地</div>
          </MapMarker>
        )}
      </MapContainer>
      {tileFailed && (
        <div className="bg-app-surface px-3 py-2 text-sm text-app-ink-strong shadow-sm">
          <p role="status">地図を読み込めません。ルート検索をご利用ください。</p>
          <Button size="sm" variant="outline" onClick={() => { setTileFailed(false); setTileAttempt(value => value + 1); }}>地図を再読み込み</Button>
        </div>
      )}
    </div>
  );
}
