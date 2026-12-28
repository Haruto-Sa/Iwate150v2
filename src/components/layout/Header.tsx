"use client";

import { OnboardingOverlay } from "@/components/onboarding/OnboardingOverlay";
import { useMenuLanguage } from "@/lib/menuLanguage";

import Link from "next/link";
import { usePublicPathname } from "@/hooks/usePublicPathname";
import { Compass } from "lucide-react";
import {
  APP_TITLE,
  PUBLIC_NAV_ITEMS,
  SECRET_WORKSPACE_PATH,
} from "@/lib/config";
import { MoreMenu } from "@/components/layout/MoreMenu";
import { Button } from "@/components/ui/Button";
import { useAuthSession } from "@/components/auth/SessionProvider";

/**
 * Secret workspace 配下かを返す。
 *
 * @param pathname - 現在パス
 * @returns secret route の場合 true
 * @example
 * isSecretWorkspaceRoute("/studio");
 */
function isSecretWorkspaceRoute(pathname: string): boolean {
  return pathname === SECRET_WORKSPACE_PATH || pathname.startsWith(`${SECRET_WORKSPACE_PATH}/`);
}

/**
 * タイトルと主要導線、右上のその他メニューを表示する。
 * @returns 公開またはStudio用ヘッダー
 * @example <Header />
 */
export function Header() {
  const { language, messages } = useMenuLanguage();
  const pathname = usePublicPathname();
  const { signOut } = useAuthSession();
  const secretWorkspaceRoute = isSecretWorkspaceRoute(pathname);

  if (secretWorkspaceRoute) {
    return (
      <header className="sticky top-0 z-[1200] border-b border-app-line-soft bg-app-surface/90 shadow-sm backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href={SECRET_WORKSPACE_PATH} className="text-sm font-semibold tracking-wide text-app-ink-strong">
            Studio Workspace
          </Link>
          <div className="flex items-center gap-2 text-sm">
            <Link href="/" className="rounded-md border border-app-line-soft px-3 py-1.5 text-app-ink-muted">
              Public Site
            </Link>
            <Button variant="outline" size="sm" onClick={() => signOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header lang={language} className="@container glass-nav sticky top-0 z-[1200] border-b">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-[calc(1rem+env(safe-area-inset-top,0px))] focus:z-[1300] focus:rounded-lg focus:bg-app-surface focus:p-3">{messages.skipContent}</a>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 @max-[22rem]:gap-2 @max-[22rem]:px-2">
        <Link href="/" className="group flex min-w-0 items-center gap-3 text-app-ink-strong">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-800 text-white">
            <Compass className="h-5 w-5 text-white" strokeWidth={1.8} />
          </span>
          <div className="min-w-0 leading-tight @max-[19rem]:sr-only">
            <p className="truncate font-display text-xl tracking-wide sm:text-2xl @max-[22rem]:text-lg">{APP_TITLE}</p>
          </div>
        </Link>

        <div className="flex shrink-0 items-center gap-2">
          <nav aria-label={messages.mainPages} className="hidden items-center gap-2 text-sm font-medium text-app-ink-strong md:flex">
            {PUBLIC_NAV_ITEMS.map((item) => {
              const active = pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`));
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`tap-feedback inline-flex min-h-11 items-center rounded-full px-3 py-2 transition duration-200 ${
                    active
                      ? "bg-app-surface-tint text-app-ink-strong"
                      : "text-app-ink-muted hover:bg-app-surface-soft"
                  }`}
                >
                  {messages[item.messageKey]}
                </Link>
              );
            })}
          </nav>

          <OnboardingOverlay />
          <MoreMenu />
        </div>
      </div>
    </header>
  );
}
