import { expect, test } from "./fixtures";

const routes = ["/", "/search", "/map", "/camera", "/camera/edit", "/character", "/stamps", "/favorites", "/spots/1", "/login", "/ar", "/offline", "/missing-page"];

for (const width of [320, 1440]) {
  for (const route of routes) {
    test(`${route}のキーボード操作が${width}pxで見える`, async ({ page, browserName }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(route);
      await expect(page.getByRole("main")).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (["/spots/1", "/stamps"].includes(route)) {
        const marker = page.getByTitle(route === "/stamps" ? "龍泉洞（対象スポット）" : "盛岡城跡公園", { exact: true });
        await expect(marker).toBeVisible();
        await expect(marker).toHaveAccessibleName(route === "/stamps" ? /龍泉洞/ : /盛岡城跡公園/);
        await expect.poll(() => marker.evaluate(element => !(element instanceof HTMLImageElement) || element.naturalWidth > 0)).toBe(true);
      }
      const samples = [];
      for (let index = 0; index < 12; index += 1) {
        // MacのWebKitはOption+Tabでリンクを含む項目へ移動する。
        await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const focus = page.locator(":focus");
        await expect(focus).toBeVisible();
        const sample = await focus.evaluate(element => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return {
            tag: element.tagName,
            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            covering: hit?.tagName + ":" + hit?.getAttribute("class"),
            label: element.getAttribute("aria-label") || element.textContent?.trim().slice(0, 60),
            outline: style.outlineStyle,
            outlineWidth: parseFloat(style.outlineWidth),
            inViewport: rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth,
            uncovered: !!hit && (element === hit || element.contains(hit)),
            transition: style.transitionDuration,
            animation: style.animationDuration,
          };
        });
        samples.push(sample);
        expect.soft(sample.inViewport, JSON.stringify(sample)).toBe(true);
        expect.soft(sample.uncovered, JSON.stringify(sample)).toBe(true);
        expect.soft(sample.outline, JSON.stringify(sample)).not.toBe("none");
        expect.soft(sample.outlineWidth, JSON.stringify(sample)).toBeGreaterThanOrEqual(2);
        for (const duration of `${sample.transition},${sample.animation}`.split(",")) {
          expect.soft(parseFloat(duration), JSON.stringify(sample)).toBeLessThanOrEqual(0.00001);
        }
      }
      await info.attach("keyboard-focus", { body: JSON.stringify(samples), contentType: "application/json" });
    });
  }
}

test("320pxで文字を200%にしても公開ヘッダーの操作とカレンダーの日付が重ならない", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  await page.evaluate(() => document.fonts.ready);
  const header = page.getByRole("banner");
  const more = header.getByRole("button", { name: "その他", exact: true });
  await expect(more).toBeVisible();
  await expect(header.getByRole("link", { name: "VOJA IWATE" })).toBeVisible();
  const bounds = await header.locator('a[href="/"]:visible,button:visible').evaluateAll(controls =>
    controls.map(el => el.getBoundingClientRect()).map(r => [r.left, r.right]),
  );
  expect(bounds).toHaveLength(3);
  for (const [i, [left, right]] of bounds.entries()) {
    expect(left).toBeGreaterThanOrEqual(i ? bounds[i - 1][1] : 0);
    expect(right).toBeLessThanOrEqual(320);
  }
  await more.click();
  await expect(page.getByRole("dialog", { name: "その他", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const day = page.getByRole("button", { name: /月20日、イベント/ });
  await expect(day).toBeVisible();
  expect(await day.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.goto("/missing-page");
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test.describe("320px・文字200%の主要操作", () => {
  test.use({ viewport: { width: 320, height: 640 }, reducedMotion: "reduce" });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.style.setProperty("font-size", "200%", "important");
      }, { once: true });
    });
  });

  test("検索語を入力してクリアできる", async ({ page }) => {
    await page.goto("/search");
    const field = page.getByRole("textbox", { name: "スポット・イベントのキーワード" });
    await expect(field).toBeEnabled();
    // 少なくとも検索語「盛岡」の2文字が同時に読めること。
    expect(await field.evaluate(el => el.clientWidth >= parseFloat(getComputedStyle(el).fontSize) * 2)).toBe(true);
    await field.click();
    await field.fill("盛岡");
    await expect(field).toHaveValue("盛岡");
    await page.getByRole("button", { name: "クリア", exact: true }).click();
    await expect(field).toHaveValue("");
    for (const label of ["市区町村", "ジャンル"]) {
      const filter = page.getByRole("combobox", { name: label });
      await expect(filter).toBeVisible();
      expect(await filter.evaluate(el => el.clientWidth >= 3 * parseFloat(getComputedStyle(el).fontSize))).toBe(true);
    }
  });

  test("地図のチェック欄はラベルに押し縮められず切り替えられる", async ({ page }) => {
    await page.goto("/map?focus=2");
    for (const name of ["すべての観光地を表示する", "地図表示中は位置情報を自動更新"]) {
      const checkbox = page.getByRole("checkbox", { name });
      await expect(checkbox).not.toBeChecked();
      expect(await checkbox.evaluate(el => {
        const { width, height } = el.getBoundingClientRect();
        return width >= height && height > 0;
      })).toBe(true);
    }
    const all = page.getByRole("checkbox", { name: "すべての観光地を表示する" });
    await all.check();
    await expect(all).toBeChecked();
    await all.uncheck();
    await expect(all).not.toBeChecked();
  });

  test("詳細の撮影リンクをキーボードで選んでも固定ナビに隠れない", async ({ page, browserName }) => {
    await page.goto("/spots/1");
    await expect(page.getByTitle("盛岡城跡公園", { exact: true })).toBeVisible();
    const camera = page.getByRole("main").getByRole("link", { name: "写真を撮る", exact: true });
    for (let i = 0; i < 16 && !(await camera.evaluate(el => el === document.activeElement)); i++) {
      await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
    }
    await expect(camera).toBeFocused();
    await expect.poll(() => camera.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      return [rect.top + 8, rect.bottom - 8].every(y => el.contains(document.elementFromPoint(x, y)));
    })).toBe(true);
  });
});

for (const [width, height] of [[320, 640], [720, 450]]) {
  test(`地点指定の地図でTab移動したマーカーが固定ナビに隠れない（${width}×${height}）`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("https://unpkg.com/**", route => route.abort());
    await page.goto("/map?focus=2");
    const marker = page.getByTitle("盛岡城跡公園", { exact: true });
    await expect(marker).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (let i = 0; i < 16 && !(await marker.evaluate(el => el === document.activeElement)); i++) {
      await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
    }
    await expect(marker).toBeFocused();
    for (const image of [marker, page.locator("img.leaflet-marker-shadow").first()]) {
      await expect.poll(() => image.evaluate(el => el instanceof HTMLImageElement && el.complete)).toBe(true);
      expect.soft(await image.evaluate(el => ({
        sameOrigin: el instanceof HTMLImageElement && new URL(el.src).origin === location.origin,
        loaded: el instanceof HTMLImageElement && el.naturalWidth > 0,
      }))).toEqual({ sameOrigin: true, loaded: true });
    }
    await expect.poll(() => marker.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      return [rect.top + 2, rect.top + rect.height / 2, rect.bottom - 2].every(y => el.contains(document.elementFromPoint(x, y)));
    })).toBe(true);
  });
}
