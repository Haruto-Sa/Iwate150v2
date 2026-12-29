import "server-only";
import { ApiError } from "./apiGuards";
import { getServerAdminClient } from "./authServer";
import { accountSubject } from "./browserSessionId";
import type { UserRole } from "./types";

/**
 * ログイン時と同じ利用者行であることを確認し、現在の権限を取得する。
 * @param user - サーバーの auth() が返したセッション利用者
 * @returns 本人行。削除済みの場合だけnull。確認できない場合は例外
 * @example await fetchSessionOwner(session.user);
 */
export async function fetchSessionOwner(user: { id: string; appUserId?: number }): Promise<{
  id: number; auth_id: string; role: UserRole;
} | null> {
  const { appUserId } = user;
  if (!appUserId || !Number.isSafeInteger(appUserId) || appUserId < 1) {
    throw new ApiError(401, "ログインが必要です。");
  }
  const client = getServerAdminClient();
  if (!client) throw new ApiError(503, "保存サービスを利用できません。");
  const { data, error } = await client.from("users").select("id,auth_id,role").eq("id", appUserId).maybeSingle();
  if (error) throw new ApiError(503, "本人情報を確認できません。");
  if (data === null) return null;
  if (data.id !== appUserId || typeof data.auth_id !== "string" || !data.auth_id ||
      accountSubject(data.auth_id, appUserId) !== user.id) {
    throw new ApiError(503, "本人情報を確認できません。");
  }
  return { id: data.id, auth_id: data.auth_id, role: data.role };
}
