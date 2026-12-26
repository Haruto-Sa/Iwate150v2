"use client";

import { usePathname } from "next/navigation";

/**
 * Vercel のホーム再生成時に使われる内部パスをブラウザーの表示パスにそろえる。
 * @returns 案内・ナビゲーション表示用のパス
 * @example const pathname = usePublicPathname();
 */
export function usePublicPathname(): string {
  const pathname = usePathname();
  return pathname === "/index" ? "/" : pathname;
}
