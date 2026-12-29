import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signing = vi.hoisted(() => ({ from: vi.fn(), sign: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ storage: { from: signing.from } }) }));

/**
 * 設定を分離し、読み込み時に環境変数を評価する実装を検証する。
 * @param env - 上書きする設定
 * @returns 再読み込みしたStorageモジュール
 * @example await loadStorage({ NEXT_PUBLIC_SUPABASE_URL: "https://storage.example" });
 */
async function loadStorage(env: Record<string, string | undefined> = {}) {
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET", "SUPABASE_STORAGE_BUCKET", "NEXT_PUBLIC_SUPABASE_STORAGE_MODE", "NEXT_PUBLIC_SUPABASE_SIGNED_URL_EXPIRES_IN", "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) vi.stubEnv(key, undefined);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.resetModules();
  return { ...await import("./storage"), ...await import("./storageServer") };
}

beforeEach(() => {
  signing.from.mockReset().mockReturnValue({ createSignedUrl: signing.sign });
  signing.sign.mockReset().mockResolvedValue({ data: { signedUrl: "https://signed.example/asset" }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("既存のStorage URL互換", () => {
  it("画像・モデルの先頭スラッシュを正規化し、対象外を区別する", async () => {
    const storage = await loadStorage();
    for (const input of ["/images/a.jpg", "images/a.jpg", "/models/x.obj", "models/x.obj"]) expect(storage.normalizeStoragePath(input)).toBe(input.replace(/^\//, ""));
    expect(storage.normalizeStoragePath("/foo.png")).toBeNull();
  });
  it("ASCIIを維持し、UTF-8の日本語をhexへ変換する", async () => {
    const storage = await loadStorage();
    expect(storage.toAsciiSafeStorageSegment("abc.jpg")).toBe("abc.jpg");
    expect(storage.toAsciiSafeStorageSegment("盛岡.jpg")).toBe("ue79b9be5b2a12e6a7067");
    expect(storage.encodeStoragePath("images//spots/盛岡.jpg")).toBe("images/spots/ue79b9be5b2a12e6a7067");
    expect(storage.encodeStoragePath("images/%E7%9B%9B%E5%B2%A1.jpg")).toBe("images/ue79b9be5b2a12e6a7067");
    expect(storage.decodeURIComponentSafe("%broken")).toBe("%broken");
  });
  it("設定なしではローカルパス、空はnull、外部URLはそのまま返す", async () => {
    const storage = await loadStorage();
    expect(storage.getPublicUrl("images/a.jpg")).toBe("/images/a.jpg");
    expect(storage.getPublicUrl("/assets/icon.png")).toBe("/assets/icon.png");
    expect(storage.getPublicUrl("other.jpg")).toBe("/other.jpg");
    expect(storage.getPublicUrl("")).toBeNull();
    expect(storage.getPublicUrl(null)).toBeNull();
    expect(storage.getPublicUrl("https://other.example/a.jpg")).toBe("https://other.example/a.jpg");
    expect(storage.isStorageUrl("https://storage.example/images/a.jpg")).toBe(false);
  });
  it.each([
    [undefined, undefined, "iwate150data"], ["public-bucket", "server-bucket", "public-bucket"],
    [undefined, "server-bucket", "server-bucket"], ["", "server-bucket", ""],
  ])("バケット設定の優先順位と空文字を維持する (%s, %s)", async (publicBucket, serverBucket, expected) => {
    const storage = await loadStorage({ NEXT_PUBLIC_SUPABASE_URL: "https://storage.example", NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET: publicBucket, SUPABASE_STORAGE_BUCKET: serverBucket });
    expect(storage.getPublicUrl("/images/a.jpg")).toBe(`https://storage.example/storage/v1/object/public/${expected}/images/a.jpg`);
  });
  it("object keyの抽出と既存URL判定を維持する", async () => {
    const storage = await loadStorage({ NEXT_PUBLIC_SUPABASE_URL: "https://storage.example" });
    expect(storage.toStorageObjectPath("https://storage.example/storage/v1/object/public/iwate150data/images/a.jpg")).toBe("images/a.jpg");
    expect(storage.toStorageObjectPath("https://other.example/a.jpg")).toBeNull();
    // 現行はホストではなくpublic bucket markerで抽出する。今回は仕様変更しない。
    expect(storage.toStorageObjectPath("https://other.example/storage/v1/object/public/iwate150data/images/a.jpg")).toBe("images/a.jpg");
    expect(storage.toStorageObjectPath("images/a.jpg")).toBe("images/a.jpg");
    expect(storage.isStorageUrl("https://storage.example/storage/v1/object/public/iwate150data/images/a.jpg")).toBe(true);
  });
});

it.each([[undefined, 21600], ["bad", 21600], ["Infinity", 21600], ["", 3600], ["1", 3600], ["3600.9", 3600], ["43200", 43200], ["999999", 86400]])("署名APIへ現行のTTLを渡す (%s)", async (setting, expected) => {
  vi.stubGlobal("window", undefined);
  const storage = await loadStorage({ NEXT_PUBLIC_SUPABASE_URL: "https://storage.example", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only", NEXT_PUBLIC_SUPABASE_STORAGE_MODE: "signed", NEXT_PUBLIC_SUPABASE_SIGNED_URL_EXPIRES_IN: setting });
  expect(await storage.resolveServerStorageUrl("images/a.jpg")).toBe("https://signed.example/asset");
  expect(signing.from).toHaveBeenCalledWith("iwate150data");
  expect(signing.sign).toHaveBeenCalledWith("images/a.jpg", expected);
});

it("署名キャッシュの再利用・期限5分前の更新・失敗時公開URLを維持する", async () => {
  vi.stubGlobal("window", undefined);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  const storage = await loadStorage({ NEXT_PUBLIC_SUPABASE_URL: "https://storage.example", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only", NEXT_PUBLIC_SUPABASE_STORAGE_MODE: "signed" });
  await storage.resolveServerStorageUrl("images/a.jpg");
  await storage.resolveServerStorageUrl("images/a.jpg");
  expect(signing.sign).toHaveBeenCalledTimes(1);
  vi.setSystemTime(new Date("2026-01-01T05:55:00Z"));
  signing.sign.mockResolvedValueOnce({ data: null, error: { message: "test failure" } });
  expect(await storage.resolveServerStorageUrl("images/a.jpg")).toBe("https://storage.example/storage/v1/object/public/iwate150data/images/a.jpg");
  expect(signing.sign).toHaveBeenCalledTimes(2);
});

it("サーバーのバケットとTTLはモジュール読み込み時の設定を維持する", async () => {
  vi.stubGlobal("window", undefined);
  const storage = await loadStorage({ NEXT_PUBLIC_SUPABASE_URL: "https://storage.example", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only", NEXT_PUBLIC_SUPABASE_STORAGE_MODE: "signed", NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET: "initial", NEXT_PUBLIC_SUPABASE_SIGNED_URL_EXPIRES_IN: "43200" });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET", "changed");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_SIGNED_URL_EXPIRES_IN", "7200");
  await storage.resolveServerStorageUrl("images/a.jpg");
  expect(signing.from).toHaveBeenCalledWith("initial");
  expect(signing.sign).toHaveBeenCalledWith("images/a.jpg", 43200);
});


describe("同梱画像の障害時表示", () => {
  it("Supabase設定があっても同梱画像はローカルで表示する", async () => {
    const storage = await loadStorage({ NEXT_PUBLIC_SUPABASE_URL: "https://storage.example" });
    expect(storage.getImageUrl("images/genres/History.jpg")).toBe("/images/genres/History.jpg");
    expect(storage.getImageUrl("https://storage.example/storage/v1/object/public/iwate150data/images/genres/History.jpg")).toBe("/images/genres/History.jpg");
    expect(storage.getImageUrl("https://foreign.example/storage/v1/object/public/iwate150data/images/genres/History.jpg")).toContain("https://foreign.example/");
    expect(storage.getImageUrl("images/not-bundled.jpg")).toContain("https://storage.example/");
  });
  it("signed設定でも同梱画像には署名APIを呼ばない", async () => {
    vi.stubGlobal("window", undefined);
    const storage = await loadStorage({ NEXT_PUBLIC_SUPABASE_URL: "https://storage.example", NEXT_PUBLIC_SUPABASE_STORAGE_MODE: "signed", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only" });
    expect(await storage.resolveServerStorageUrl("images/genres/History.jpg", "image")).toBe("/images/genres/History.jpg");
    expect(signing.sign).not.toHaveBeenCalled();
  });
});

describe("サーバーの署名対象と障害時の分離", () => {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "https://storage.example",
    NEXT_PUBLIC_SUPABASE_STORAGE_MODE: "signed",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only",
  };
  const root = "https://storage.example/storage/v1/object/public/iwate150data/";
  beforeEach(() => { vi.stubGlobal("window", undefined); });

  it("同梱画像のサムネイル別名はサーバーで署名せず元画像へ解決する", async () => {
    const { resolveServerStorageUrl } = await loadStorage(env);
    const hex = "images/thumb/spots/ue3818be381a3e38193e38186e381a0e38293e381942e6a7067";
    const url = `https://storage.example/storage/v1/object/sign/iwate150data/${hex}?token=fixture`;
    expect(await resolveServerStorageUrl("images/thumb/cities/Hanamaki_icon.jpg", "image")).toBe("/images/cities/Hanamaki_icon.jpg");
    for (const path of [hex, url]) {
      expect(await resolveServerStorageUrl(path, "image")).toBe(`/images/spots/${encodeURIComponent("かっこうだんご.jpg")}`);
    }
    expect(signing.from).not.toHaveBeenCalled();
    expect(signing.sign).not.toHaveBeenCalled();
  });

  it("非同梱のサムネイルは元画像に置き換えずサーバーで署名する", async () => {
    const { resolveServerStorageUrl } = await loadStorage(env);
    const path = "images/thumb/cities/remote-only.jpg";
    expect(await resolveServerStorageUrl(path, "image")).toBe("https://signed.example/asset");
    expect(signing.from).toHaveBeenCalledWith("iwate150data");
    expect(signing.sign).toHaveBeenCalledExactlyOnceWith(path, 21600);
  });

  it.each([
    "https://foreign.example/storage/v1/object/public/iwate150data/images/a.jpg",
    "https://storage.example:8443/storage/v1/object/public/iwate150data/images/a.jpg",
    "https://storage.example/storage/v1/object/public/other/images/a.jpg",
    "https://storage.example/storage/v1/object/public/iwate150data/documents/a.jpg",
    "https://fixture@storage.example/storage/v1/object/public/iwate150data/images/a.jpg",
    "https://fixture:dummy@storage.example/storage/v1/object/public/iwate150data/images/a.jpg",
    `https://storage.example/preview?url=${root}images/a.jpg`,
  ])("署名対象外のURLはそのまま返す (%s)", async url => {
    const storage = await loadStorage(env);
    expect(await storage.resolveServerStorageUrl(url, "image")).toBe(url);
    expect(signing.from).not.toHaveBeenCalled();
    await storage.resolveServerStorageUrl("images/a.jpg", "image");
    expect(await storage.resolveServerStorageUrl(url, "image")).toBe(url);
    expect(signing.sign).toHaveBeenCalledTimes(1);
  });

  it.each(["images/./a.jpg", "/images/../a.jpg", "models/%2e%2e/a.obj"])("相対パスのドット区間を署名しない (%s)", async path => {
    const storage = await loadStorage(env);
    expect(await storage.resolveServerStorageUrl(path)).toBe(storage.getPublicUrl(path));
    expect(signing.from).not.toHaveBeenCalled();
  });

  it("モデルの相対パスと公開URLを同じキーで署名する", async () => {
    const storage = await loadStorage(env);
    const url = "https://storage.example/storage/v1/object/public/iwate150data/models/a.obj?v=2#preview";
    expect(await storage.resolveServerStorageUrl(url, "model")).toBe("https://signed.example/asset");
    expect(await storage.resolveServerStorageUrl("/models/a.obj", "model")).toBe("https://signed.example/asset");
    expect(signing.sign).toHaveBeenCalledExactlyOnceWith("models/a.obj", 21600);
  });

  it("同一origin・同一バケットの公開URLは検索条件とフラグメントを除いて署名する", async () => {
    const storage = await loadStorage(env);
    expect(await storage.resolveServerStorageUrl(`${root}images/a.jpg?v=2#preview`, "image")).toBe("https://signed.example/asset");
    expect(signing.sign).toHaveBeenCalledExactlyOnceWith("images/a.jpg", 21600);
  });

  it.each(["例外", "応答なし"])("署名の%sで当該画像だけ公開URLを返し、他の画像を維持する", async failure => {
    vi.useFakeTimers();
    const storage = await loadStorage(env);
    if (failure === "例外") signing.sign.mockRejectedValueOnce(new Error("unavailable"));
    else signing.sign.mockReturnValueOnce(new Promise(() => {}));
    const local = "images/genres/History.jpg";
    const resolved = vi.fn();
    const rejected = vi.fn();
    const batch = storage.resolveServerStorageUrls([local, "images/a.jpg", "images/b.jpg"], "image").then(resolved, rejected);
    if (failure === "応答なし") {
      await vi.advanceTimersByTimeAsync(19_999);
      expect(resolved).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
    } else await batch;
    expect(rejected).not.toHaveBeenCalled();
    expect(resolved).toHaveBeenCalledExactlyOnceWith(new Map([
      [local, `/${local}`],
      ["images/a.jpg", `${root}images/a.jpg`],
      ["images/b.jpg", "https://signed.example/asset"],
    ]));
    expect(signing.sign).toHaveBeenCalledTimes(2);
  });
});
