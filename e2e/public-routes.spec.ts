import { expect, test } from "./fixtures";
import snapshot from "../src/lib/exhibitions.json";
import { getCurrentDateKey } from "../src/lib/eventFilters";

// ルートごとに新しいcontextを使い、前ページの遷移・SW状態を持ち越さない。
// 同じcontextでの実遷移はnavigation.spec.tsとpwa.spec.tsで別途検証する。
test("guest can access home", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("岩手の旅先");
});

test("guest can access map without a configured database", async ({ page }) => {
  await page.goto("/map");
  await expect(page.getByText("スポット情報を取得できないため、サンプルを表示しています。")).toBeVisible();
  await expect(page.locator(".leaflet-container")).toBeVisible();
  await expect(page.locator(".leaflet-marker-icon").first()).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { name: "地図", level: 1 })).toBeVisible();
});

test("guest can access search", async ({ page }) => {
  await page.goto("/search");
  const main = page.getByRole("main");
  await expect(main.getByPlaceholder("スポット名、キーワードで検索...")).toBeVisible();
  await expect(main.getByText("旅先のヒント", { exact: true })).toBeVisible();
});

test("イベントを探す導線と再読み込みでイベントタブを開く", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "イベントを探す" }).click();
  await expect(page).toHaveURL(/\/search\?tab=event$/);
  await expect(page.getByRole("button", { name: "イベント", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("もうすぐ開催", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "イベント", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.goto("/search?tab=unknown");
  await expect(page.getByRole("button", { name: "スポット", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("guest can access camera", async ({ page }) => {
  await page.goto("/camera");
  await expect(page.getByRole("main").getByRole("heading", { name: "カメラ", level: 1 })).toBeVisible();
});

test("guest can access stamps", async ({ page }) => {
  await page.goto("/stamps");
  await expect(page.getByRole("main").getByRole("heading", { name: "スタンプ", level: 1 })).toBeVisible();
});

test("legacy routes redirect to new public routes", async ({ page }) => {
  await page.goto("/spot?focus=1");
  await expect(page).toHaveURL(/\/map\?focus=1$/);
  await expect(page.getByRole("main").getByRole("heading", { name: "地図", level: 1 })).toBeVisible();
});

test("secret workspace rejects unauthenticated users", async ({ page }) => {
  // Next.jsのstreaming notFoundはHTTP 200でも404画面を返す。
  await page.goto("/studio");
  await expect(page.getByRole("main").getByRole("heading", { name: "ページが見つかりません", exact: true })).toBeVisible();
});

test("guest session endpoint is healthy", async ({ request }) => {
  const response = await request.get("/api/auth/session");
  expect(response.status()).toBe(200);
  expect(await response.json()).toBeNull();
});

test.describe("OSMタイルの再読み込み", () => {
  test.use({ serviceWorkers: "block" });
  test("接続失敗後に再読み込みでき、スポット操作を維持する", async ({ page }) => {
    await page.addInitScript(() => { Reflect.deleteProperty(Navigator.prototype, "serviceWorker"); });
    let unavailable = true;
    await page.route("**/tile.openstreetmap.org/**", route => unavailable
      ? route.fulfill({ status: 503, body: "Unavailable" })
      : route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1kAAAAASUVORK5CYII=", "base64") }));
    await page.goto("/map");
    await expect(page.getByText("地図を読み込めません。ルート検索をご利用ください。")).toBeVisible();
    unavailable = false;
    await page.getByRole("button", { name: "地図を再読み込み" }).click();
    await expect(page.getByText("地図を読み込めません。ルート検索をご利用ください。")).toHaveCount(0);
    await expect.poll(() => page.locator(".leaflet-tile-loaded").count()).toBeGreaterThan(0);
    await expect(page.getByTitle("盛岡城跡公園", { exact: true })).toBeVisible();
    await expect(page.getByTitle("盛岡城跡公園", { exact: true })).toHaveAccessibleName(/盛岡城跡公園/);
    await page.getByTitle("盛岡城跡公園", { exact: true }).click();
    await expect(page.locator(".leaflet-popup").getByRole("button", { name: "ルート検索" })).toBeVisible();
  });
});

test("ホームの開催地から同じ公式日程を検索でき、サンプルを区別する", async ({ page, browserName }) => {
  await page.addInitScript(() => {
    for (const method of ["getCurrentPosition", "watchPosition"]) {
      Object.defineProperty(navigator.geolocation, method, {
        value: () => sessionStorage.setItem("eventLocationRequested", method),
      });
    }
  });
  const today = getCurrentDateKey();
  const published = snapshot.events.filter(event => !event.cancelled);
  const active = published.filter(event => event.end_date >= today);
  await page.goto("/");
  const map = page.getByRole("region", { name: "イベント開催地" });
  const rows = page.locator('li[id^="home-event-"]');
  await expect(rows.getByRole("link", { name: "公式情報" })).toHaveCount(active.length);
  if (active.length) {
    const marker = map.locator(".leaflet-marker-icon");
    await expect(marker).toHaveText(String(active.length));
    await marker.click();
    const links = map.locator(".leaflet-popup-content a");
    await expect(links).toHaveCount(active.length);
    for (const event of active) {
      const row = rows.filter({ has: page.getByRole("heading", { name: event.title, exact: true }) });
      await expect(row.getByRole("link", { name: "公式情報" })).toHaveAttribute("href", event.url);
      const link = links.filter({ hasText: event.title });
      await expect(link).toHaveAttribute("href", `#${await row.getAttribute("id")}`);
      await expect(link).toContainText(`${event.start_date}〜${event.end_date}`);
    }
    await expect(marker).toHaveAccessibleName(/岩手県立美術館/);
    await links.first().click();
    await expect(page.locator("li:target")).toBeInViewport();
    // Enter による再移動も、リンクを押す前には未選択の状態から確認する。
    await page.evaluate(() => { location.hash = ""; });
    await expect(page.locator("li:target")).toHaveCount(0);
    await map.locator(".leaflet-popup-close-button").click();
    await expect(links).toHaveCount(0);
    await marker.press("Enter");
    await expect(links.first()).toBeVisible();
    if (!await links.first().evaluate(el => el === document.activeElement)) {
      await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
    }
    await expect(links.first()).toBeFocused();
    const destination = await links.first().getAttribute("href");
    await page.keyboard.press("Enter");
    await expect.poll(() => new URL(page.url()).hash).toBe(destination);
    await expect(page.locator("li:target")).toBeInViewport();
  } else {
    // 全日程が終了した後も、架空のピンを置かず、過去の公式日程は検索できる。
    await expect(map).toHaveCount(0);
  }
  expect(await page.evaluate(() => sessionStorage.getItem("eventLocationRequested"))).toBeNull();
  const initialTitles = (await rows.getByRole("heading").allTextContents()).slice(0, 4);
  await page.getByRole("link", { name: "イベントを探す" }).click();
  await expect(page).toHaveURL(/\/search\?tab=event$/);
  const keyword = page.getByRole("textbox", { name: "スポット・イベントのキーワード" });
  const target = active[0] ?? published[0];
  await expect(page.locator("main .card-grid h2")).toHaveText(initialTitles);
  expect(initialTitles).toHaveLength(Math.min(active.length + 3, 4));
  await keyword.click();
  await expect(keyword).toBeFocused();
  await keyword.fill("岩手県立美術館");
  await expect(page.getByRole("link", { name: "公式情報" })).toHaveCount(published.length);
  for (const event of published) {
    await expect(page.getByRole("heading", { name: event.title, exact: true })).toBeVisible();
  }
  await keyword.fill(target.title);
  await expect(page.getByText(/イベント: 1 件/)).toBeVisible();
  await expect(page.getByRole("heading", { name: target.title, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "公式情報" })).toHaveAttribute("href", target.url);
  await expect(page.getByRole("main")).toContainText(getCurrentDateKey(new Date(snapshot.fetchedAt)));
  await expect(page.getByRole("main")).toContainText(target.end_date);
  await expect(page.getByRole("main").locator("img")).toHaveCount(0);
  await keyword.fill("週末ナイトマーケット");
  await expect(page.getByRole("heading", { name: "【サンプル】盛岡週末ナイトマーケット" })).toBeVisible();
  await expect(page.getByRole("link", { name: "公式情報" })).toHaveCount(0);
});
