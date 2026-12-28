import type { Route } from "@playwright/test";
import { expect, test } from "./fixtures";
import type { MunicipalStamp } from "../src/lib/types";
test.use({ serviceWorkers: "block" });

test("市町村の取得・地点の同意・再読込・地図・削除", async ({ page, isMobile }, testInfo) => {
  const items: MunicipalStamp[] = [];
  const bodies: Record<string, unknown>[] = [];
  await page.route("**/api/auth/session", route => route.fulfill({ json: { user: { id: "A", role: "user" }, expires: "2099-01-01" } }));
  await page.route("**/api/me/stamps*", route => route.fulfill({ json: { items: [], nextOffset: null } }));
  await page.route("**/api/me/municipal-stamps", async route => {
    const request = route.request();
    expect(request.headers()["x-session-user"]).toBe("A");
    if (request.method() === "GET") return route.fulfill({ json: { items } });
    const body = request.postDataJSON(); bodies.push(body);
    if (request.method() === "DELETE") { items.length = 0; return route.fulfill({ json: { success: true } }); }
    const item = { id: 1, municipality_code: "03524", collected_on: "2026-11-30", approximate_lat: body.saveLocation ? 39.701 : null, approximate_lng: body.saveLocation ? 141.154 : null };
    items.push(item);
    return route.fulfill({ json: { item } });
  });
  await page.addInitScript(() => Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
    watchPosition: () => sessionStorage.setItem("watchPosition", "true"),
    getCurrentPosition: (success: PositionCallback) => {
      sessionStorage.setItem("locationCount", String(Number(sessionStorage.getItem("locationCount")) + 1));
      success({ coords: { latitude: 39.701234, longitude: 141.154321, accuracy: 20 }, timestamp: Date.now() } as GeolocationPosition);
    },
  } }));

  let unavailable = true;
  await page.route("**/tile.openstreetmap.org/**", route => unavailable
    ? route.fulfill({ status: 503, body: "Unavailable" })
    : route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1kAAAAASUVORK5CYII=", "base64") }));
  await page.goto("/stamps");
  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "市町村スタンプ", exact: true }) });
  await expect(section.getByRole("heading", { level: 3 })).toHaveCount(33);
  await expect(section.getByRole("checkbox")).not.toBeChecked();
  await section.getByRole("checkbox").check();
  await section.getByRole("button", { name: "現在地の市町村スタンプを押す", exact: true }).click();
  await expect(section.getByText("1 / 33市町村", { exact: true })).toBeVisible();
  expect(bodies[0]).toMatchObject({ saveLocation: true, lat: 39.701234, accuracy: 20 });
  expect(bodies[0]).not.toHaveProperty("user_id");
  await expect(section.getByRole("checkbox")).not.toBeChecked();
  await page.reload();
  const showMap = section.getByRole("button", { name: "一戸町の取得地点付近を見る" });
  await showMap.click();
  const map = section.getByRole("region", { name: "一戸町の取得地点付近の地図" });
  await expect(map).toBeFocused();
  const failure = section.getByRole("alert").filter({ hasText: "地図を読み込めません" });
  await expect(failure).toBeVisible();
  await expect(map).toBeInViewport({ ratio: 0.5 });
  if (isMobile) await expect(map.locator(".leaflet-container")).toHaveCSS("touch-action", /auto|pan-y|manipulation/);
  unavailable = false;
  await section.getByRole("button", { name: "地図を再読み込み" }).click();
  await expect(map.locator(".leaflet-tile-loaded").first()).toBeVisible();
  await expect(failure).toHaveCount(0);
  await expect(map).toBeFocused();
  await showMap.click();
  await expect(map).toBeInViewport({ ratio: 0.5 });
  await expect(map).toBeFocused();
  expect(await page.evaluate(() => sessionStorage.getItem("locationCount"))).toBe("1");
  expect(await page.evaluate(() => sessionStorage.getItem("watchPosition"))).toBeNull();
  expect(page.url()).not.toMatch(/39\.701|141\.154/);
  await page.setViewportSize({ width: 320, height: 850 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("municipal-map-320.png"), fullPage: false });
  await section.getByRole("button", { name: "地点の地図を閉じる" }).click();
  await expect(map).toHaveCount(0);
  await expect(showMap).toBeFocused();
  await expect(showMap).toBeInViewport();
  const remove = section.getByRole("button", { name: "一戸町のスタンプを削除" });
  for (const json of [{}, { success: "true" }]) {
    await page.route("**/api/me/municipal-stamps", route => {
      expect(route.request().method()).toBe("DELETE");
      return route.fulfill({ json });
    }, { times: 1 });
    page.once("dialog", dialog => dialog.accept());
    await remove.click();
    await expect(section.getByRole("alert")).toContainText("削除結果を確認できません");
    await expect(section.getByText("1 / 33市町村", { exact: true })).toBeVisible();
    await expect(showMap).toBeVisible();
  }
  page.once("dialog", dialog => dialog.accept());
  await remove.click();
  await expect(section.getByText("0 / 33市町村", { exact: true })).toBeVisible();
  await section.getByRole("button", { name: "現在地の市町村スタンプを押す", exact: true }).click();
  await expect(section.getByText("1 / 33市町村", { exact: true })).toBeVisible();
  expect(bodies.at(-1)?.saveLocation).toBe(false);
  await expect(showMap).toHaveCount(0);
});

