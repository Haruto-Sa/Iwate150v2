import { afterEach, beforeEach, expect, it, vi } from "vitest";

const signing = vi.hoisted(() => ({ from: vi.fn(), sign: vi.fn() }));
vi.mock("./supabaseClient", () => ({ getSupabaseClient: () => ({ storage: { from: signing.from } }) }));
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://storage.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_STORAGE_MODE", "signed");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET", "browser-bucket");
  vi.stubEnv("SUPABASE_STORAGE_BUCKET", "server-bucket");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_SIGNED_URL_EXPIRES_IN", "43200.9");
  signing.from.mockReset().mockReturnValue({ createSignedUrl: signing.sign });
  signing.sign.mockReset().mockResolvedValue({ data: { signedUrl: "https://signed.example/asset" }, error: null });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); localStorage.clear(); });

it("公開バケット設定と丸めたTTLで署名し、同じ画像をキャッシュから返す", async () => {
  const { resolveClientSignedStorageUrl } = await import("./storageSignedClient");
  expect(await resolveClientSignedStorageUrl("images/a.jpg", "image")).toBe("https://signed.example/asset");
  expect(await resolveClientSignedStorageUrl("/images/a.jpg", "image")).toBe("https://signed.example/asset");
  expect(signing.from).toHaveBeenCalledWith("browser-bucket");
  expect(signing.sign).toHaveBeenCalledExactlyOnceWith("images/a.jpg", 43200);
});

it("公開設定が未指定ならサーバー側バケット名へフォールバックする", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET", undefined);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_SIGNED_URL_EXPIRES_IN", "invalid");
  const { resolveClientSignedStorageUrl } = await import("./storageSignedClient");
  await resolveClientSignedStorageUrl("models/a.obj", "model");
  expect(signing.from).toHaveBeenCalledWith("server-bucket");
  expect(signing.sign).toHaveBeenCalledWith("models/a.obj", 21600);
});

it("publicモードでは署名せず、signedモードの失敗はnullで返す", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_STORAGE_MODE", "public");
  const { resolveClientSignedStorageUrl } = await import("./storageSignedClient");
  expect(await resolveClientSignedStorageUrl("images/a.jpg")).toBeNull();
  expect(signing.sign).not.toHaveBeenCalled();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_STORAGE_MODE", "signed");
  signing.sign.mockResolvedValueOnce({ data: null, error: { message: "test failure" } });
  expect(await resolveClientSignedStorageUrl("images/a.jpg")).toBeNull();
});

it("ブラウザーの新しい署名要求では呼び出し時の設定を読む", async () => {
  const { resolveClientSignedStorageUrl } = await import("./storageSignedClient");
  await resolveClientSignedStorageUrl("images/a.jpg");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET", "changed");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_SIGNED_URL_EXPIRES_IN", "7200");
  await resolveClientSignedStorageUrl("images/b.jpg");
  expect(signing.from).toHaveBeenLastCalledWith("changed");
  expect(signing.sign).toHaveBeenLastCalledWith("images/b.jpg", 7200);
});

it("signedモードでも同梱の日本語画像は原名・hex・自Storageの公開/署名URLから署名APIなしで表示する", async () => {
  const { resolveClientStorageUrls } = await import("./storageSignedClient");
  const name = "かっこうだんご.jpg";
  const hex = "images/spots/ue3818be381a3e38193e38186e381a0e38293e381942e6a7067";
  const paths = [
    `images/spots/${name}`,
    hex,
    `https://storage.example/storage/v1/object/public/browser-bucket/${hex}`,
    `https://storage.example/storage/v1/object/sign/browser-bucket/${hex}?token=test`,
    `images/thumb/spots/${name}`,
    `/images/thumb/spots/${encodeURIComponent(name)}`,
    `https://storage.example/storage/v1/object/public/browser-bucket/${hex.replace("images/", "images/thumb/")}`,
  ];
  const urls = await resolveClientStorageUrls(paths, "image");
  for (const path of paths) expect(urls.get(path)).toBe(`/images/spots/${encodeURIComponent(name)}`);
  expect(signing.from).not.toHaveBeenCalled();
  expect(signing.sign).not.toHaveBeenCalled();
});

it("同梱されていないサムネイルは別名のまま署名を要求する", async () => {
  const { resolveClientStorageUrl } = await import("./storageSignedClient");
  const path = "images/thumb/spots/remote-only.jpg";
  expect(await resolveClientStorageUrl(path, "image")).toBe("https://signed.example/asset");
  expect(signing.sign).toHaveBeenCalledExactlyOnceWith(path, 43200);
});

