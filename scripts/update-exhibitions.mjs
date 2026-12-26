import { writeFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

// 手動更新専用。公式の掲載終了・中止告知も確認してから差分を取り込む。
const source = "https://www.ima.or.jp/renewal/";
const response = await fetch(source, { redirect: "error", signal: AbortSignal.timeout(10000) });
if (!response.ok) throw new Error(`美術館の取得失敗 ${response.status}`);
const { document } = new JSDOM(await response.text()).window;
const records = new Map();
for (const item of document.querySelectorAll("#feature-pool .ex-item")) {
  const link = item.querySelector(".ex-title a");
  const title = link?.textContent.trim();
  const href = link?.getAttribute("href");
  const { start, end } = item.dataset;
  if (item.dataset.kind === "special" && !end) continue;
  if (!title || !/^exhibitions\.html#[\w-]+$/.test(href) || ![start, end].every(date =>
    /^\d{4}-\d\d-\d\d$/.test(date) && new Date(date).toISOString().startsWith(date)
  ) || start > end) throw new Error("公式サイトの掲載形式を確認してください");
  const url = new URL(href, source).href;
  const record = { title, start_date: start, end_date: end, url, cancelled: /中止|延期/.test(item.textContent) };
  if (records.has(url) && JSON.stringify(records.get(url)) !== JSON.stringify(record)) throw new Error("同一URLの掲載内容が競合しています");
  records.set(url, record);
}
if (!records.size) throw new Error("日程が空のため前回分を維持します");
const snapshot = { fetchedAt: new Date().toISOString(), events: [...records.values()] };
await writeFile(new URL("../src/lib/exhibitions.json", import.meta.url), JSON.stringify(snapshot, null, 2) + "\n");
