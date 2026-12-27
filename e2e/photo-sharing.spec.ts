import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

test("カメラ不在でも警告ダイアログを開かず関連ページへ移動できる", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", async (dialog) => { dialogs.push(dialog.message()); await dialog.dismiss(); });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          document.documentElement.dataset.missingCameraRequested = "true";
          throw new DOMException("Requested device not found", "NotFoundError");
        },
      },
    });
  });
  await page.goto("/camera");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("カメラが見つかりません");
  expect(await page.evaluate(() => document.documentElement.dataset.missingCameraRequested)).toBe("true");
  await page.getByRole("link", { name: "キャラクターを見る", exact: true }).click();
  await expect(page).toHaveURL(/\/character$/);
  expect(dialogs).toEqual([]);
});


test("撮影画像がない場合はカメラへ戻れる", async ({ page }) => {
  await page.goto("/camera/edit");
  await expect(page.getByRole("link", { name: "写真を撮りに行く" })).toHaveAttribute("href", "/camera");
  await expect(page.getByRole("button", { name: "写真を添付して共有" })).toHaveCount(0);
});

test("最新の編集画像を添付し、縦横比を保ったまま共有する", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 600;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#d9e9de";
    context.fillRect(0, 0, 800, 600);
    context.fillStyle = "#416557";
    context.fillRect(0, 400, 800, 200);
    sessionStorage.setItem("capturedPhoto", canvas.toDataURL("image/png"));
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: ShareData) => {
        const file = data.files?.[0];
        if (!file) throw new Error("Photo missing");
        const bitmap = await createImageBitmap(file);
        const bytes = new Uint8Array(await file.arrayBuffer());
        sessionStorage.setItem("lastSharedPhoto", JSON.stringify({
          keys: Object.keys(data), name: file.name, type: file.type,
          width: bitmap.width, height: bitmap.height,
          checksum: Array.from(bytes).reduce((sum, byte, index) => (sum + byte * (index + 1)) % 1_000_000_007, 0),
        }));
        bitmap.close();
      },
    });
  });
  await page.goto("/camera/edit");
  const share = page.getByRole("button", { name: "写真を添付して共有" });
  await expect(share).toBeEnabled();
  await share.click();
  await expect(page.getByRole("status")).toContainText("共有メニューを閉じました");
  const first = await page.evaluate(() => JSON.parse(sessionStorage.getItem("lastSharedPhoto")!));
  expect(first).toMatchObject({ keys: ["files"], name: "iwate-memory.png", type: "image/png", width: 800, height: 600 });

  await page.getByRole("button", { name: "テキスト", exact: true }).click();
  await page.getByLabel("写真に添える文字").fill("岩手、また来よう。");
  await expect(share).toBeEnabled();
  await page.evaluate(() => sessionStorage.removeItem("lastSharedPhoto"));
  await share.click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("lastSharedPhoto"))).not.toBeNull();
  const second = await page.evaluate(() => JSON.parse(sessionStorage.getItem("lastSharedPhoto")!));
  expect(second.checksum).not.toBe(first.checksum);
  const image = await page.getByRole("img", { name: "撮影した岩手旅の写真" }).boundingBox();
  expect(image!.width / image!.height).toBeCloseTo(4 / 3, 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: "test-results/photo-edit-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "test-results/photo-edit-desktop.png", fullPage: true });
});

test("ファイル共有非対応でもPNGを保存できる", async ({ page }) => {
  await page.addInitScript(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 300;
    canvas.height = 400;
    sessionStorage.setItem("capturedPhoto", canvas.toDataURL("image/png"));
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true });
  });
  await page.goto("/camera/edit");
  await expect(page.getByText(/このブラウザでは写真付きの共有/)).toBeVisible();
  await page.getByText("画像を表示して保存", { exact: true }).click();
  const preview = page.getByRole("img", { name: "保存用の編集済み写真" });
  await expect(preview).toBeVisible();
  await expect(preview).toHaveJSProperty("naturalWidth", 300);
  await expect(preview).toHaveJSProperty("naturalHeight", 400);
  const link = page.getByRole("link", { name: "ファイルをダウンロード", exact: true });
  await expect(preview).toHaveAttribute("src", (await link.getAttribute("href"))!);
  const downloadEvent = page.waitForEvent("download");
  await link.click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe("iwate-memory.png");
  expect(await download.failure()).toBeNull();
});

/**
 * 合成した単色の写真で編集画面を開く。
 * @param page - 検証用のページ
 * @returns 編集画面の読み込み完了
 * @example await openPhotoEditor(page);
 */
async function openPhotoEditor(page: Page) {
  await page.addInitScript(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 600;
    canvas.getContext("2d")!.fillRect(0, 0, 800, 600);
    sessionStorage.setItem("capturedPhoto", canvas.toDataURL("image/png"));
  });
  await page.goto("/camera/edit");
}

