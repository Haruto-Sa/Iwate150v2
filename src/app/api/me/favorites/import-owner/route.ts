import "server-only";
import { createHash } from "node:crypto";
import { auth } from "@/auth";
import { ApiError } from "@/lib/apiGuards";
import { assertBrowserSession, favoriteImportOwner } from "@/lib/browserSessionId";
import { privateJson } from "@/lib/privateUserApi";
import { fetchSessionOwner } from "@/lib/sessionOwner";

/**
 * 端末に残る旧形式の所有者と取り込み用キーを、元の値を送受信せず照合する。
 * @param request - 照合値だけを含む読取要求
 * @returns 同一利用者または未割当なら取り込み用キー、別人ならnull
 * @example await GET(request);
 */
export async function GET(request: Request) {
  try {
    const session = await auth();
    if (!session?.user?.id) throw new ApiError(401, "ログインが必要です。");
    const browserId = assertBrowserSession(request, session.user.id, session.expires);
    const proof = request.headers.get("x-import-owner");
    if (new URL(request.url).search || (proof !== null && !/^[a-f0-9]{64}$/.test(proof))) {
      throw new ApiError(400, "確認情報が不正です。");
    }
    const current = await fetchSessionOwner(session.user);
    if (!current) throw new ApiError(503, "本人情報を確認できません。");
    const identity = current.auth_id;
    const owner = favoriteImportOwner(identity);
    const matches = proof === null || [owner, identity].some(value =>
      createHash("sha256").update(`${browserId}\0${value}`).digest("hex") === proof
    );
    return privateJson({ owner: matches ? owner : null });
  } catch (error) {
    return error instanceof ApiError
      ? privateJson({ error: error.message }, error.status)
      : privateJson({ error: "取り込み先を確認できません。" }, 503);
  }
}
