import { expect, test } from "@playwright/test";

test("公開検索の写真は実際に読み込める", async ({ page }) => {
  await page.goto("/search");
  const images = page.locator('img[src*="_next/image"]');
  await expect(images.first()).toBeVisible();
  await expect.poll(async () => images.evaluateAll(nodes => nodes.filter(node => {
    const image = node as HTMLImageElement;
    return image.complete && image.naturalWidth > 0;
  }).length)).toBeGreaterThan(0);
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
