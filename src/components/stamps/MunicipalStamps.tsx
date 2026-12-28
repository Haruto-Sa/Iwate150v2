"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuthSession } from "@/components/auth/SessionProvider";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { collectMunicipalStamp, deleteMunicipalStamp, fetchMunicipalStamps } from "@/lib/privateUserClient";
import { isFreshMunicipalFix, isMunicipalAccuracy, isStampLocation } from "@/lib/stampProgress";
import type { MunicipalStamp } from "@/lib/types";
import manifest from "../../../data/municipalities/manifest.json";

const RecordMap = dynamic(() => import("./MunicipalStampMap").then(module => module.MunicipalStampMap), { ssr: false });

/**
 * 許可待ちも含めて測位を打ち切る。期限後のコールバックからは保存しない。
 * @returns 測位結果または固定の案内文
 * @example const result = await locateMunicipalStamp();
 */
async function locateMunicipalStamp(): Promise<GeolocationPosition | string> {
  if (!navigator.geolocation) return "このブラウザでは位置情報を利用できません。";
  let timer: number | undefined;
  try {
    const fix = await new Promise<GeolocationPosition>((resolve, reject) => {
      timer = window.setTimeout(() => reject({ code: 3 }), 15_000);
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 });
    });
    const { latitude: lat, longitude: lng, accuracy } = fix.coords;
    if (!isMunicipalAccuracy(accuracy)) return "位置精度が不足しています。屋外で再試行してください。";
    if (!isStampLocation({ lat, lng }) || !isFreshMunicipalFix(fix.timestamp, Date.now())) {
      return "現在地を確認できませんでした。位置情報を取得し直してください。";
    }
    return fix;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code === 1) return "現在地を取得できませんでした。位置情報の利用を許可してください。";
    if (code === 3) return "時間内に現在地を取得できませんでした。もう一度お試しください。";
    return "現在地を取得できませんでした。電波の届く場所で再試行してください。";
  } finally {
    window.clearTimeout(timer);
  }
}

/** @returns 認証した本人だけの市町村収集UI @example <MunicipalStamps /> */
export function MunicipalStamps() {
  const { user, status } = useAuthSession();
  if (status === "loading") return null;
  if (status !== "authenticated" || !user?.id) return <GlassCard title="市町村スタンプ"><Link className="action-link" href="/login?next=%2Fstamps">ログインして33市町村を集める</Link></GlassCard>;
  return <MunicipalCollection key={user.id} identity={user.id} />;
}

/**
 * 利用者変更で破棄される本人記録画面。取得位置をlocalStorageやURLへ残さない。
 * @param props.identity - 開始時本人ID @returns 市町村一覧・取得・削除・地図
 * @example <MunicipalCollection identity="oauth:google:123" />
 */
