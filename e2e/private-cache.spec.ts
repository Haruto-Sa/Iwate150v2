import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let server: Server;
let directory: string;
let origin: string;
const signedImage = "/storage/v1/object/sign/bucket/images/test.png?token=example";
const publicImages = ["/images/test.png", "/storage/v1/object/public/bucket/images/test.png"];
let signedImages: string[];

test.beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "iwate-sw-test-"));
  // 製品のWorkerと本番用キャッシュ規則をそのまま使い、プリキャッシュだけ空にする。
  execFileSync("bun", ["build", "src/app/sw.ts", "--target=browser", "--define", 'process.env.NODE_ENV="production"',
    "--define", "self.__SW_MANIFEST=[]", "--outfile", join(directory, "sw.js")], { timeout: 30_000 });
  const worker = await readFile(join(directory, "sw.js"));
  server = createServer((request, response) => {
    const url = new URL(request.url!, "http://localhost");
    if (url.pathname === "/sw.js") {
      response.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" });
      response.end(worker);
      return;
    }
    if (url.pathname.endsWith(".png") || url.pathname === "/_next/image") {
      response.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" });
      response.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1kAAAAASUVORK5CYII=", "base64"));
      return;
    }
    const privatePage = url.pathname === "/studio" || url.pathname.startsWith("/studio/");
    const loggedIn = request.headers.cookie?.includes("fixture-session=admin");
    response.writeHead(privatePage && !loggedIn ? 401 : 200, {
      "Content-Type": request.headers.rsc === "1" ? "text/x-component" : "text/html",
      "Cache-Control": privatePage ? "private, no-store" : "public, max-age=60",
    });
    response.end(privatePage ? (loggedIn ? "PRIVATE_CANARY" : "UNAUTHORIZED") : "<h1>PUBLIC</h1>");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server port");
  origin = `http://127.0.0.1:${address.port}`;
  signedImages = [signedImage, `/_next/image?url=${encodeURIComponent(origin + signedImage)}&w=640&q=75`];
});

test.afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  if (directory) await rm(directory, { recursive: true, force: true });
});

/**
 * テスト用originで製品のService Workerを有効にする。
 * @param page - 分離されたテストページ
 * @returns 制御開始まで待つPromise
 * @example await activateWorker(page);
 */
async function activateWorker(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
}

test("管理画面のHTML・RSC・prefetchを保存せずログアウト後のオフラインで返さない", async ({ page, context }) => {
  await page.goto(origin);
  await activateWorker(page);
  await context.addCookies([{ name: "fixture-session", value: "admin", url: origin }]);
  const paths = ["/studio", "/studio/users?_rsc=normal", "/studio/users?_rsc=prefetch"];
  const results = await page.evaluate(async paths => Promise.all(paths.map(async (path, index) => {
    const headers: Record<string, string> = index ? { RSC: "1" } : {};
    if (index === 2) headers["Next-Router-Prefetch"] = "1";
    return (await fetch(path, { headers })).text();
  })), paths);
  expect(results).toEqual(paths.map(() => "PRIVATE_CANARY"));
  await context.clearCookies();
  await context.setOffline(true);
  const offline = await page.evaluate(async paths => Promise.all(paths.map(async (path, index) => {
    const headers: Record<string, string> = index ? { RSC: "1" } : {};
    if (index === 2) headers["Next-Router-Prefetch"] = "1";
    try { return await (await fetch(path, { headers })).text(); } catch { return "NETWORK_ERROR"; }
  })), paths);
  expect(offline).not.toContain("PRIVATE_CANARY");
  const stored = await page.evaluate(async () => {
    const requests = await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).keys()));
    return requests.flat().map(request => new URL(request.url).pathname);
  });
  expect(stored.some(path => path === "/studio" || path.startsWith("/studio/"))).toBe(false);
});

test("更新時に旧管理画面キャッシュを除去し似た名前の公開ページを保持する", async ({ page }) => {
  await page.goto(origin);
  await page.evaluate(async () => {
    for (const name of ["pages", "pages-rsc", "pages-rsc-prefetch", "legacy-cache"]) {
      const cache = await caches.open(name);
      for (const path of ["/studio", "/studio/users?_rsc=old", "/api/me/favorites", "/studio-public"]) {
        await cache.put(path, new Response(path.startsWith("/studio-public") ? "PUBLIC" : "OLD_PRIVATE_CANARY"));
      }
    }
  });
  await activateWorker(page);
  await expect.poll(() => page.evaluate(async () => {
    const cache = await caches.open("legacy-cache");
    return Boolean(await cache.match("/studio"));
  })).toBe(false);
  for (const name of ["pages", "pages-rsc", "pages-rsc-prefetch", "legacy-cache"]) {
    const paths = await page.evaluate(async name => (await (await caches.open(name)).keys()).map(request => new URL(request.url).pathname), name);
    expect(paths).toEqual(["/studio-public"]);
  }
});

