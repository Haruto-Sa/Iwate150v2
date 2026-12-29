import bundledImages from "@/data/bundled-images.json";

/**
 * Supabase Storage URL helper
 *
 * Assumes a single public bucket (default: "iwate150data") with folder prefixes:
 * - images/  (for spot/character images)
 * - models/  (for 3D models OBJ/MTL/GLB)
 *
 * If path is null/undefined or doesn't start with expected prefix,
 * returns the path as-is (for backward compatibility with local /public paths).
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const BUCKET_NAME = getStorageBucket();
const STORAGE_PREFIXES = ["/images/", "/models/", "images/", "models/"] as const;
const ASCII_SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;
/**
 * 公開設定、サーバー設定、既定値の順でStorageバケット名を解決する。
 * @returns バケット名。既存互換のため空文字も設定値として扱う
 * @example const bucket = getStorageBucket();
 */
export function getStorageBucket(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET ??
    process.env.SUPABASE_STORAGE_BUCKET ?? "iwate150data";
}

/**
 * signed URLの有効期限を整数化し、既存の上下限に収める。
 * @returns 3600〜86400秒。非有限値は21600秒
 * @example const expiresIn = getSignedTtlSeconds();
 */
export function getSignedTtlSeconds(): number {
  const raw = Number(process.env.NEXT_PUBLIC_SUPABASE_SIGNED_URL_EXPIRES_IN ?? "21600");
  if (!Number.isFinite(raw)) return 21600;
  return Math.min(86400, Math.max(3600, Math.floor(raw)));
}

/**
 * 既存の legacy/public 互換パスを Storage 相対パスへ正規化する。
 *
 * @param path - `"/images/..."` / `"images/..."` / `"/models/..."` / `"models/..."`
 * @returns Storage 相対パス。対象外の形式なら null
 * @example
 * normalizeStoragePath("/images/spots/foo.jpg"); // => "images/spots/foo.jpg"
 */
export function normalizeStoragePath(path: string): string | null {
  for (const prefix of STORAGE_PREFIXES) {
    if (path.startsWith(prefix)) {
      return path.startsWith("/") ? path.slice(1) : path;
    }
  }
  return null;
}

/**
 * Storage object key 用にパスセグメントを ASCII セーフ形式へ変換する。
 *
 * @param path - Storage 相対パス
 * @returns エンコード済みパス
 * @example
 * encodeStoragePath("models/ごしょどん3.fbx");
 */
export function encodeStoragePath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => toAsciiSafeStorageSegment(decodeURIComponentSafe(segment)))
    .join("/");
}

/**
 * Storage キー用セグメントを ASCII セーフ表現へ変換する。
 *
 * Supabase 側で非ASCIIキーが弾かれるケースに備え、UTF-8 bytes を hex 化した
 * `u<hex>` 形式へフォールバックする。
 *
 * @param segment - パスセグメント
 * @returns ASCII セーフなパスセグメント
 * @example
 * toAsciiSafeStorageSegment("かっこうだんご.jpg");
 */
export function toAsciiSafeStorageSegment(segment: string): string {
  if (ASCII_SAFE_SEGMENT.test(segment)) return segment;
  const bytes = new TextEncoder().encode(segment);
  const hex = Array.from(bytes)
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
  return `u${hex}`;
}

/**
 * decodeURIComponent の安全版。
 *
 * @param value - 任意文字列
 * @returns decode 結果。失敗時は入力値を返す
 * @example
 * decodeURIComponentSafe("%E3%81%82");
 */
export function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const bundledImagePaths = new Map(bundledImages.map((path) => [encodeStoragePath(path), `/${path.split("/").map(encodeURIComponent).join("/")}`]));

/**
 * 同梱済み画像をアプリから配信する。外部ホストや別バケットは置換しない。
 * @param path - DBの相対パスまたは設定済みStorageの公開/署名URL
 * @returns 実在する同梱画像のURL。対象外ならnull
 * @example getBundledImageUrl("images/genres/History.jpg");
 */
