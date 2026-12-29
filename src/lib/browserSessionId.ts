import "server-only";
import { createHmac } from "node:crypto";
import { ApiError } from "./apiGuards";

/**
 * DB用の識別子と分離した、ブラウザー照合専用の値を作る。
 * @param input - 用途と対象を区切った入力
 * @returns 認証鍵の更新で無効になる照合値
 * @example browserMac("iwate150:browser-session:v1\0...");
 */
function browserMac(input: string): string {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("Session secret is required");
  return createHmac("sha256", secret).update(input).digest("base64url");
}

/**
 * Cookie再発行でも変わらない初回期限に画面の照合値を結び付ける。
 * @param identity - ログインした利用者行に結び付いたセッションの主体
 * @param expires - セッションの絶対期限
 * @returns 画面と本人APIで照合するID
 * @example browserSessionId(identity, session.expires);
 */
export function browserSessionId(identity: string, expires: string): string {
  return browserMac(`iwate150:browser-session:v1\0${expires}\0${identity}`);
}

/**
 * 同一の外部アカウントでも削除後の再登録は別のセッション主体にする。
 * @param identity - DBと照合した外部アカウント識別子
 * @param appUserId - ログイン時の利用者番号
 * @returns 暗号化Cookieに保存する仮名ID
 * @example accountSubject(identity, user.id);
 */
export function accountSubject(identity: string, appUserId: number): string {
  return browserMac(`iwate150:account-session:v1\0${appUserId}\0${identity}`);
}

/**
 * 再ログイン後も同じアカウントで端末の取り込み記録を判別する。
 * @param identity - サーバーの本人ID
 * @returns 取り込み専用のキー
 * @example favoriteImportOwner(identity);
 */
export function favoriteImportOwner(identity: string): string {
  return browserMac(`iwate150:favorite-import:v1\0${identity}`);
}

/**
 * Cookieの利用者が変わった後の古い画面の操作を拒否する。
 * @param request - 本人APIの要求
 * @param identity - Cookieから確定した本人ID
 * @param expires - セッションの絶対期限
 * @returns 検証済みの画面用ID
 * @example assertBrowserSession(request, identity, session.expires);
 */
export function assertBrowserSession(request: Request, identity: string, expires: string): string {
  const expected = browserSessionId(identity, expires);
  if (request.headers.get("x-session-user") !== expected) {
    throw new ApiError(409, "利用者が変更されました。再読み込みしてください。");
  }
  return expected;
}