test("管理画面に似た名前の公開ページはオフラインでも再利用できる", async ({ page, context }) => {
  await page.goto(origin);
  await activateWorker(page);
  expect(await page.evaluate(async () => (await fetch("/studio-public")).text())).toContain("PUBLIC");
  await expect.poll(() => page.evaluate(async () => Boolean(await caches.match("/studio-public")))).toBe(true);
  await context.setOffline(true);
  expect(await page.evaluate(async () => (await fetch("/studio-public")).text())).toContain("PUBLIC");
});

test("署名付き画像と変換画像は保存せず、同梱・公開画像だけオフラインで再表示する", async ({ page, context }) => {
  await page.goto(origin);
  await activateWorker(page);
  const paths = [...signedImages, ...publicImages];
  /**
   * fetchと異なり画像用のキャッシュ規則が働くよう、画像要素から読み込む。
   * @param target - オンラインまたはオフラインの検証ページ
   * @returns 各画像をデコードできたかの配列
   * @example await loadImages(page);
   */
  const loadImages = (target: Page) => target.evaluate(paths => Promise.all(paths.map(path => {
    const image = new Image();
    image.src = path;
    return image.decode().then(() => true, () => false);
  })), paths);
  expect(await loadImages(page)).toEqual([true, true, true, true]);
  await expect.poll(() => page.evaluate(paths => Promise.all(paths.map(async path => Boolean(await caches.match(path)))), publicImages)).toEqual([true, true]);
  await page.close();
  const offline = await context.newPage();
  await offline.goto(origin);
  await context.setOffline(true);
  expect.soft(await loadImages(offline)).toEqual([false, false, true, true]);
  expect(await offline.evaluate(paths => Promise.all(paths.map(async path => Boolean(await caches.match(path)))), signedImages)).toEqual([false, false]);
});

test("更新時に旧画像キャッシュの署名付き原本と変換画像だけを消す", async ({ page }) => {
  await page.goto(origin);
  await page.evaluate(async paths => {
    for (const name of ["voja-images", "legacy-cache"]) {
      const cache = await caches.open(name);
      for (const path of paths) await cache.put(path, new Response("OLD_IMAGE"));
    }
  }, [...signedImages, ...publicImages]);
  await activateWorker(page);
  await expect.poll(() => page.evaluate(async () => Promise.all(["voja-images", "legacy-cache"].map(async name =>
    (await (await caches.open(name)).keys()).map(request => new URL(request.url).pathname),
  )))).toEqual([publicImages, publicImages]);
});

test("更新時にSerwistの有効期限から署名付きURLだけを消し、公開画像と地図タイルを保つ", async ({ page }) => {
  await page.goto(origin);
  const tile = "/tiles/1/2/3.png";
  const rows = [...signedImages, ...publicImages, tile].map(path => {
    const cacheName = path === tile ? "voja-leaflet-tiles" : "voja-images";
    const url = origin + path;
    return { id: `${cacheName}|${url}`, cacheName, url, timestamp: Date.now() };
  });
  /**
   * Serwistの期限DBを初回のみ旧データで初期化し、保存された行を読み取る。
   * @param seed - 初回だけ登録する旧版の行
   * @returns キー順の期限記録
   * @example await entries(rows);
   */
  const entries = (seed: typeof rows = []) => page.evaluate(seed => new Promise<typeof seed>((resolve, reject) => {
    const open = indexedDB.open("serwist-expiration", 1);
    open.onerror = () => reject(open.error);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore("cache-entries", { keyPath: "id" });
      store.createIndex("cacheName", "cacheName");
      store.createIndex("timestamp", "timestamp");
      for (const row of seed) store.put(row);
    };
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction("cache-entries").objectStore("cache-entries").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      db.close();
    };
  }), seed);
  expect(await entries(rows)).toHaveLength(rows.length);
  await activateWorker(page);
  await expect.poll(() => entries()).toEqual(rows.slice(signedImages.length));
});
