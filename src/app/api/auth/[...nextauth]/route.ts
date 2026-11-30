import { handlers } from "@/auth";
import { handleAuthRequest } from "@/lib/authRequest";
import type { NextRequest } from "next/server";

/** @param request - 認証読取またはOAuth callback @returns 非キャッシュ応答 @example GET(request); */
export function GET(request: NextRequest) { return handleAuthRequest(request, handlers.GET); }
/** @param request - CSRF検証前の認証操作 @returns 入力制限付き応答 @example POST(request); */
export function POST(request: NextRequest) { return handleAuthRequest(request, handlers.POST); }
