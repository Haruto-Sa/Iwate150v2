"use client";

import { useMenuLanguage } from "@/lib/menuLanguage";

import { ColorThemeSelect } from "@/components/preferences/ColorThemeSelect";
import { MenuLanguageSelect } from "@/components/preferences/MenuLanguageSelect";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, X } from "lucide-react";
import { FAVORITES_PATH, MORE_MENU_ITEMS, PUBLIC_LOGIN_PATH } from "@/lib/config";
import { navIcons } from "@/lib/icons";
import { useAuthSession } from "@/components/auth/SessionProvider";
import { Button } from "@/components/ui/Button";
import { useBodyScrollLock } from "@/hooks/useBodyScrollLock";

/**
 * ヘッダー右端から補助ページとアカウント操作を開く。
 * @returns その他ボタンとモーダルメニュー
 * @example <MoreMenu />
 */
export function MoreMenu() {
  const { language, messages } = useMenuLanguage();
  const pathname = usePathname();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [previousPath, setPreviousPath] = useState(pathname);
  // 戻る操作でも以前開いたメニューが再表示されないよう、ページ変更で状態を破棄する。
  if (previousPath !== pathname) {
    setPreviousPath(pathname);
    setOpenPath(null);
  }
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogId = useId();
  const open = openPath === pathname;
  const active = [...MORE_MENU_ITEMS.map((item) => item.href), PUBLIC_LOGIN_PATH].some(
    (href) => pathname === href || pathname.startsWith(`${href}/`)
  );

  return (
    <>
      <button
        lang={language}
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        onClick={() => setOpenPath(pathname)}
        className={`tap-feedback flex min-h-11 shrink-0 @max-[22rem]:w-11 @max-[22rem]:justify-center @max-[22rem]:px-0 items-center gap-1 rounded-full px-3 text-xs font-medium text-app-ink-strong ring-1 ring-app-line/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${active ? "bg-app-surface-tint" : "bg-app-surface/70"}`}
      >
        <MoreHorizontal aria-hidden="true" className="h-5 w-5" /><span className="@max-[22rem]:sr-only">{messages.more}</span>
      </button>
      {open && (
        <MoreMenuDialog id={dialogId} onClose={() => setOpenPath(null)} restoreFocus={() => triggerRef.current?.focus()} />
      )}
    </>
  );
}

/**
 * PCとモバイルで利用可能な補助ナビゲーション。
 * @param props - ダイアログID、終了処理、起動ボタンへのフォーカス復帰処理
 * @returns top layerに表示するメニュー
 * @example <MoreMenuDialog id="more" onClose={close} restoreFocus={restore} />
 */
function MoreMenuDialog({ id, onClose, restoreFocus }: {
  id: string; onClose: () => void; restoreFocus: () => void;
}) {
  const { language, messages } = useMenuLanguage();
  const { user, signOut } = useAuthSession();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const restoreFocusRef = useRef(restoreFocus);
  const titleId = useId();
  useBodyScrollLock(true);

  useEffect(() => {
    const dialog = dialogRef.current;
    const restore = restoreFocusRef.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      restore();
    };
  }, []);

  return createPortal(
    <dialog
      lang={language}
      id={id}
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={onClose}
      className="m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-[2rem] border border-app-line-soft bg-app-surface/95 p-5 text-app-ink-strong shadow-2xl backdrop:bg-emerald-950/40 backdrop:backdrop-blur-sm"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id={titleId} className="font-display text-2xl">{messages.more}</h2>
        <Button autoFocus iconOnly aria-label={messages.closeMore} variant="ghost" size="sm" onClick={onClose}>
          <X aria-hidden="true" className="h-5 w-5" />
        </Button>
      </div>
      <nav aria-label={messages.morePages} className="space-y-3">
        {MORE_MENU_ITEMS.map((item) => {
          const Icon = navIcons[item.icon];
          return (
            <Link key={item.href} href={item.href} onClick={onClose} className="flex items-center gap-4 rounded-2xl border border-app-line/10 bg-app-surface-soft/70 px-4 py-4">
              <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-app-accent-ink" />
              <span>
                <span className="block font-medium">{messages[item.messageKey]}</span>
              </span>
            </Link>
          );
        })}
        <Link href={user ? FAVORITES_PATH : PUBLIC_LOGIN_PATH} onClick={onClose} className="block rounded-2xl border border-app-line/10 px-4 py-4 text-sm text-app-ink">
          {user ? messages.account : messages.login}
        </Link>
        {user && <Button variant="outline" className="w-full" onClick={() => { void signOut(); onClose(); }}>{messages.logout}</Button>}
      </nav>
      <div className="mt-5 space-y-4 border-t border-app-line/10 pt-4"><ColorThemeSelect /><MenuLanguageSelect /></div>
    </dialog>, document.body
  );
}
