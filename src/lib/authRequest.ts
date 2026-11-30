import "server-only";
import { NextRequest } from "next/server";
import { getAuthOrigin } from "./authOrigin";

/**
 * Auth.jsへ渡す前に正規オリジン・本文サイズ・読み取り時間を検証する。
 * OAuth callbackのGETは外部サイトから戻るためOriginを要求しない。
 * @param request - 認証APIリクエスト
 * @param handler - Auth.jsのGET/POSTハンドラー
 * @returns 非キャッシュの認証応答
 * @example handleAuthRequest(request, handlers.POST);
 */
export async function handleAuthRequest(request: NextRequest, handler: (request: NextRequest) => Promise<Response>): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store, max-age=0" };
  let origin: string;
  try { origin = getAuthOrigin(request.url); }
  catch { return Response.json({ error: "認証設定を確認できません。" }, { status: 503, headers }); }
  if (request.method === "POST" && request.headers.get("origin") !== origin) {
    return Response.json({ error: "送信元を確認できません。" }, { status: 403, headers });
  }
  let body: Uint8Array | undefined;
  if (request.method === "POST") {
    const type = request.headers.get("content-type")?.split(";")[0].trim();
    if (type !== "application/x-www-form-urlencoded" && type !== "application/json") {
      return Response.json({ error: "本文形式が不正です。" }, { status: 415, headers });
    }
    const reader = request.body?.getReader();
    if (!reader) return Response.json({ error: "本文が必要です。" }, { status: 400, headers });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(408), 5000); });
    try {
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { value, done } = await Promise.race([reader.read(), timeout]);
        if (done) break;
        size += value.byteLength;
        if (size > 16384) throw 413;
        chunks.push(value);
      }
      body = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
    } catch (error) {
      return Response.json({ error: "認証リクエストを読み取れません。" }, { status: error === 408 || error === 413 ? error : 400, headers });
    } finally { clearTimeout(timer); void reader.cancel().catch(() => {}); }
  }
  const url = new URL(request.url);
  const canonical = new URL(url.pathname + url.search, origin);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("host", canonical.host);
  requestHeaders.delete("x-forwarded-host");
  requestHeaders.delete("x-forwarded-proto");
  const normalized = new NextRequest(canonical, { method: request.method, headers: requestHeaders, body: body as BodyInit | undefined });
  const response = await handler(normalized);
  response.headers.set("Cache-Control", headers["Cache-Control"]);
  return response;
}
