import { expect, test } from "@playwright/test";

test("公開検索の写真は実際に読み込める", async ({ page }) => {
  await page.goto("/search");
  await page.getByRole("dialog", { name: "検索の使い方" }).getByRole("button", { name: "検索を始める" }).click();
  const image = page.locator('img[src*="_next/image"]').first();
  // 遅延読み込みは画像を表示領域へ入れてから検証する。
  await image.scrollIntoViewIfNeeded();
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(node => {
    const element = node as HTMLImageElement;
    return element.complete && element.naturalWidth > 0;
  })).toBe(true);
  const response = await page.request.get("/images/genres/History.jpg");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/");
});

test("認証APIは外部Originと大きすぎる本文を拒否する", async ({ request }) => {
  const external = await request.post("/api/auth/signin/google", { headers: { origin: "https://foreign.example", "content-type": "application/x-www-form-urlencoded" }, data: "csrfToken=invalid" });
  expect(external.status()).toBe(403);
  expect(external.headers()["cache-control"]).toContain("no-store");
  const oversized = await request.post("/api/auth/signin/google", { headers: { origin: "http://127.0.0.1:3000", "content-type": "application/x-www-form-urlencoded" }, data: "x".repeat(16385) });
  expect(oversized.status()).toBe(413);
  const session = await request.get("/api/auth/session", { headers: { "x-forwarded-host": "foreign.example", "x-forwarded-proto": "https" } });
  expect(session.status()).toBe(200);
  expect(await session.json()).toBeNull();
  expect(session.headers()["cache-control"]).toContain("no-store");
});

test("ログイン画面のnextで外部サイトへ誘導できない", async ({ page }) => {
  await page.route("**/api/auth/session", route => route.fulfill({ json: { user: { id: "A", role: "user" }, expires: "2099-01-01" } }));
  await page.goto("/login?next=%2F%2Fforeign.example");
  await expect(page.getByRole("link", { name: "旅を続ける" })).toHaveAttribute("href", "/");
});

test.describe("Studio の模擬セッション", () => {
  // Worker 経由の GET は page.route を通らず、意図した503が実サーバーの200に変わる。
  test.use({ serviceWorkers: "block" });

  test("Studioはログアウトの確認中も元の内容を隠し、未認証なら再送せずホームへ戻る", async ({ page }) => {
    let posts = 0;
    let offline = true;
    let failures = 0;
    await page.route("**/api/auth/session", route => {
      if (!posts) return route.fulfill({ json: { user: { id: "A" }, expires: "2099-01-01" } });
      if (!offline) return route.fulfill({ json: null });
      failures++;
      return route.fulfill({ status: 503, json: null });
    });
    await page.route("**/api/auth/csrf", route => route.fulfill({ json: { csrfToken: "test-only" } }));
    await page.route("**/api/auth/signout", route => {
      expect(route.request().method()).toBe("POST");
      posts++;
      return route.fulfill({ json: { url: "/studio/access" } });
    });
    await Promise.all([page.waitForResponse("**/api/auth/session"), page.goto("/studio/access")]);
    const heading = page.getByRole("heading", { name: "Operational access" });
    await expect(heading).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("ログアウトを確認できません");
    await expect(heading).toHaveCount(0);
    expect(failures).toBeGreaterThan(0);
    offline = false;
    await page.getByRole("button", { name: "ログアウトを再試行" }).click();
    await expect(page).toHaveURL("/");
    expect(posts).toBe(1);
  });
});
