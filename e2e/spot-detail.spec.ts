import { expect, test } from "./fixtures";


test("所在地・保存・共有を表示し、現在地を要求せずルートを確認する", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.geolocation, "getCurrentPosition", {
      value: () => { throw new Error("所在地表示で現在地を取得しない"); },
    });
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/spots/1");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("盛岡城跡公園");
  await expect(page.getByTitle("盛岡城跡公園", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "サンプル（保存対象外）" })).toBeDisabled();
  await expect(page.getByRole("link", { name: "地図を広げる" })).toHaveAttribute("href", "/map?focus=1");
  await page.getByRole("button", { name: "ルート検索", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "外部サイトへ移動します" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("link", { name: "外部サイトを開く" })).toHaveAttribute("href", "https://www.google.com/maps/dir/?api=1&destination=39.699859%2C141.150687");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("遠方のスポットを広げても指定地点が中央に残り、現在地は操作後にだけ取得する", async ({ page }) => {
  await page.addInitScript(() => {
    for (const method of ["getCurrentPosition", "watchPosition"]) {
      Object.defineProperty(navigator.geolocation, method, {
        value: (success: PositionCallback) => {
          sessionStorage.setItem(method, String(Number(sessionStorage.getItem(method)) + 1));
          success({ coords: { latitude: 39.7, longitude: 141.14 } } as GeolocationPosition);
          return 1;
        },
      });
    }
  });
  await page.goto("/spots/2");
  // 地図の遅延描画でリンクが移動するため、詳細のピン表示後に操作する。
  await expect(page.getByTitle("中尊寺 金色堂", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "地図を広げる" }).click();
  await expect(page).toHaveURL(/\/map\?focus=2$/);
  const marker = page.getByTitle("中尊寺 金色堂", { exact: true });
  await expect(marker).toBeVisible();
  /** 指定ピンの位置と縮尺を確認する。@returns 中央に拡大表示中か。地図の再生成中はnull @example await isFocused(); */
  const isFocused = () => page.evaluate(() => {
    // 全域表示の切替で地図ごと再生成されるため、同じ描画時点の地図とピンを参照する。
    const map = document.querySelector(".leaflet-container");
    const pin = map?.querySelector('.leaflet-marker-icon[title="中尊寺 金色堂"]');
    if (!map || !pin) return null;
    const bounds = map.getBoundingClientRect();
    const point = pin.getBoundingClientRect();
    // ピンの先端が中央にあり、実際の表示タイルも街区レベルまで拡大されている。
    const tiles = Array.from(map.querySelectorAll<HTMLImageElement>(".leaflet-tile[src]"));
    if (!bounds.width || !bounds.height || !point.width || !point.height || !tiles.length) return null;
    return Math.abs(point.bottom - (bounds.top + bounds.height / 2)) <= 2 &&
      Math.abs(point.left + point.width / 2 - (bounds.left + bounds.width / 2)) <= 2 &&
      tiles.some(tile => Number(new URL(tile.src).pathname.split("/")[1]) >= 14);
  });
  await expect.poll(isFocused).toBe(true);
  const all = page.getByRole("checkbox", { name: "すべての観光地を表示する" });
  await all.check();
  // 全域へ切り替わり、内陸の中尊寺と沿岸寄りの龍泉洞が同時に地図内へ収まるのを待つ。
  await expect.poll(() => page.evaluate(() => {
    const map = document.querySelector(".leaflet-container");
    if (!map) return null;
    const bounds = map.getBoundingClientRect();
    return ["中尊寺 金色堂", "龍泉洞"].every(title => {
      const pin = map.querySelector(`[title="${title}"]`)?.getBoundingClientRect();
      return pin && pin.left >= bounds.left && pin.right <= bounds.right &&
        pin.bottom >= bounds.top && pin.bottom <= bounds.bottom;
    });
  })).toBe(true);
  await expect.poll(isFocused).toBe(false);
  await all.uncheck();
  await expect.poll(isFocused).toBe(true);
  expect(await page.evaluate(() => [sessionStorage.getItem("getCurrentPosition"), sessionStorage.getItem("watchPosition")])).toEqual([null, null]);
  await page.getByRole("button", { name: "現在地を更新" }).click();
  expect(await page.evaluate(() => [sessionStorage.getItem("getCurrentPosition"), sessionStorage.getItem("watchPosition")])).toEqual(["1", null]);
});

test.describe("地図の通信障害", () => {
  // SWキャッシュで障害注入を迂回しない。SWはpwa.specで別途検証。
  test.use({ serviceWorkers: "block" });
  test("タイル障害時も所在地の代替操作を利用できる", async ({ page }) => {
    // 登録APIだけを遮断するとSerwistの登録が中途半端になるため、非対応環境として検証する。
    await page.addInitScript(() => { Reflect.deleteProperty(Navigator.prototype, "serviceWorker"); });
    await page.route("**/tile.openstreetmap.org/**", (route) => route.fulfill({ status: 503, contentType: "text/plain", body: "Tile unavailable" }));
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/spots/1");
    await expect(page.getByRole("status").filter({ hasText: "地図を読み込めません" })).toBeVisible();
    const marker = page.getByTitle("盛岡城跡公園", { exact: true });
    await marker.focus();
    await expect(marker).toBeFocused();
    const retry = page.getByRole("button", { name: "地図を再読み込み" });
    await expect(retry).toBeVisible();
    await expect.poll(() => marker.evaluate(pin => {
      const rect = pin.getBoundingClientRect();
      return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === pin;
    })).toBe(true);
    await page.getByRole("button", { name: "ルート検索", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });

});

for (const width of [320, 390, 844, 1440]) {
  test(`詳細の操作と地図が${width}pxで収まる`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 900 });
    await page.goto("/spots/1");
    await expect(page.getByTitle("盛岡城跡公園", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "ルート検索", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "キャンセル", exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    const photo = page.getByRole("img", { name: "盛岡城跡公園", exact: true });
    await expect.poll(() => photo.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const widths = await photo.evaluate((image) => ({
      photo: image.getBoundingClientRect().width,
      card: image.closest("section")!.getBoundingClientRect().width,
    }));
    expect(widths.photo).toBeGreaterThan(widths.card - 4);
    await page.screenshot({ path: testInfo.outputPath(`detail-${width}.png`), fullPage: true });
  });
}


test("所在地上のホイール操作でもページをスクロールできる", async ({ page, isMobile }) => {
  test.skip(isMobile, "モバイルのスワイプは実機検証対象。ここではデスクトップのホイールを検証する。");
  await page.goto("/spots/1");
  const map = page.locator(".leaflet-container");
  await expect(page.getByTitle("盛岡城跡公園", { exact: true })).toBeVisible();
  await map.scrollIntoViewIfNeeded();
  await map.hover();
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
});
