import { createHash } from "node:crypto";
import { expect, test } from "./fixtures";
import { mockStampCatalog } from "../src/lib/mockData";

// UIの契約検証。認証・削除結果は差し替え、実DBの削除を実行しない。
test.use({ serviceWorkers: "block" });
test("削除確認のキャンセル・失敗・再試行後のログアウトと旧端末保存の保持", async ({ page }, testInfo) => {
  let authenticated = true;
  let sessionId = "traveler-A";
  const owner = "a".repeat(43);
  const checks: string[] = [];
  let fail = true;
  let deletions = 0;
  let signouts = 0;
  let deleted = false;
  const writes: string[] = [];
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("fixture-ready")) {
      localStorage.setItem("voja_guest_favorites", "[1]");
      sessionStorage.setItem("fixture-ready", "true");
    }
  });
  await page.route("**/api/stamps/catalog", route => route.fulfill({ json: {
    ...mockStampCatalog, isSample: false, spots: mockStampCatalog.spots.map(spot => ({ ...spot, isSample: false })),
  } }));
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: authenticated
    ? { user: { id: sessionId, role: "user" }, expires: "2099-01-01T00:00:00Z" }
    : null }));
  await page.route("**/api/auth/csrf", (route) => route.fulfill({ json: { csrfToken: "test-only" } }));
  await page.route("**/api/auth/signout", (route) => {
    authenticated = false;
    signouts++;
    return route.fulfill({ json: { url: "/account" } });
  });
  await page.route("**/api/me", (route) => {
    expect(route.request().method()).toBe("DELETE");
    expect(route.request().headers()["x-session-user"]).toBe("traveler-A");
    expect(route.request().postDataJSON()).toEqual({ confirmation: "delete" });
    deletions++;
    if (!fail) deleted = true;
    return route.fulfill({ status: fail ? 503 : 200, json: fail ? { error: "unavailable" } : { success: true } });
  });
  await page.route("**/api/me/favorites**", route => {
    const request = route.request();
    expect(request.headers()["x-session-user"]).toBe(sessionId);
    if (new URL(request.url()).pathname === "/api/me/favorites/import-owner") {
      expect(request.method()).toBe("GET");
      expect(request.headers()["x-import-owner"]).toBe(deleted
        ? createHash("sha256").update(`${sessionId}\0${owner}`).digest("hex")
        : undefined);
      checks.push(sessionId);
      return route.fulfill({ json: { owner } });
    }
    if (request.method() !== "GET") {
      writes.push(request.method());
      expect(request.postDataJSON()).toEqual({ spotIds: [1] });
    }
    const items = writes.length && !deleted ? [{ id: 1, spot_id: 1, user_id: 1, created_at: "2026-01-01" }] : [];
    return route.fulfill({ json: { items, nextOffset: null, persistedSpotIds: items.map(item => item.spot_id) } });
  });
  await page.route("**/api/me/stamps**", route => route.fulfill({ json: {
    items: deleted ? [] : [{ id: 1, spot_id: 1, user_id: 1, created_at: "2026-01-01" }], nextOffset: null,
  } }));
  await page.route("**/api/me/municipal-stamps", route => route.fulfill({ json: {
    items: deleted ? [] : [{ id: 1, municipality_code: "03201", collected_on: "2026-01-01", approximate_lat: 39.701, approximate_lng: 141.154 }],
  } }));
  await page.goto("/stamps");
  await expect(page.getByRole("button", { name: "盛岡市の取得地点付近を見る" })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", String(Math.round(100 / mockStampCatalog.spots.length)));
  await page.goto("/favorites");
  await page.getByText("追加する内容を確認（1件）").click();
  await page.getByRole("button", { name: "表示中の1件をこのアカウントに追加" }).click();
  await expect(page.getByRole("button", { name: "盛岡城跡公園をお気に入りから削除" })).toBeVisible();
  expect(writes).toEqual(["POST"]);
  await page.getByRole("link", { name: "保存データを削除", exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByText(/スタンプと保存した取得地点/)).toBeVisible();
  const button = page.getByRole("button", { name: "削除してログアウト" });
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("保存した取得地点");
    expect(dialog.message()).toContain("元に戻せません");
    expect(dialog.message()).toContain("以前のお気に入りは削除されません");
    await dialog.dismiss();
  });
  await button.click();
  expect(deletions).toBe(0);
  page.once("dialog", (dialog) => dialog.accept());
  await button.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("削除結果を確認できません。再試行してください。");
  expect(signouts).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("delete-data-retry.png"), fullPage: true });
  fail = false;
  page.once("dialog", (dialog) => dialog.accept());
  await button.click();
  await expect(page.getByRole("main").getByRole("link", { name: "ログイン", exact: true })).toBeVisible();
  expect(deletions).toBe(2);
  expect(signouts).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem("voja_guest_favorites"))).toBe("[1]");
  await page.reload();
  await expect(button).toHaveCount(0);

  // 同じ本人が別セッションで再ログインしても、取り込んだバックアップを再追加しない。
  sessionId = "traveler-A-renewed";
  authenticated = true;
  await page.goto("/favorites");
  await expect(page.getByRole("link", { name: "最初の旅先を探す" })).toBeVisible();
  await expect(page.getByText("以前この端末に保存したスポット")).toHaveCount(0);
  await expect(page.getByText("追加する内容を確認（1件）")).toHaveCount(0);
  expect(checks).toEqual(["traveler-A", "traveler-A-renewed"]);
  expect(await page.evaluate(() => localStorage.getItem("voja_guest_favorites:sync-owner"))).toBe(owner);
  expect(writes).toEqual(["POST"]);
  expect(await page.evaluate(() => localStorage.getItem("voja_guest_favorites"))).toBe("[1]");
  await page.goto("/stamps");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  await expect(page.getByText("0 / 33市町村", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /の取得地点付近を見る/ })).toHaveCount(0);
});

