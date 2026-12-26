import { readFile, rename, writeFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

// 手動更新専用。公式の掲載終了・中止告知も確認してから差分を取り込む。
const source = "https://www.ima.or.jp/renewal/";
const response = await fetch(source, { redirect: "error", signal: AbortSignal.timeout(10000) });
if (!response.ok) throw new Error(`美術館の取得失敗 ${response.status}`);
const dom = new JSDOM(await response.text(), { includeNodeLocations: true });
const pools = dom.window.document.querySelectorAll("#feature-pool");
const pool = pools[0];
// JSDOM が途中で切れた一覧に閉じタグを補っても、取得成功とは扱わない。
if (pools.length !== 1 || !pool.matches("ul") || !dom.nodeLocation(pool)?.endTag) {
  throw new Error("公式サイトの展覧会一覧を確認してください");
}
const records = new Map();
for (const item of pool.children) {
  if (!item.matches("li.ex-item") || !dom.nodeLocation(item)?.endTag || item.querySelectorAll(".ex-title a").length !== 1) {
    throw new Error("公式サイトの掲載形式を確認してください");
  }
  const link = item.querySelector(".ex-title a");
  const title = link?.textContent.trim();
  const href = link?.getAttribute("href");
  const { start, end } = item.dataset;
  // 終了日のない屋外展示のみ除外。ほかの特別展示の終了日欠落を見逃さない。
  if (item.dataset.kind === "special" && href === "exhibitions.html#moore-cut" &&
    title && start === "2026-04-01" && end === undefined) continue;
  if (!title || !/^exhibitions\.html#[\w-]+$/.test(href) || ![start, end].every(date =>
    /^\d{4}-\d\d-\d\d$/.test(date) && new Date(date).toISOString().startsWith(date)
  ) || start > end) throw new Error("公式サイトの掲載形式を確認してください");
  const url = new URL(href, source).href;
  const record = { title, start_date: start, end_date: end, url, cancelled: /中止|延期/.test(item.textContent) };
  if (records.has(url) && JSON.stringify(records.get(url)) !== JSON.stringify(record)) throw new Error("同一URLの掲載内容が競合しています");
  records.set(url, record);
}
if (!records.size) throw new Error("日程が空のため前回分を維持します");
const file = new URL("../src/lib/exhibitions.json", import.meta.url);
const previous = JSON.parse(await readFile(file, "utf8"));
const now = new Date();
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now);
// 早期に掲載終了した場合は公式で確認した ID だけ --allow-removed=moomin のように指定する。
for (const row of previous.events) {
  if (row.cancelled || row.end_date < today || records.has(row.url)) continue;
  const id = new URL(row.url).hash.slice(1);
  if (!process.argv.slice(2).includes(`--allow-removed=${id}`)) {
    throw new Error(`会期終了前の掲載が見つかりません。公式サイトで確認してください: ${row.url}`);
  }
}
const snapshot = { fetchedAt: now.toISOString(), events: [...records.values()] };
const temporary = new URL(`exhibitions.json.${process.pid}.tmp`, file);
await writeFile(temporary, JSON.stringify(snapshot, null, 2) + "\n", { flag: "wx" });
await rename(temporary, file);
