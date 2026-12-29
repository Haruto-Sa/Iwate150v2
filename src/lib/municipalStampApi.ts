import "server-only";
import { auth } from "@/auth";
import { assertBrowserSession } from "./browserSessionId";
import { getServerAdminClient } from "./authServer";
import { ApiError, assertSameOrigin, readLimitedJson } from "./apiGuards";
import { privateJson } from "./privateUserApi";
import { locateIwateMunicipality } from "./municipalBoundaryServer";
import { validateMunicipalFix, requireMunicipality } from "./municipalStampPolicy";
import manifest from "../../data/municipalities/manifest.json";

const fields = "id,municipality_code,collected_on,approximate_lat,approximate_lng";

/**
 * 本人の市町村記録を操作する。位置はPOST本文だけで受け取り、ログやURLへ出さない。
 * @param request - 本人APIリクエスト
 * @returns 本人限定・非キャッシュ応答
 * @example handleMunicipalStamps(request);
 */
export async function handleMunicipalStamps(request: Request) {
  try {
    const session = await auth();
    const identity = session?.user?.id;
    if (!identity) throw new ApiError(401, "ログインが必要です。");
    assertBrowserSession(request, identity, session.expires);
    if (new URL(request.url).search) throw new ApiError(400, "検索条件が不正です。");
    if (request.method !== "GET") assertSameOrigin(request);
    const client = getServerAdminClient();
    if (!client) throw new ApiError(503, "保存サービスを利用できません。");
    const { data: owner, error: ownerError } = await client.from("users").select("id").eq("auth_id", identity).maybeSingle();
    if (ownerError || !owner || !Number.isSafeInteger(owner.id) || owner.id <= 0) throw new ApiError(503, "本人情報を確認できません。");
    if (request.method === "GET") {
      const { data, error } = await client.from("municipal_stamps").select(fields).eq("user_id", owner.id).order("municipality_code").limit(33);
      if (error || !Array.isArray(data)) throw new ApiError(503, "市町村の記録を取得できません。再試行してください。");
      return privateJson({ items: data });
    }
    if (request.method === "DELETE") {
      const body = await readLimitedJson(request, ["municipalityCode"]);
      if (!manifest.municipalities.some(city => city.code === body.municipalityCode)) throw new ApiError(400, "市町村が不正です。");
      const { error } = await client.from("municipal_stamps").delete().eq("user_id", owner.id).eq("municipality_code", body.municipalityCode);
      if (error) throw new ApiError(503, "記録を削除できません。");
      return privateJson({ success: true });
    }
    if (request.method !== "POST") throw new ApiError(405, "この操作は利用できません。");
    const body = await readLimitedJson(request, ["lat", "lng", "accuracy", "timestamp", "saveLocation"]);
    const now = Date.now();
    const fix = validateMunicipalFix(body, now);
    const city = requireMunicipality(await locateIwateMunicipality(fix), fix.accuracy);
    const { error } = await client.from("municipal_stamps").upsert({
      user_id: owner.id, municipality_code: city.code,
      collected_on: new Date(now + 9 * 3600000).toISOString().slice(0, 10),
      approximate_lat: fix.saveLocation ? Math.round(fix.lat * 1000) / 1000 : null,
      approximate_lng: fix.saveLocation ? Math.round(fix.lng * 1000) / 1000 : null,
    }, { onConflict: "user_id,municipality_code", ignoreDuplicates: true });
    if (error) throw new ApiError(503, "記録を保存できません。");
    const { data, error: readError } = await client.from("municipal_stamps").select(fields).eq("user_id", owner.id).eq("municipality_code", city.code).maybeSingle();
    if (readError || !data) throw new ApiError(503, "保存結果を確認できません。再試行してください。");
    return privateJson({ item: data });
  } catch (error) {
    return privateJson({ error: error instanceof ApiError ? error.message : "保存サービスを利用できません。" }, error instanceof ApiError ? error.status : 503);
  }
}