test("削除後にログアウトが503で本人セッションが残ったら、削除せずログアウトのみ再試行する", async ({ page }) => {
  const calls: string[] = [];
  const allowNull = Promise.withResolvers<void>();
  let signedOut = false;
  let confirming = false;
  await page.route("**/api/auth/session", async route => {
    if (signedOut) {
      confirming = true;
      await allowNull.promise;
    }
    await route.fulfill({ json: signedOut ? null : {
      user: { id: "traveler-A", role: "user" }, expires: "2099-01-01T00:00:00Z",
    } });
  });
  await page.route("**/api/auth/csrf", route => route.fulfill({ json: { csrfToken: "test-only" } }));
  await page.route("**/api/me", route => {
    expect(route.request().method()).toBe("DELETE");
    expect(route.request().headers()["x-session-user"]).toBe("traveler-A");
    expect(route.request().postDataJSON()).toEqual({ confirmation: "delete" });
    calls.push("DELETE");
    return route.fulfill({ json: { success: true } });
  });
  await page.route("**/api/auth/signout", route => {
    expect(route.request().method()).toBe("POST");
    signedOut = calls.includes("signout");
    calls.push("signout");
    return route.fulfill(signedOut
      ? { json: { url: "/account" } }
      : { status: 503, json: { error: "unavailable" } });
  });
  await page.goto("/account");
  const main = page.getByRole("main");
  const login = main.getByRole("link", { name: "ログイン", exact: true });
  const remove = main.getByRole("button", { name: "削除してログアウト" });
  const retry = main.getByRole("button", { name: "ログアウトを再試行" });
  page.once("dialog", dialog => dialog.accept());
  await remove.click();
  await expect(main.getByRole("alert")).toContainText("データは削除しました。");
  await expect(retry).toBeEnabled();
  await expect(remove).toHaveCount(0);
  await expect(login).toHaveCount(0);
  expect(calls).toEqual(["DELETE", "signout"]);
  try {
    await retry.click();
    await expect.poll(() => confirming).toBe(true);
    await expect(login).toHaveCount(0);
  } finally {
    allowNull.resolve();
  }
  await expect(login).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(calls).toEqual(["DELETE", "signout", "signout"]);
});