test("写真上の文字を選び直して編集し、スタンプを選んで削除できる", async ({ page }) => {
  await openPhotoEditor(page);
  const caption = page.getByText("Iwate Trip!", { exact: true });
  const photo = page.getByRole("img", { name: "撮影した岩手旅の写真" });
  const remove = page.getByRole("button", { name: "削除", exact: true });
  await photo.click();
  await expect(remove).toHaveCount(0);
  await caption.click();
  await expect(remove).toBeVisible();
  await page.getByRole("button", { name: "テキスト", exact: true }).click();
  await page.getByLabel("写真に添える文字").fill("岩手の旅");
  const updated = page.getByText("岩手の旅", { exact: true });
  await expect(updated).toBeVisible();
  const sticker = page.getByText("✨", { exact: true });
  await sticker.click();
  await remove.click();
  await expect(sticker).toHaveCount(0);
  await expect(updated).toBeVisible();
});

for (const interruption of ["pointercancel", "blur"]) {
  test(`写真のドラッグが${interruption}で中断されたら次のポインター移動では装飾が動かない`, async ({ page }) => {
    await openPhotoEditor(page);
    const caption = page.getByText("Iwate Trip!", { exact: true });
    const photo = page.getByRole("img", { name: "撮影した岩手旅の写真" });
    await expect(caption).toBeVisible();
    const before = await caption.evaluate(el => (el as HTMLElement).style.left);
    await caption.dispatchEvent("pointerdown", { pointerId: 3, clientX: 160, clientY: 260 });
    if (interruption === "pointercancel") await caption.dispatchEvent("pointercancel", { pointerId: 3 });
    else await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await photo.dispatchEvent("pointermove", { pointerId: 3, clientX: 32, clientY: 60 });
    expect(await caption.evaluate(el => (el as HTMLElement).style.left)).toBe(before);
  });
}

test("写真上の文字とスタンプを移動・拡大でき、指を離すと操作が終わる", async ({ page }) => {
  await openPhotoEditor(page);
  const photo = page.getByRole("img", { name: "撮影した岩手旅の写真" });
  const caption = page.getByText("Iwate Trip!", { exact: true });
  await expect(caption).toBeVisible();
  const resize = page.getByRole("button", { name: "サイズ", exact: true });
  const download = page.getByRole("link", { name: "ファイルをダウンロード", exact: true });
  await expect(download).toBeVisible();
  const toolbarOffset = await resize.evaluate(el => el.getBoundingClientRect().top + scrollY);
  await caption.scrollIntoViewIfNeeded();
  const bounds = (await photo.boundingBox())!;
  const textBounds = (await caption.boundingBox())!;
  await page.mouse.move(textBounds.x + textBounds.width / 2, textBounds.y + textBounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.35, bounds.y + bounds.height * 0.4, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => caption.evaluate(el => Number.parseFloat((el as HTMLElement).style.left))).toBeCloseTo(35, 0);
  await expect.poll(() => caption.evaluate(el => Number.parseFloat((el as HTMLElement).style.top))).toBeCloseTo(40, 0);

  expect(await resize.evaluate(el => el.getBoundingClientRect().top + scrollY)).toBeCloseTo(toolbarOffset, 0);
  await resize.click();
  await expect(resize).toHaveAttribute("aria-pressed", "true");
  await caption.scrollIntoViewIfNeeded();
  const before = await caption.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize));
  const resizedBounds = (await caption.boundingBox())!;
  const photoBounds = (await photo.boundingBox())!;
  const centerX = resizedBounds.x + resizedBounds.width / 2;
  const centerY = resizedBounds.y + resizedBounds.height / 2;
  await page.mouse.move(centerX, centerY);
  await page.mouse.down();
  await page.mouse.move(centerX, centerY - photoBounds.height * 0.1, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => caption.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(before + 4);
  const after = await caption.evaluate(el => (el as HTMLElement).style.fontSize);
  await page.mouse.move(centerX, centerY);
  expect(await caption.evaluate(el => (el as HTMLElement).style.fontSize)).toBe(after);

  await page.getByRole("button", { name: "移動", exact: true }).click();
  const sticker = page.getByText("✨", { exact: true });
  await sticker.scrollIntoViewIfNeeded();
  const stickerBounds = (await sticker.boundingBox())!;
  const target = (await photo.boundingBox())!;
  await page.mouse.move(stickerBounds.x + stickerBounds.width / 2, stickerBounds.y + stickerBounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width * 0.65, target.y + target.height * 0.3, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => sticker.evaluate(el => Number.parseFloat((el as HTMLElement).style.left))).toBeCloseTo(65, 0);
  await expect.poll(() => sticker.evaluate(el => Number.parseFloat((el as HTMLElement).style.top))).toBeCloseTo(30, 0);
});