export function getBundledImageUrl(path: string | null | undefined): string | null {
  if (!path || path.startsWith("//")) return null;
  let key = path.replace(/^\//, "");
  if (/^https?:\/\//.test(path)) {
    if (!isStorageUrl(path)) return null;
    const { pathname } = new URL(path);
    const prefix = ["public", "sign"].map((mode) => `/storage/v1/object/${mode}/${BUCKET_NAME}/`).find((value) => pathname.startsWith(value));
    if (!prefix) return null;
    key = pathname.slice(prefix.length);
  }
  const encoded = encodeStoragePath(key);
  const direct = bundledImagePaths.get(encoded);
  if (direct || !encoded.startsWith("images/thumb/")) return direct ?? null;
  // migrate_storage_assets.ts が同じ画像を複製した別名。実在する同梱画像だけを使う。
  return bundledImagePaths.get(`images/${encoded.slice("images/thumb/".length)}`) ?? null;
}

/**
 * Build public URL for a Storage asset.
 * @param path - Path in storage (e.g., "images/spots/foo.jpg") or local path (e.g., "/images/foo.jpg")
 * @param type - Asset type hint: "image" | "model" | "generic"
 * @returns Full public URL or null if path is empty
 */
export function getPublicUrl(
  path: string | null | undefined,
  _type: "image" | "model" | "generic" = "generic"
): string | null {
  if (!path) return null;
  const bundled = getBundledImageUrl(path);
  if (bundled) return bundled;

  // If path already starts with http(s), return as-is
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }

  // /images/* と /models/* は legacy DB 値でも Storage 解決できるようにする
  const normalizedStoragePath = normalizeStoragePath(path);
  if (normalizedStoragePath) {
    if (!SUPABASE_URL) {
      return `/${normalizedStoragePath}`;
    }
    const encodedPath = encodeStoragePath(normalizedStoragePath);
    return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET_NAME}/${encodedPath}`;
  }

  // If path starts with "/", keep local public asset path for backward compatibility
  if (path.startsWith("/")) return path;

  // Other relative paths are handled as Storage paths when SUPABASE_URL exists
  if (!SUPABASE_URL) return `/${path}`;
  return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET_NAME}/${encodeStoragePath(path)}`;
}

/**
 * DB の path 値を Storage object key へ変換する。
 *
 * @param path - DB path
 * @returns Storage object key。対象外なら null
 * @example
 * toStorageObjectPath("images/spots/foo.jpg");
 */
export function toStorageObjectPath(path: string | null | undefined): string | null {
  if (!path) return null;

  if (path.startsWith("http://") || path.startsWith("https://")) {
    const marker = `/storage/v1/object/public/${BUCKET_NAME}/`;
    try {
      const { pathname } = new URL(path);
      if (!pathname.startsWith(marker)) return null;
      return encodeStoragePath(pathname.slice(marker.length));
    } catch { return null; }
  }

  const normalized = normalizeStoragePath(path);
  if (!normalized) return null;
  return encodeStoragePath(normalized);
}

/**
 * Convenience wrapper for image URLs
 */
export function getImageUrl(path: string | null | undefined): string | null {
  return getPublicUrl(path, "image");
}

/**
 * Convenience wrapper for 3D model URLs
 */
export function getModelUrl(path: string | null | undefined): string | null {
  return getPublicUrl(path, "model");
}

/**
 * Convert a local path to storage path format
 * e.g., "/images/spots/foo.jpg" -> "images/spots/foo.jpg"
 */
export function toStoragePath(localPath: string): string {
  return localPath.startsWith("/") ? localPath.slice(1) : localPath;
}

/**
 * 設定済みのStorageと同じオリジンかを判定する。
 * @param url - 判定するURL
 * @returns 資格情報を含まない同一オリジンのURLならtrue
 * @example isStorageUrl("https://storage.example/storage/v1/object/public/bucket/images/a.jpg");
 */
export function isStorageUrl(url: string | null | undefined): boolean {
  if (!url || !SUPABASE_URL) return false;
  try {
    const parsed = new URL(url);
    return !parsed.username && !parsed.password && parsed.origin === new URL(SUPABASE_URL).origin;
  } catch { return false; }
}

/**
 * 署名対象を自プロジェクトの画像とモデルに限定する。
 * @param path - カタログの相対パスまたは公開URL
 * @returns 署名を許可するオブジェクトキー。対象外はnull
 * @example getSignableObjectPath("images/spots/a.jpg");
 */
export function getSignableObjectPath(path: string): string | null {
  if (!normalizeStoragePath(path) && !isStorageUrl(path)) return null;
  const key = toStorageObjectPath(path);
  if (!key || key.split("/").some(part => part === "." || part === "..")) return null;
  return normalizeStoragePath(key);
}

/**
 * 個別の署名に失敗しても、他の画像の解決は続ける。
 * @param request - Storageの署名要求
 * @returns 署名URL。失敗または20秒経過時はnull
 * @example await resolveStorageSignature(() => bucket.createSignedUrl(key, ttl));
 */
export async function resolveStorageSignature(
  request: () => Promise<{ data: { signedUrl: string } | null; error: unknown }>,
): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 20_000); });
    const result = await Promise.race([request(), timeout]);
    return result && !result.error && result.data?.signedUrl ? result.data.signedUrl : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
