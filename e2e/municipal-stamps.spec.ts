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
  page.once("dialog", dialog => dialog.accept());
  await section.getByRole("button", { name: "一戸町のスタンプを削除" }).click();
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
