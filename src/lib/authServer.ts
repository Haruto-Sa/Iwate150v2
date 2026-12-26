import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AdminUserSummary, UserRole } from "@/lib/types";

type IdentityPayload = {
  identityId: string;
};

let adminClient: SupabaseClient | null | undefined;

/**
 * service_role 用の Supabase クライアントを返す。
 *
 * @returns Supabase client。環境変数不足時は null
 * @example
 * const client = getServerAdminClient();
 */
export function getServerAdminClient(): SupabaseClient | null {
  if (adminClient !== undefined) return adminClient;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    adminClient = null;
    return adminClient;
  }

  adminClient = createClient(url, serviceRoleKey, {
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10_000) }),
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return adminClient;
}

/**
 * 値が有効なロールか判定する。
 *
 * @param value - 判定対象
 * @returns true の場合は UserRole
 * @example
 * isUserRole("admin");
 */
export function isUserRole(value: unknown): value is UserRole {
  return value === "user" || value === "admin" || value === "super_admin";
}

/**
 * 管理者の認可に必要な利用者番号と現在の権限を取得する。
 *
 * @param identityId - 認証 ID
 * @returns ユーザー。取得不可時は null
 * @example
 * await fetchAppUserByIdentity("user_123");
 */
export async function fetchAppUserByIdentity(identityId: string): Promise<AdminUserSummary | null> {
  const client = getServerAdminClient();
  if (!client) return null;

  const { data, error } = await client.from("users").select("id,role").eq("auth_id", identityId).maybeSingle();
  if (error) {
    console.warn("[auth] app user lookup failed");
    return null;
  }
  return data ? { id: data.id, role: data.role } : null;
}

/**
 * 認証ユーザーを `public.users` と同期する。
 * プロフィール削除済みの既存行は書き込まず、読み取った現在の権限を返す。
 *
 * @param payload - identity 情報
 * @returns 同期後ユーザー。Supabase 未設定・失敗時は null
 * @example
 * await syncAppUserFromIdentity({ identityId: "user_123" });
 */
export async function syncAppUserFromIdentity(payload: IdentityPayload): Promise<AdminUserSummary | null> {
  const client = getServerAdminClient();
  if (!client) return null;

  // 旧プロフィール消去の要否をサインイン時だけ確認する。取得失敗時には新規作成しない。
  const { data: existing, error: lookupError } = await client.from("users")
    .select("id,role,email,display_name").eq("auth_id", payload.identityId).maybeSingle();
  if (lookupError) {
    console.warn("[auth] app user lookup failed");
    return null;
  }
  if (existing) {
    const summary = { id: existing.id, role: existing.role };
    if (existing.email === null && existing.display_name === "Traveler") return summary;

    const { data, error } = await client
      .from("users")
      .update({
        email: null,
        display_name: "Traveler",
      })
      .eq("id", existing.id)
      .select("id,role")
      .single();

    if (error) {
      console.warn("[auth] app user update failed");
      return summary;
    }
    return data ? { id: data.id, role: data.role } : null;
  }

  const { data, error } = await client
    .from("users")
    .insert({
      auth_id: payload.identityId,
      email: null,
      display_name: "Traveler",
      role: "user",
    })
    .select("id,role")
    .single();

  if (error) {
    // 同時の初回ログインではUNIQUE制約の勝者が作った行を再取得する。
    if (error.code === "23505") return fetchAppUserByIdentity(payload.identityId);
    console.warn("[auth] app user insert failed");
    return null;
  }
  return data ? { id: data.id, role: data.role } : null;
}