function MunicipalCollection({ identity }: { identity: string }) {
  const [items, setItems] = useState<MunicipalStamp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveLocation, setSaveLocation] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const mapTrigger = useRef<HTMLButtonElement>(null);
  const active = useRef(true);
  const pending = useRef(false);
  const readVersion = useRef(0);
  useEffect(() => {
    active.current = true;
    const version = ++readVersion.current;
    fetchMunicipalStamps(identity).then(data => {
      if (active.current && version === readVersion.current) setItems(data);
    }).catch(() => {
      if (active.current && version === readVersion.current) setError("市町村の記録を確認できません。");
    });
    return () => { active.current = false; };
  }, [identity]);

  /** @returns 一覧再取得の完了 @example await reload(); */
  async function reload() {
    if (pending.current) return;
    // 初回の応答が遅れて届いても、再取得後の押印や削除を上書きさせない。
    readVersion.current++;
    pending.current = true; setBusy(true); setError(null); setItems(null); setSelected(null);
    try { const data = await fetchMunicipalStamps(identity); if (active.current) setItems(data); }
    catch { if (active.current) setError("市町村の記録を確認できません。"); }
    finally { pending.current = false; if (active.current) setBusy(false); }
  }
  /** @returns 明示取得と保存確認の完了 @example await collect(); */
  async function collect() {
    if (pending.current || !items) return;
    pending.current = true; setBusy(true); setError(null);
    // 今回の操作は選択時の値を使い、次の押印では改めて同意を得る。
    setSaveLocation(false);
    try {
      const position = await locateMunicipalStamp();
      if (!active.current) return;
      if (typeof position === "string") return setError(position);
      const item = await collectMunicipalStamp(identity, position, saveLocation);
      if (active.current) setItems(current => [...(current ?? []).filter(row => row.municipality_code !== item.municipality_code), item]);
    } catch (error) {
      if (!active.current) return;
      const status = error instanceof Error ? error.cause : null;
      if (status === 400) setError("端末の時刻を確認し、岩手県内で市町村の境界から離れて現在地を取得し直してください。");
      else if (status === 401 || status === 409) setError("ページを再読み込みして、ログイン状態を確認してください。");
      else setError("保存結果を確認できません。市町村の記録を再読み込みしてください。");
    } finally { pending.current = false; if (active.current) setBusy(false); }
  }
  /** @param code - 削除する自治体 @returns 削除確認の完了 @example await remove("03201"); */
  async function remove(code: string) {
    if (pending.current || !window.confirm("この市町村のスタンプと取得地点を削除します。元に戻せません。")) return;
    pending.current = true; setBusy(true); setError(null);
    try {
      await deleteMunicipalStamp(identity, code);
      if (active.current) { setItems(current => current?.filter(row => row.municipality_code !== code) ?? null); setSelected(null); }
    } catch { if (active.current) setError("削除結果を確認できません。再試行してください。"); }
    finally { pending.current = false; if (active.current) setBusy(false); }
  }
  const current = items?.find(item => item.municipality_code === selected);
  return <GlassCard title="市町村スタンプ" badge={items ? `${items.length} / 33市町村` : "未確認"}>
    <div className="space-y-4">
      {error && <p role="alert" className="text-app-danger">{error}</p>}
      {!items && !error && <p role="status">市町村の記録を確認しています。</p>}
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 shrink-0" checked={saveLocation} disabled={busy} onChange={event => setSaveLocation(event.target.checked)} />今回の取得地点付近も残す（本人のみ）</label>
      <p className="text-sm">地点は約100m単位に丸めます。地図を開くと、付近の地図画像を外部の地図サービスから取得します。</p>
      <div className="flex flex-wrap gap-3">
        <Button disabled={busy || items === null} onClick={() => void collect()}>{busy ? "確認中…" : "現在地の市町村スタンプを押す"}</Button>
        <Button variant="outline" disabled={busy} onClick={() => void reload()}>市町村の記録を再読み込み</Button>
      </div>
      {current?.approximate_lat != null && current.approximate_lng != null && <div className="space-y-2">
        <Button variant="outline" onClick={() => { setSelected(null); mapTrigger.current?.focus(); }}>地点の地図を閉じる</Button>
        <RecordMap key={current.id} lat={current.approximate_lat} lng={current.approximate_lng} name={manifest.municipalities.find(city => city.code === selected)?.name ?? "市町村"} />
      </div>}
      {items && <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {manifest.municipalities.map(city => {
          const item = items.find(row => row.municipality_code === city.code);
          return <li key={city.code} className="min-w-0 rounded-xl border border-app-line-soft p-3">
            <h3 className="font-display text-lg">{city.name}</h3>
            <p>{item ? item.collected_on : "未取得"}</p>
            {item && <div className="mt-2 flex flex-wrap gap-2">
              {item.approximate_lat != null && item.approximate_lng != null && <Button variant="outline" disabled={busy}
                aria-label={`${city.name}の取得地点付近を見る`}
                aria-controls={selected === city.code ? "municipal-stamp-map" : undefined}
                onClick={event => {
                  mapTrigger.current = event.currentTarget;
                  if (selected !== city.code) return setSelected(city.code);
                  // 同じ地図を選び直した時はタイルを再取得せず表示位置だけ戻す。
                  const map = document.getElementById("municipal-stamp-map");
                  map?.focus({ preventScroll: true });
                  map?.scrollIntoView({ block: "center" });
                }}>地図で見る</Button>}
              <Button variant="outline" disabled={busy} onClick={() => void remove(city.code)} aria-label={`${city.name}のスタンプを削除`}>削除</Button>
            </div>}
          </li>;
        })}
      </ul>}
    </div>
  </GlassCard>;
}
