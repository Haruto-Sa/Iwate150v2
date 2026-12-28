"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  SessionProvider as NextAuthSessionProvider,
  signIn as nextAuthSignIn,
  signOut as nextAuthSignOut,
  useSession,
} from "next-auth/react";
import { Button } from "@/components/ui/Button";
import { SECRET_WORKSPACE_PATH } from "@/lib/config";
import { useMenuLanguage } from "@/lib/menuLanguage";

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
  signOut: (reason?: "after-deletion") => Promise<void>;
  signIn: typeof nextAuthSignIn;
};

const AuthContext = createContext<AuthContextValue | null>(null);

type Logout = {
  phase: "pending" | "failed" | "confirmed" | "changed";
  owner: string | undefined;
  deleted: boolean;
  studio: boolean;
};

/**
 * Auth.js の update() は通信失敗でも null を返すため、未認証応答を直接確認する。
 * @returns 現在の本人識別子。200 の JSON null だけを未認証として扱う。
 * @example const owner = await readSessionOwner();
 */
async function readSessionOwner(): Promise<string | null> {
  const response = await fetch("/api/auth/session", {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (response.status !== 200) throw new Error("Session unavailable");
  const session = await response.json();
  if (session === null) return null;
  if (typeof session?.user?.id !== "string" || !session.user.id) throw new Error("Invalid session");
  return session.user.id;
}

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
  const signingOut = useRef(false);
  const [logout, setLogout] = useState<Logout | null>(null);
  const { language, messages } = useMenuLanguage();
  const identity = data?.user?.id;
  // 別タブで利用者が変わったら、旧利用者のログアウトを再送しない。
  const switched = logout && identity && identity !== logout.owner;
  if (logout && !logout.studio && (switched || (logout.phase === "confirmed" && !identity))) setLogout(null);

  /**
   * Auth.js の CSRF 検証と別タブ同期を使い、未認証応答を独立に確認する。
   * @param reason - 本人データ削除後のときだけ指定
   * @returns ログアウト確認または再試行表示の完了
   * @example await signOut("after-deletion");
   */
  const signOut = useCallback(async (reason?: "after-deletion") => {
    if (signingOut.current) return;
    signingOut.current = true;
    const path = window.location.pathname;
    const attempt = {
      owner: logout?.owner ?? identity,
      deleted: reason === "after-deletion",
      studio: path === SECRET_WORKSPACE_PATH || path.startsWith(`${SECRET_WORKSPACE_PATH}/`),
    };
    setLogout({ ...attempt, phase: "pending" });
    try {
      // 初回の確認だけが失敗していた場合や別人に変わった場合は再送しない。
      let owner = logout ? await readSessionOwner() : attempt.owner;
      if (owner === attempt.owner) {
        await nextAuthSignOut({ redirect: false });
        owner = await readSessionOwner();
      }
      if (owner !== null) {
        setLogout({ ...attempt, phase: owner === attempt.owner ? "failed" : "changed" });
        return;
      }
      if (attempt.studio) window.location.replace("/");
      else setLogout({ ...attempt, phase: "confirmed" });
    } catch {
      setLogout({ ...attempt, phase: "failed" });
    } finally {
      signingOut.current = false;
    }
  }, [identity, logout]);
  const [verification, setVerification] = useState<"loading" | typeof data>(null);
  // 別タブから同期された新しいセッションに、前回の失敗を持ち越さない。
  if (verification && verification !== "loading" && verification !== data) setVerification(null);
  useEffect(() => {
    if (!data || logout) return;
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
  }, [data, sessionStatus, update, logout]);
  const status: AuthStatus = logout ? (logout.phase === "confirmed" ? "unauthenticated" : "loading")
    : sessionStatus === "authenticated" && (!valid || !data?.user?.id || verification === data)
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
      signOut,
      signIn: nextAuthSignIn,
    }),
    // update は useSession が返す安定した関数なので依存に含める
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, status, signOut]
  );

  const notice = logout && logout.phase !== "confirmed" && (
    <div lang={language} className="rounded-2xl border border-app-line-soft bg-app-surface p-4 text-app-ink-strong shadow-lg">
      {switched || logout.phase === "changed" ? (
        <>
          <p role="alert" className="mb-3">{messages.accountChanged}</p>
          <Button variant="outline" onClick={() => window.location.replace("/")}>{messages.home}</Button>
        </>
      ) : logout.phase === "pending" ? <p role="status">{messages.signingOut}</p> : (
        <>
          <p role="alert" className="mb-3">{logout.deleted && messages.dataDeleted}{messages.logoutFailed}</p>
          <Button variant="outline" onClick={() => void signOut(logout.deleted ? "after-deletion" : undefined)}>
            {messages.retryLogout}
          </Button>
        </>
      )}
    </div>
  );
  // Studio のサーバー描画と削除済みのフォームを再表示しない。撮影・編集中の画面は保持する。
  if (notice && (logout.studio || logout.deleted)) return <main className="mx-auto max-w-md p-6 pt-[calc(1.5rem+env(safe-area-inset-top,0px))]">{notice}</main>;
  return (
    <AuthContext.Provider value={value}>
      {children}
      {notice && <div className="fixed inset-x-4 top-[calc(1rem+env(safe-area-inset-top,0px))] z-[1500] mx-auto max-w-md">{notice}</div>}
    </AuthContext.Provider>
  );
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
