import { afterEach, describe, expect, it, vi } from "vitest";

type StrategyOptions = {
  fetchOptions?: RequestInit;
  plugins?: Array<{ handlerDidError?: (context: { request: Request; error: Error }) => Promise<Response> }>;
};

const captured = vi.hoisted(() => ({ config: null as null | {
  runtimeCaching: Array<{ matcher: (context: { request: Request; url: URL }) => boolean; handler: { options: StrategyOptions } }>;
} }));
vi.mock("@serwist/next/worker", () => ({ defaultCache: [] }));
vi.mock("serwist", () => ({
  Serwist: class {
    constructor(config: typeof captured.config) { captured.config = config; }
    addEventListeners() {}
  },
  NetworkOnly: class {
    /** @param options - 通信専用の設定 @example new NetworkOnly({}); */
    constructor(readonly options: StrategyOptions = {}) {}
  },
  NetworkFirst: class {
    /** @param options - 通信優先の設定 @example new NetworkFirst({}); */
    constructor(readonly options: StrategyOptions = {}) {}
  },
  CacheFirst: class {
    /** @param options - キャッシュ優先の設定 @example new CacheFirst({}); */
    constructor(readonly options: StrategyOptions = {}) {}
  },
  ExpirationPlugin: class {},
}));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });

const signed = [
  "https://project.supabase.co/storage/v1/object/sign/bucket/images/a.jpg?token=fixture",
  "https://external.example/storage/v1/render/image/sign/bucket/images/b.jpg?width=128&token=fixture",
];
const signedUrls = [...signed, ...signed.map(url => new URL(
  `/_next/image?w=256&url=${encodeURIComponent(url)}&q=75`, window.location.origin,
).href)];
const publicImage = "https://project.supabase.co/storage/v1/object/public/bucket/images/a.jpg";
const publicImages = [
  publicImage,
  new URL(`/_next/image?url=${encodeURIComponent(publicImage)}&w=256&q=75`, window.location.origin).href,
  "https://tile.openstreetmap.org/1/1/1.png",
];

describe("private API service worker policy", () => {
  it("APIとAuthorization付き通信は画像キャッシュより前にNetworkOnlyへ入る", async () => {
    await import("./sw");
    const first = captured.config!.runtimeCaching[0];
    const { NetworkOnly } = await import("serwist");
    expect(first.handler).toBeInstanceOf(NetworkOnly);
    expect(first.handler).toMatchObject({ options: { fetchOptions: { cache: "no-store" } } });
    const api = new URL("/api/me/favorites", window.location.origin);
    expect(first.matcher({ url: api, request: new Request(api) })).toBe(true);
    const rest = new URL("https://storage.example/rest/v1/favorites");
    expect(first.matcher({ url: rest, request: new Request(rest, { headers: { authorization: "Bearer test" } }) })).toBe(true);
  });

  it.each(signedUrls)("署名画像は最初のNetworkOnlyで処理する (%s)", async href => {
    await import("./sw");
    const { NetworkOnly } = await import("serwist");
    const first = captured.config!.runtimeCaching[0];
    const request = new Request(href);
    Object.defineProperty(request, "destination", { value: "image" });
    expect(first.handler).toBeInstanceOf(NetworkOnly);
    expect(first.matcher({ request, url: new URL(href) })).toBe(true);
  });

  it.each(publicImages)("公開画像と地図タイルは引き続きCacheFirstで処理する (%s)", async href => {
    await import("./sw");
    const { CacheFirst } = await import("serwist");
    const request = new Request(href);
    Object.defineProperty(request, "destination", { value: "image" });
    const match = captured.config!.runtimeCaching.find(rule => rule.matcher({ request, url: new URL(href) }));
    expect(match?.handler).toBeInstanceOf(CacheFirst);
  });

  it("地図タイルの通信断だけを画像取得失敗として返し、本人APIや他の処理には適用しない", async () => {
    await import("./sw");
    const { CacheFirst, NetworkOnly } = await import("serwist");
    const rules = captured.config!.runtimeCaching;
    const url = new URL("https://tile.openstreetmap.org/1/1/1.png");
    const request = new Request(url);
    Object.defineProperty(request, "destination", { value: "image" });
    const tile = rules.find(rule => rule.matcher({ request, url }));
    expect(tile?.handler).toBeInstanceOf(CacheFirst);
    const api = new URL("/api/me/municipal-stamps", window.location.origin);
    const personal = rules.find(rule => rule.matcher({ url: api, request: new Request(api) }));
    expect(personal?.handler).toBeInstanceOf(NetworkOnly);
    const handlers = rules.flatMap(rule => (rule.handler.options.plugins ?? [])
      .filter(plugin => plugin.handlerDidError)
      .map(plugin => ({ rule, plugin })));
    expect(handlers).toHaveLength(1);
    expect(handlers[0].rule).toBe(tile);
    const response = await handlers[0].plugin.handlerDidError!({ request, error: new TypeError("Failed to fetch") });
    expect(response).toBeInstanceOf(Response);
    expect(response).toMatchObject({ type: "error", ok: false, status: 0, body: null });
  });

  it("activateで旧RESTキャッシュ、同一originのAPI応答と署名画像だけを消去する", async () => {
    let activate!: (event: { waitUntil: (promise: Promise<unknown>) => void }) => void;
    vi.spyOn(window, "addEventListener").mockImplementation((type, listener) => {
      if (String(type) === "activate") activate = listener as unknown as typeof activate;
    });
    const apiRequest = new Request(new URL("/api/auth/session", window.location.origin));
    const staticRequest = new Request(new URL("/logo.png", window.location.origin));
    const privateRequests = [apiRequest, ...signedUrls.map(url => new Request(url))];
    const requests = [...privateRequests, staticRequest, ...publicImages.map(url => new Request(url))];
    const cache = { keys: vi.fn().mockResolvedValue(requests), delete: vi.fn().mockResolvedValue(true) };
    const storage = { keys: vi.fn().mockResolvedValue(["other-runtime"]), open: vi.fn().mockResolvedValue(cache), delete: vi.fn().mockResolvedValue(true) };
    vi.stubGlobal("caches", storage);
    await import("./sw");
    let work!: Promise<unknown>;
    activate({ waitUntil: (promise) => { work = promise; } });
    await work;
    expect(storage.delete).toHaveBeenCalledWith("voja-network-data");
    const deletedUrls = cache.delete.mock.calls.map(([request]) => request.url);
    expect(deletedUrls.sort()).toEqual(privateRequests.map(request => request.url).sort());
  });
});
