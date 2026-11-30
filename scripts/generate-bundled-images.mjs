import { readdir, writeFile } from "node:fs/promises";

// public配下で既に公開している画像だけを登録し、存在しないURLへの切替を防ぐ。
const paths = (await readdir(new URL("../public/images/", import.meta.url), { recursive: true }))
  .filter((path) => /\.(?:png|jpe?g|webp|gif|avif|svg)$/i.test(path))
  .map((path) => `images/${path}`)
  .sort();
await writeFile(new URL("../src/data/bundled-images.json", import.meta.url), `${JSON.stringify(paths, null, 2)}\n`);
