import { ApiError } from "./apiGuards";
import type { MunicipalityLocation } from "./municipalBoundaries";

/**
 * 測位の鮮度・精度を検証する。位置は戻り値以外へ記録しない。
 * @param body - 明示取得の入力 @param now - サーバー時刻
 * @returns 検証済み測位と地点保存への同意
 * @example validateMunicipalFix(body, Date.now());
 */
export function validateMunicipalFix(body: Record<string, unknown>, now: number) {
  const { lat, lng, accuracy, timestamp, saveLocation } = body;
  if (typeof lat !== "number" || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
      typeof lng !== "number" || !Number.isFinite(lng) || Math.abs(lng) > 180 ||
      typeof accuracy !== "number" || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 100 ||
      typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp > now + 5000 || now - timestamp > 60000 ||
      typeof saveLocation !== "boolean") throw new ApiError(400, "新しい位置を十分な精度で取得してください。");
  return { lat, lng, accuracy, saveLocation };
}

/**
 * 精度円と20mの余裕が行政境界内に収まる場合だけ取得を許可する。
 * @param location - サーバーの包含判定 @param accuracy - 測位精度
 * @returns 取得自治体 @example requireMunicipality(location, 20);
 */
export function requireMunicipality(location: MunicipalityLocation, accuracy: number) {
  if (location.status !== "inside" || location.boundaryDistanceMeters <= accuracy + 20) {
    throw new ApiError(400, "岩手県内の市町村境界から離れた場所で、もう一度取得してください。");
  }
  return location;
}
