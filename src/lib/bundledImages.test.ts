import { readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "@/data/bundled-images.json";

describe("公開同梱画像の整合性", () => {
  it("一覧がpublic/imagesの実在画像と一致する", () => {
    const actual = readdirSync("public/images", { recursive: true }).filter((path): path is string => typeof path === "string" && /\.(?:png|jpe?g|webp|gif|avif|svg)$/i.test(path)).map(path => `images/${path}`).sort();
    expect(manifest).toEqual(actual);
  });
  it("日本語の原名とStorage用hex名が同じ実在画像を指す", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://storage.example");
    vi.resetModules();
    try {
      const { encodeStoragePath, getImageUrl } = await import("./storage");
      const path = manifest.find(value => /[^\x00-\x7f]/.test(value))!;
      expect(path).toBeTruthy();
      const expected = `/${path.split("/").map(encodeURIComponent).join("/")}`;
      expect(getImageUrl(path)).toBe(expected);
      expect(getImageUrl(encodeStoragePath(path))).toBe(expected);
      expect(getImageUrl(`https://storage.example/storage/v1/object/public/iwate150data/${encodeStoragePath(path)}`)).toBe(expected);
    } finally { vi.unstubAllEnvs(); }
  });
});

describe("移行時に複製したサムネイル", () => {
  const origin = "https://storage.example";
  const storage = `${origin}/storage/v1/object`;
  const bucket = "catalog-test";
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET", bucket);
    vi.resetModules();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

  it("全同梱画像の原名・hex名・公開URL・署名URLを同じ原画像に解決する", async () => {
    const { getImageUrl, getBundledImageUrl } = await import("./storage");
    for (const path of manifest) {
      const expected = `/${path.split("/").map(encodeURIComponent).join("/")}`;
      const thumb = path.replace(/^images\//, "images/thumb/");
      const hex = thumb.split("/").map(part =>
        /^[A-Za-z0-9._-]+$/.test(part) ? part : `u${Buffer.from(part, "utf8").toString("hex")}`,
      ).join("/");
      for (const key of new Set([thumb, hex])) {
        for (const input of [key, `/${key}`, `${storage}/public/${bucket}/${key}`, `${storage}/sign/${bucket}/${key}?token=test#preview`]) {
          expect(getBundledImageUrl(input), input).toBe(expected);
          expect(getImageUrl(input), input).toBe(expected);
        }
      }
    }
  });

  it("別ホスト・別バケット・多重thumb・別階層・未知の画像・モデルを置き換えない", async () => {
    const { getBundledImageUrl, getImageUrl, getModelUrl } = await import("./storage");
    const relative = "cities/Hachimantai_icon.jpg";
    const thumb = `images/thumb/${relative}`;
    expect(manifest).toContain(`images/${relative}`);
    for (const url of [`//images/${relative}`, `//${thumb}`]) {
      expect.soft(getBundledImageUrl(url), url).toBeNull();
    }
    for (const mode of ["public", "sign"]) {
      for (const url of [
        `https://external.example/storage/v1/object/${mode}/${bucket}/${thumb}`,
        `${storage}/${mode}/other/${thumb}`,
      ]) {
        expect(getBundledImageUrl(url)).toBeNull();
        expect(getImageUrl(url)).toBe(url);
      }
    }
    for (const path of [`images/thumb/thumb/${relative}`, `images/thumb/other/${relative.split("/").at(-1)}`,
      `images/${relative.replace("/", "/thumb/")}`, "images/thumb/unknown.jpg", `models/thumb/${relative}`, "models/thumb/model.obj"]) {
      expect(getBundledImageUrl(path), path).toBeNull();
    }
    expect(getModelUrl("models/thumb/model.obj")).toBe(`${storage}/public/${bucket}/models/thumb/model.obj`);
  });
});
