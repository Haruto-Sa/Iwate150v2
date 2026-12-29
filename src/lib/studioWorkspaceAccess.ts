import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { fetchSessionOwner } from "./sessionOwner";

/**
 * レイアウトが再利用される遷移でも管理データの取得前に権限を確認する。
 * 同じサーバー描画リクエスト内の照合だけを共有する。
 * @returns 現在の管理権限。未認証・権限不足の場合は転送する
 * @example const role = await requireWorkspaceAccess();
 */
export const requireWorkspaceAccess = cache(async () => {
  const session = await auth();
  if (!session?.user?.id) redirect("/login?next=/studio");

  const currentUser = await fetchSessionOwner(session.user).catch(() => null);
  if (!currentUser || (currentUser.role !== "admin" && currentUser.role !== "super_admin")) {
    redirect("/studio/access?denied=1");
  }
  return currentUser.role;
});
