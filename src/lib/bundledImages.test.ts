import { readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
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
