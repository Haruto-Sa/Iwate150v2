import { handleMunicipalStamps } from "@/lib/municipalStampApi";
/** @param request - 本人の一覧要求 @returns 非キャッシュ一覧 @example GET(request); */
export function GET(request: Request) { return handleMunicipalStamps(request); }
/** @param request - 取得位置と同意 @returns 保存結果 @example POST(request); */
export function POST(request: Request) { return handleMunicipalStamps(request); }
/** @param request - 削除する市町村 @returns 削除結果 @example DELETE(request); */
export function DELETE(request: Request) { return handleMunicipalStamps(request); }
