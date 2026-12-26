import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const previous = JSON.stringify({ fetchedAt: "2026-01-01T00:00:00Z", events: [
  { title: "前回展", start_date: "2099-02-01", end_date: "2099-03-01", url: "https://www.ima.or.jp/renewal/exhibitions.html#old", cancelled: false },
  { title: "終了展", start_date: "2001-02-01", end_date: "2001-03-01", url: "https://www.ima.or.jp/renewal/exhibitions.html#ended", cancelled: false },
  { title: "中止展", start_date: "2099-02-01", end_date: "2099-03-01", url: "https://www.ima.or.jp/renewal/exhibitions.html#cancelled", cancelled: true },
] });
const start = '<ul class="ex-list hide-ended" id="feature-pool">';
const current = '<li class="ex-item" data-kind="temporary" data-start="2099-01-01" data-end="2099-02-01"><div><p class="ex-title"><a href="exhibitions.html#new">新展</a></p></div></li>';
const old = '<li class="ex-item" data-kind="collection" data-start="2099-03-01" data-end="2099-04-01"><div><p class="ex-title"><a href="exhibitions.html#old">前回展</a></p></div></li>';
const outdoor = '<li class="ex-item" data-kind="special" data-start="2026-04-01"><div><p class="ex-title"><a href="exhibitions.html#moore-cut">屋外展示</a></p></div></li>';

/**
 * 一時ディレクトリで実際の更新コマンドを実行する。通信は固定HTMLで代替する。
 * @param html - 公式一覧と同じ構造のテストデータ
 * @param args - 更新コマンドへの引数
 * @returns 終了状態と更新後のファイル
 * @example refresh(start + current + old + "</ul>")
 */
function refresh(html: string, ...args: string[]) {
  const root = mkdtempSync(join(process.cwd(), ".exhibition-test-"));
  try {
    mkdirSync(join(root, "scripts"));
    mkdirSync(join(root, "src/lib"), { recursive: true });
    copyFileSync("scripts/update-exhibitions.mjs", join(root, "scripts/update-exhibitions.mjs"));
    const file = join(root, "src/lib/exhibitions.json");
    writeFileSync(file, previous);
    const result = spawnSync(process.execPath, ["--input-type=module", "-e",
      'globalThis.fetch = async () => new Response(process.env.TEST_HTML); await import("./scripts/update-exhibitions.mjs");',
      "update-exhibitions.mjs", ...args,
    ], { cwd: root, env: { NODE_ENV: "test", TEST_HTML: html }, encoding: "utf8" });
    return { status: result.status, output: readFileSync(file, "utf8"), error: result.stderr };
  } finally {
    rmSync(root, { recursive: true });
  }
}

it.each([
  ["一部の一覧要素が変わった", start + old + current.replace('class="ex-item"', '') + "</ul>"],
  ["一覧が途中で切れた", start + current + old],
  ["開催予定が消えた", start + current + outdoor + "</ul>"],
  ["未知の特別展示に終了日がない", start + old + outdoor.replace("moore-cut", "other") + "</ul>"],
])("%s場合は日程を上書きしない", (_, html) => {
  const result = refresh(html);
  expect(result.status).toBe(1);
  expect(result.output).toBe(previous);
});

it("屋外展示を除外し、終了・中止済みの削除と同一URLの会期変更を取り込む", () => {
  const result = refresh(start + current + old + outdoor + "</ul>");
  expect(result.status, result.error).toBe(0);
  expect(JSON.parse(result.output).events).toEqual([
    expect.objectContaining({ title: "新展" }),
    expect.objectContaining({ title: "前回展", start_date: "2099-03-01" }),
  ]);
});

it("確認した取り下げのみ個別に許可する", () => {
  const html = start + current + "</ul>";
  const denied = refresh(html, "--allow-removed=unrelated");
  expect(denied.status).toBe(1);
  expect(denied.output).toBe(previous);
  const allowed = refresh(html, "--allow-removed=old");
  expect(allowed.status, allowed.error).toBe(0);
  expect(JSON.parse(allowed.output).events).toEqual([expect.objectContaining({ title: "新展" })]);
});
