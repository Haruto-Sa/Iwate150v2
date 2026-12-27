"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  SessionProvider as NextAuthSessionProvider,
  signIn as nextAuthSignIn,
  signOut as nextAuthSignOut,
  useSession,
} from "next-auth/react";

type AuthStatus = "loading" | "authenticated" | "unauthenticated";

type AuthUser = {
  id: string;
  email: string | null | undefined;
  name: string | null | undefined;
  role: "user" | "admin" | "super_admin";
};

type AuthContextValue = {
  user: AuthUser | null;
  status: AuthStatus;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
  signIn: typeof nextAuthSignIn;
};

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * 認証状態をアプリ全体へ共有する Provider。
 *
 * @param props.children - 子要素
 * @returns Provider
 * @example
 * <SessionProvider><App /></SessionProvider>
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  return (
    <NextAuthSessionProvider refetchOnWindowFocus={false}>
      <AuthSessionBridge>{children}</AuthSessionBridge>
    </NextAuthSessionProvider>
  );
}

/**
 * 表示中の本人情報を期限到達時とページ復帰時に隠す。APIの認可はサーバーで行う。
 * @param expires - サーバーが返したセッション期限
 * @returns 有効な期限の内側であればtrue
 * @example const valid = useSessionLifetime(data?.expires);
 */
function useSessionLifetime(expires: string | undefined) {
  const deadline = expires ? Date.parse(expires) : NaN;
  const subscribe = useCallback((notify: () => void) => {
    if (!(deadline > Date.now())) return () => {};
    let timer: number;
    /** 休止や時計の変更後も残り時間で再予約する。@returns なし @example check(); */
    function check() {
      window.clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining > 0) timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647));
      else notify();
    }
    check();
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [deadline]);
  return useSyncExternalStore(subscribe, () => deadline > Date.now(), () => false);
}

/**
 * NextAuth の session を既存 hook 互換形へ橋渡しする。
 *
 * @param props.children - 子要素
 * @returns Provider
 * @example
 * <AuthSessionBridge>{children}</AuthSessionBridge>
 */
function AuthSessionBridge({ children }: { children: ReactNode }) {
  const { data, status: sessionStatus, update } = useSession();
  const valid = useSessionLifetime(data?.expires);
  const checking = useRef(false);
  const repeat = useRef(false);
  const [verification, setVerification] = useState<"loading" | typeof data>(null);
  // 別タブから同期された新しいセッションに、前回の失敗を持ち越さない。
  if (verification && verification !== "loading" && verification !== data) setVerification(null);
  useEffect(() => {
    if (!data) return;
    const deadline = Date.parse(data.expires);
    /** 連続復帰時も最後の照会が済むまで本人情報を隠す。@returns 再確認の完了 @example await onVisibility(); */
    async function onVisibility() {
      if (document.visibilityState !== "visible") return;
      if (checking.current) { repeat.current = true; return; }
      if (sessionStatus !== "authenticated" || !(deadline > Date.now())) return;
      checking.current = true;
      setVerification("loading");
      let lastSession = data;
      try {
        let confirmed;
        do {
          repeat.current = false;
          confirmed = await update();
          if (confirmed) lastSession = confirmed;
        } while (repeat.current);
        // Auth.jsのupdateが未認証応答の後も保持する、直前のdataだけを無効にする。
        setVerification(confirmed?.user?.id ? null : lastSession);
      } catch {
        setVerification(lastSession);
      } finally {
        checking.current = false;
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [data, sessionStatus, update]);
  const status: AuthStatus = sessionStatus === "authenticated" && (!valid || !data?.user?.id || verification === data)
    ? "unauthenticated" : verification === "loading" ? "loading" : sessionStatus;

  // data.user の各フィールドを個別に依存にすることで、
  // セッション内容が変わらない限り新しいオブジェクト参照を作らない
  const userId = status === "authenticated" ? data?.user?.id : undefined;
  const userEmail = data?.user?.email;
  const userName = data?.user?.name;
  const userRole = data?.user?.role;

  const user = useMemo<AuthUser | null>(
    () =>
      userId
        ? { id: userId, email: userEmail, name: userName, role: userRole ?? "user" }
        : null,
    [userId, userEmail, userName, userRole]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      refreshSession: async () => {
        await update();
      },
      signOut: async () => {
        await nextAuthSignOut({ redirect: false });
        await update();
      },
      signIn: nextAuthSignIn,
    }),
    // update は useSession が返す安定した関数なので依存に含める
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, status]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * アプリ共通の認証状態を返す。
 *
 * @returns 認証コンテキスト
 * @example
 * const { user, status } = useAuthSession();
 */
export function useAuthSession(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuthSession must be used within SessionProvider");
  }
  return context;
}
