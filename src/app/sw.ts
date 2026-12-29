/// <reference no-default-lib="true" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { CacheFirst, ExpirationPlugin, NetworkFirst, NetworkOnly, Serwist } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

/**
 * Supabase / API / Next data request を判定する。
 *
 * @param url - 判定対象 URL
 * @returns NetworkFirst にしたい request なら true
 * @example
 * isNetworkFirstApiRequest(new URL("https://example.supabase.co/rest/v1/spots"));
 */
function isNetworkFirstApiRequest(url: URL): boolean {
  return (
    url.hostname.endsWith(".supabase.co") ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_next/data/")
  );
}

/**
 * Leaflet タイル request を判定する。
 *
 * @param url - 判定対象 URL
 * @returns タイル request なら true
 * @example
 * isLeafletTileRequest(new URL("https://tile.openstreetmap.org/1/2/3.png"));
 */
function isLeafletTileRequest(url: URL): boolean {
  return (
    url.hostname.includes("openstreetmap.org") ||
    url.hostname.includes("cartocdn.com")
  );
}

const SIGNED_STORAGE_PATH = /^\/storage\/v1\/(?:object|render\/image)\/sign\//;

/**
 * 署名付きStorage画像・同一originのAPI・管理画面を保存対象から外す。
 * @param url - リクエストURL
 * @returns 保存・再利用してはいけないURLならtrue
 * @example isPrivateUrl(new URL("/studio/events?_rsc=example", self.location.origin));
 */
function isPrivateUrl(url: URL): boolean {
  if (SIGNED_STORAGE_PATH.test(url.pathname)) return true;
  if (url.origin !== self.location.origin) return false;
  if (url.pathname === "/_next/image") {
    // Next Image経由では署名と有効期限が元の画像URLに含まれる。
    const source = url.searchParams.get("url");
    if (!source) return true;
    try {
      return SIGNED_STORAGE_PATH.test(new URL(source, url.origin).pathname);
    } catch {
      return true;
    }
  }
  return url.pathname.startsWith("/api/") || url.pathname === "/studio" || url.pathname.startsWith("/studio/");
}

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    {
      matcher({ request, url }) {
        return request.headers.has("authorization") ||
          isPrivateUrl(url);
      },
      handler: new NetworkOnly({ fetchOptions: { cache: "no-store" } }),
    },
    {
      matcher({ request, url }) {
        return request.destination === "image" && isLeafletTileRequest(url);
      },
      handler: new CacheFirst({
        cacheName: "voja-leaflet-tiles",
        plugins: [
          {
            /** 通信断をLeafletのtileerrorへ返す。@returns キャッシュしない画像取得失敗 @example await plugin.handlerDidError(); */
            async handlerDidError() {
              return Response.error();
            },
          },
          new ExpirationPlugin({
            maxEntries: 100,
            maxAgeSeconds: 30 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    {
      matcher({ request, url }) {
        return request.destination === "image" && !isLeafletTileRequest(url);
      },
      handler: new CacheFirst({
        cacheName: "voja-images",
        plugins: [
          new ExpirationPlugin({
            maxEntries: 100,
            maxAgeSeconds: 30 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    {
      matcher({ request, url }) {
        return request.method === "GET" && isNetworkFirstApiRequest(url);
      },
      handler: new NetworkFirst({
        cacheName: "voja-network-data",
        networkTimeoutSeconds: 5,
        plugins: [
          new ExpirationPlugin({
            maxEntries: 80,
            maxAgeSeconds: 24 * 60 * 60,
          }),
        ],
      }),
    },
    ...defaultCache,
  ],
  fallbacks: {
    entries: [
      {
        url: "/offline",
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

/**
 * Serwist 9の期限管理にも旧URLが残る。既存のキャッシュ情報だけを対象にする。
 * @returns 期限管理レコードの確認と削除の完了
 * @example await clearPrivateCacheMetadata();
 */
async function clearPrivateCacheMetadata(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const name = "serwist-expiration";
  if (indexedDB.databases && !(await indexedDB.databases()).some(db => db.name === name)) return;

  await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(name);
    // 初回起動時や別タブで削除済みの場合、空のDBを作るとSerwistの初期化を妨げる。
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      if (db.version !== 1 || !db.objectStoreNames.contains("cache-entries")) {
        db.close();
        return resolve();
      }
      const tx = db.transaction("cache-entries", "readwrite");
      db.close();
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const entries = tx.objectStore("cache-entries").openCursor();
      entries.onsuccess = () => {
        const entry = entries.result;
        if (!entry) return;
        const url = entry.value?.url;
        try {
          if (typeof url === "string" && isPrivateUrl(new URL(url))) entry.delete();
        } catch {
          // URLとして判別できない古いレコードは変更せず、次の行を調べる。
        }
        entry.continue();
      };
    };
  });
}

// 旧版が保存した署名画像・認証API・管理画面のHTML/RSC応答を更新時に除去する。
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // 旧版が個人REST応答を含めていたキャッシュは丸ごと破棄する。
    await caches.delete("voja-network-data");
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const url = new URL(request.url);
        if (isPrivateUrl(url)) {
          await cache.delete(request);
        }
      }
    }
    // IndexedDBが利用できない環境でも新しい非キャッシュ規則を有効にする。
    await clearPrivateCacheMetadata().catch(() => {});
  })());
});

serwist.addEventListeners();
