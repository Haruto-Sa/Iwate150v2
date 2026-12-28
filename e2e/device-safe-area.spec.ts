import { expect, test } from "./fixtures";

// CDP のセーフエリア指定を使うため Chromium プロジェクトで実行する。
test.use({ serviceWorkers: "block", isMobile: true, hasTouch: true, reducedMotion: "reduce" });

test("ログアウトのエラーと共有の通知が上端や下部ナビに隠れない", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 34 } });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", { value: undefined });
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } });
  });
  await page.route("**/api/auth/session", route => route.fulfill({ json: { user: { id: "A" }, expires: "2099-01-01" } }));
  await page.route("**/api/auth/csrf", route => route.fulfill({ json: { csrfToken: "test-only" } }));
  await page.route("**/api/auth/signout", route => route.fulfill({ status: 503, json: {} }));
  await page.goto("/login");
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  const error = page.getByText("ログアウトを確認できません。");
  await expect(error).toBeVisible();
  expect.soft((await error.boundingBox())?.y).toBeGreaterThanOrEqual(59);
  await page.goto("/spots/1");
  await page.getByRole("button", { name: "URLをコピー" }).click();
  const toast = page.getByRole("status").filter({ hasText: "URLをコピーしました" });
  await expect(toast).toBeVisible();
  const nav = page.getByRole("navigation", { name: "モバイル主要ページ" });
  expect(await toast.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
    await nav.evaluate(el => el.getBoundingClientRect().top)
  );
});

for (const [width, height, top, side, bottom] of [
  [390, 844, 59, 0, 34],
  [844, 390, 0, 59, 21],
  [667, 375, 0, 59, 21],
]) {
  test(`公開画面の操作がセーフエリアに収まる（${width}×${height}）`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const cdp = await page.context().newCDPSession(page);
    const insets = { top, right: side, bottom, left: side };
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
    await page.goto("/search");
    const header = page.getByRole("banner");
    const nav = page.getByRole("navigation", { name: "モバイル主要ページ" });
    const main = page.getByRole("main");
    const field = main.getByRole("textbox", { name: "スポット・イベントのキーワード" });
    const clear = main.getByRole("button", { name: "クリア", exact: true });
    await expect(field).toBeEnabled();
    await expect(clear).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // 端末の余白が反映されないままテストが通ることを防ぐ。
    expect(await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.padding = "env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
      document.body.append(probe);
      const css = getComputedStyle(probe);
      const values = [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft].map(parseFloat);
      probe.remove();
      return values;
    })).toEqual([top, side, bottom, side]);

    await expect(header.getByRole("link", { name: "VOJA IWATE" })).toBeVisible();
    const more = header.getByRole("button", { name: "その他", exact: true });
    await expect(more).toBeVisible();
    if (width < 768) await expect(nav.getByRole("link")).toHaveCount(5);
    await field.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const controls = header.locator('a:visible:not([href="#main-content"]),button:visible')
      .or(nav.locator("a:visible")).or(field).or(clear);
    const outside = await controls.evaluateAll((elements, bounds) => elements.flatMap(el => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      if (left >= bounds.left && right <= innerWidth - bounds.right && top >= bounds.top &&
          bottom <= innerHeight - bounds.bottom && el.contains(hit)) return [];
      return [{ name: el.getAttribute("aria-label") ?? el.textContent, left, right, top, bottom }];
    }), insets);
    expect.soft(outside).toEqual([]);
    const skip = header.getByRole("link", { name: "本文へ移動" });
    await skip.focus();
    await expect(skip).toBeFocused();
    const box = await skip.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(side);
    expect(box?.y).toBeGreaterThanOrEqual(top);

    await more.click();
    const dialog = page.getByRole("dialog", { name: "その他", exact: true });
    await expect(dialog).toBeVisible();
    const rect = await dialog.evaluate(el => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return { left, right, top, bottom };
    });
    expect(rect.left).toBeGreaterThanOrEqual(side);
    expect(rect.right).toBeLessThanOrEqual(width - side);
    expect(rect.top).toBeGreaterThanOrEqual(top);
    expect(rect.bottom).toBeLessThanOrEqual(height - bottom);
    if (width > height) {
      await dialog.hover();
      await page.mouse.wheel(0, 1000);
      await expect.poll(() => dialog.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    }
    await expect(dialog.getByRole("combobox").last()).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
}
