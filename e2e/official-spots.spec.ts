import { expect, test } from "./fixtures";
import officialSpots from "../src/data/official-spots.json";

for (const spot of officialSpots) test(`${spot.name}を地域とジャンルで絞り込み、写真を流用せず詳細へ進む`, async ({ page }, info) => {
  await page.goto("/search");
  const city = page.getByRole("combobox", { name: "市区町村", exact: true });
  const genre = page.getByRole("combobox", { name: "ジャンル", exact: true });
  const keyword = page.getByRole("textbox", { name: "スポット・イベントのキーワード" });
  const cityId = String(spot.mockCityId);
  const genreId = String(spot.mockGenreId);
  /**
   * 操作ごとの検索条件を照合し、前の検索結果を誤って検査することを防ぐ。
   * @param category - 選択済みのジャンル
   * @param name - 入力済みの名称
   * @returns 該当する検索の応答
   * @example const response = searchResponse(genreId, spot.name);
   */
  const searchResponse = (category: string | null = null, name: string | null = null) =>
    page.waitForResponse(response => {
      const { pathname, searchParams } = new URL(response.url());
      return pathname === "/api/search" && searchParams.get("tab") === "spot" &&
        searchParams.get("cityId") === cityId && searchParams.get("genreId") === category &&
        searchParams.get("keyword") === name;
    });
  const loading = page.getByText(/読み込み中\.\.\./);
  const cityResult = searchResponse();
  await city.selectOption(cityId);
  await expect(city).toHaveValue(cityId);
  expect((await cityResult).ok()).toBe(true);
  await expect(loading).toHaveCount(0);
  const genreResult = searchResponse(genreId);
  await genre.selectOption(genreId);
  await expect(genre).toHaveValue(genreId);
  expect((await genreResult).ok()).toBe(true);
  await expect(loading).toHaveCount(0);
  await keyword.click();
  await expect(keyword).toBeFocused();
  const namedResult = searchResponse(genreId, spot.name);
  await keyword.fill(spot.name);
  await expect(keyword).toHaveValue(spot.name);
  expect((await namedResult).ok()).toBe(true);
  await expect(loading).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(1);
  const card = page.getByRole("article");
  await expect(card.getByRole("heading", { name: spot.name, exact: true })).toBeVisible();
  await expect(card.locator("img")).toHaveCount(0);
  await card.getByRole("link", { name: `${spot.name}の詳細を見る`, exact: true }).click();
  const slug = spot.mockId === 11 ? "11-camocy" : String(spot.mockId);
  await expect(page).toHaveURL(`/spots/${slug}`);
  await expect(page.getByRole("heading", { name: spot.name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "関連サイトを見る", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "外部サイトへ移動します" });
  await expect(dialog.getByRole("link", { name: "外部サイトを開く" })).toHaveAttribute("href", spot.referenceUrl);
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.getByRole("button", { name: "サンプル（保存対象外）" })).toBeDisabled();
  const share = page.getByRole("link", { name: "X(Twitter) でシェア" });
  if (await share.count()) expect(new URL((await share.getAttribute("href"))!).searchParams.get("text")).toContain(spot.referenceUrl);
  await expect(page.getByTitle(spot.name, { exact: true })).toBeVisible();
  // 地図画像以外に別施設の写真を表示しない。
  expect(await page.getByRole("main").locator("img").evaluateAll(images => images.every(image => Boolean(image.closest(".leaflet-container"))))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByText("写真準備中", { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: info.outputPath(`official-${spot.mockId}.png`), fullPage: true });
});