it.each([
  "https://foreign.example/storage/v1/object/public/browser-bucket/images/a.jpg",
  "https://storage.example:8443/storage/v1/object/public/browser-bucket/images/a.jpg",
  "https://storage.example/storage/v1/object/public/other/images/a.jpg",
  "https://storage.example/storage/v1/object/public/browser-bucket/documents/a.jpg",
  "https://fixture@storage.example/storage/v1/object/public/browser-bucket/images/a.jpg",
  "https://fixture:dummy@storage.example/storage/v1/object/public/browser-bucket/images/a.jpg",
  "https://storage.example/preview?url=https://storage.example/storage/v1/object/public/browser-bucket/images/a.jpg",
])("ブラウザーで署名対象外のURLはそのまま返す (%s)", async url => {
  const { resolveClientStorageUrl } = await import("./storageSignedClient");
  expect(await resolveClientStorageUrl(url, "image")).toBe(url);
  expect(signing.from).not.toHaveBeenCalled();
  await resolveClientStorageUrl("images/a.jpg", "image");
  expect(await resolveClientStorageUrl(url, "image")).toBe(url);
  expect(signing.sign).toHaveBeenCalledTimes(1);
});

it.each(["images/./a.jpg", "/images/../a.jpg", "models/%2e%2e/a.obj"])("相対パスのドット区間を署名しない (%s)", async path => {
  const { resolveClientSignedStorageUrl } = await import("./storageSignedClient");
  expect(await resolveClientSignedStorageUrl(path)).toBe(null);
  expect(signing.from).not.toHaveBeenCalled();
});

it("モデルの相対パスと公開URLを同じキーで署名する", async () => {
  const { resolveClientSignedStorageUrl } = await import("./storageSignedClient");
  const url = "https://storage.example/storage/v1/object/public/browser-bucket/models/a.obj?v=2#preview";
  expect(await resolveClientSignedStorageUrl(url, "model")).toBe("https://signed.example/asset");
  expect(await resolveClientSignedStorageUrl("/models/a.obj", "model")).toBe("https://signed.example/asset");
  expect(signing.sign).toHaveBeenCalledExactlyOnceWith("models/a.obj", 43200);
});

it("同一origin・同一バケットの公開URLは検索条件とフラグメントを除いて署名する", async () => {
  const { resolveClientSignedStorageUrl } = await import("./storageSignedClient");
  const url = "https://storage.example/storage/v1/object/public/browser-bucket/images/a.jpg?v=2#preview";
  expect(await resolveClientSignedStorageUrl(url, "image")).toBe("https://signed.example/asset");
  expect(signing.sign).toHaveBeenCalledExactlyOnceWith("images/a.jpg", 43200);
});

it("署名成功後にタイマーが残らず20秒後も誤警告しない", async () => {
  const { resolveClientSignedStorageUrl } = await import("./storageSignedClient");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(await resolveClientSignedStorageUrl("images/a.jpg", "image")).toBe("https://signed.example/asset");
    // localStorageの変更通知など、同一時刻のタスクを先に処理する。
    await vi.advanceTimersByTimeAsync(0);
    expect.soft(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(warn).not.toHaveBeenCalled();
  } finally { warn.mockRestore(); }
});

for (const cache of ["メモリ", "localStorage"] as const) {
  it.each([
    ["NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET", "new-bucket", "new-bucket"],
    ["NEXT_PUBLIC_SUPABASE_URL", "https://new.example", "browser-bucket"],
  ])(`${cache}に残る移行前の署名を同一パスへ流用しない (%s)`, async (setting, value, newBucket) => {
    const path = "images/a.jpg";
    const previous = `https://storage.example/storage/v1/object/sign/browser-bucket/${path}?token=old`;
    const origin = setting === "NEXT_PUBLIC_SUPABASE_URL" ? value : "https://storage.example";
    const current = `${origin}/storage/v1/object/sign/${newBucket}/${path}?token=new`;
    signing.sign.mockResolvedValueOnce({ data: { signedUrl: previous }, error: null })
      .mockResolvedValueOnce({ data: { signedUrl: current }, error: null });
    const initial = await import("./storageSignedClient");
    expect(await initial.resolveClientSignedStorageUrl(path, "image")).toBe(previous);

    vi.stubEnv(setting, value);
    if (cache === "localStorage") vi.resetModules();
    const migrated = await import("./storageSignedClient");
    expect(await migrated.resolveClientSignedStorageUrl(path, "image")).toBe(current);
    expect(signing.from).toHaveBeenLastCalledWith(newBucket);
    // 同じ移行先では再読み込み後も新しい署名を使い回せる。
    vi.resetModules();
    const reloaded = await import("./storageSignedClient");
    expect(await reloaded.resolveClientSignedStorageUrl(path, "image")).toBe(current);
    expect(signing.sign).toHaveBeenCalledTimes(2);
  });
}
