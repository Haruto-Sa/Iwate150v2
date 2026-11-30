/**
 * 信頼した設定から認証の正規オリジンを決める。ProductionではリクエストのHostへ依存しない。
 * @param requestUrl - 開発環境だけで使うリクエストURL
 * @returns 正規オリジン。不正・不足設定は例外
 * @example getAuthOrigin("http://localhost:3000/api/auth/session");
 */
export function getAuthOrigin(requestUrl: string): string {
  const configured = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL;
  const deploymentHost = process.env.VERCEL === "1"
    ? (process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL)
    : undefined;
  const value = configured ?? (deploymentHost ? `https://${deploymentHost}` : undefined);
  if (value === undefined && process.env.NODE_ENV === "production") throw new Error("Auth origin is not configured");
  const url = new URL(value ?? requestUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || (value !== undefined && (url.search || url.hash)) ||
      (value !== undefined && !["/", "/api/auth", "/api/auth/"].includes(url.pathname)) ||
      (process.env.NODE_ENV === "production" && url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new Error("Invalid auth origin");
  }
  return url.origin;
}

/**
 * ログイン後の遷移を同一オリジンへ限定する。
 * @param target - クライアントから渡された遷移先
 * @param baseUrl - Auth.jsが確定した正規URL
 * @returns 同一サイトのURL、拒否時はトップページ
 * @example authRedirect("/favorites", "https://app.example");
 */
export function authRedirect(target: string, baseUrl: string): string {
  const base = new URL(baseUrl);
  try {
    const url = new URL(target, base);
    if (url.origin === base.origin && !url.username && !url.password && ["https:", "http:"].includes(url.protocol)) return url.href;
  } catch { /* 不正な遷移先はトップへ戻す。 */ }
  return `${base.origin}/`;
}


/**
 * ログイン画面の「戻る」リンクをサイト内パスだけに限定する。
 * @param value - next検索パラメータ @returns 安全な相対パス
 * @example safeLoginPath("/stamps");
 */
export function safeLoginPath(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return "/";
  return value;
}