test("市町村APIの未認証アクセスは本人記録を返さない", async ({ request }) => {
  const response = await request.get("/api/me/municipal-stamps");
  expect(response.status()).toBe(401);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await response.json()).not.toHaveProperty("items");
});

for (const scenario of [null, "B", "A", "連続復帰"]) {
  const repeated = scenario === "連続復帰";
  const nextUser = repeated ? null : scenario;
  test(`タブ復帰の確認中は地点を隠し、${repeated ? "連続復帰の" : ""}確認後は${nextUser ?? "未ログイン"}の表示に戻る`, async ({ page }) => {
    let resumed = false;
    const pending: Route[] = [];
    const privateRequests: string[] = [];
    const session = { user: { id: "A", role: "user" }, expires: "2099-01-01T00:00:00Z" };
    page.on("request", request => {
      if (resumed && request.url().includes("/api/me/")) privateRequests.push(request.url());
    });
    await page.route("**/api/auth/session", route => {
      if (!resumed) return route.fulfill({ json: session });
      expect(route.request().method()).toBe("GET");
      pending.push(route);
    });
    await page.route("**/api/me/stamps*", route => route.fulfill({ json: { items: [], nextOffset: null } }));
    await page.route("**/api/me/municipal-stamps", route => {
      const user = route.request().headers()["x-session-user"];
      expect(user).toBe(resumed && nextUser ? nextUser : "A");
      const municipality_code = user === "A" ? "03524" : "03201";
      return route.fulfill({ json: { items: [{ id: 1, municipality_code, collected_on: "2026-11-30", approximate_lat: 39.701, approximate_lng: 141.154 }] } });
    });
    await page.route("**/tile.openstreetmap.org/**", route => route.abort());
    await page.goto("/stamps");
    const show = page.getByRole("button", { name: "一戸町の取得地点付近を見る" });
    const map = page.getByRole("region", { name: "一戸町の取得地点付近の地図" });
    await show.click();
    await expect(map).toBeVisible();

    resumed = true;
    /** タブを隠して復帰させる。@returns 表示状態変更の完了 @example await resume(); */
    const resume = () => page.evaluate(() => {
      for (const state of ["hidden", "visible"]) {
        Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
        Object.defineProperty(document, "hidden", { configurable: true, value: state === "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      }
    });
    await resume();
    await expect.poll(() => pending.length).toBe(1);
    await expect(map).toHaveCount(0);
    await expect(show).toHaveCount(0);
    await expect(page.getByText("2026-11-30", { exact: true })).toHaveCount(0);
    if (repeated) {
      await resume();
      const firstDone = page.waitForEvent("requestfinished", req => req === pending[0].request());
      await pending[0].fulfill({ json: session });
      await firstDone;
      // 再確認を直列化する場合、2回目の照会は1回目の応答後に始まる。
      await expect.poll(() => pending.length).toBe(2);
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      expect(privateRequests).toEqual([]);
      await expect(map).toHaveCount(0);
      await expect(show).toHaveCount(0);
      await expect(page.getByText("2026-11-30", { exact: true })).toHaveCount(0);
    }
    await pending.at(-1)!.fulfill({ json: nextUser ? { ...session, user: { ...session.user, id: nextUser } } : null });

    if (nextUser === null) await expect(page.getByRole("link", { name: "ログインして33市町村を集める" })).toBeVisible();
    else if (nextUser === "B") await expect(page.getByRole("button", { name: "盛岡市の取得地点付近を見る" })).toBeVisible();
    else await expect(show).toBeVisible();
    if (nextUser !== "A") await expect(show).toHaveCount(0);
    if (!nextUser) expect(privateRequests).toEqual([]);
    await expect(map).toHaveCount(0);
  });
}

for (const [failure, guidance] of [
  ["拒否", "位置情報の利用を許可"],
  ["タイムアウト", "時間内"],
  ["低精度", "位置精度"],
  [400, "市町村の境界"],
  [401, "ログイン"],
  [409, "ログイン"],
  [503, "保存結果を確認できません"],
] as const) {
  test(`市町村スタンプの失敗（${failure}）に応じて案内し、地点保存の同意を持ち越さない`, async ({ page, baseURL }) => {
    const consent: boolean[] = [];
    await page.route("**/*", route => new URL(route.request().url()).origin === new URL(baseURL!).origin ? route.continue() : route.abort());
    await page.route("**/api/auth/session", route => route.fulfill({ json: { user: { id: "A", role: "user" }, expires: "2099-01-01" } }));
    await page.route("**/api/me/stamps*", route => route.fulfill({ json: { items: [], nextOffset: null } }));
    await page.route("**/api/me/municipal-stamps", route => {
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ json: { items: [] } });
      expect(request.method()).toBe("POST");
      expect(request.headers()["x-session-user"]).toBe("A");
      consent.push(request.postDataJSON().saveLocation);
      if (typeof failure === "number" && consent.length === 1) {
        return route.fulfill({ status: failure, json: { error: "RAW_SERVER_ERROR" } });
      }
      return route.fulfill({ json: { item: {
        id: 1, municipality_code: "03201", collected_on: "2026-12-28", approximate_lat: null, approximate_lng: null,
      } } });
    });
    await page.addInitScript(reason => {
      let first = true;
      Object.defineProperty(navigator, "geolocation", { value: {
        getCurrentPosition(success: PositionCallback, reject: PositionErrorCallback) {
          const initial = first;
          first = false;
          if (initial && (reason === "拒否" || reason === "タイムアウト")) {
            reject({ code: reason === "拒否" ? 1 : 3, message: "RAW_GPS_ERROR" } as GeolocationPositionError);
            return;
          }
          const accuracy = initial && reason === "低精度" ? 101 : 10;
          success({ coords: { latitude: 39.7, longitude: 141.15, accuracy }, timestamp: Date.now() } as GeolocationPosition);
        },
      } });
    }, failure);
    await page.goto("/stamps");
    const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "市町村スタンプ", exact: true }) });
    const check = section.getByRole("checkbox");
    const collect = section.getByRole("button", { name: "現在地の市町村スタンプを押す" });
    const alert = section.getByRole("alert");
    await expect(section.getByText("0 / 33市町村", { exact: true })).toBeVisible();
    await expect(collect).toBeEnabled();
    await expect(check).not.toBeChecked();
    await check.check();
    await expect(check).toBeChecked();
    await collect.click();
    await expect(alert).toBeVisible();
    expect.soft(await alert.innerText()).toContain(guidance);
    await expect(page.locator("body")).not.toContainText(/RAW_(SERVER|GPS)_ERROR/);
    await expect(section.getByText("0 / 33市町村", { exact: true })).toBeVisible();
    await expect(check).not.toBeChecked();
    const sent = typeof failure === "number" ? [true] : [];
    expect(consent).toEqual(sent);
    await collect.click();
    await expect(section.getByText("1 / 33市町村", { exact: true })).toBeVisible();
    await expect(alert).toHaveCount(0);
    expect(consent).toEqual([...sent, false]);
  });
}
