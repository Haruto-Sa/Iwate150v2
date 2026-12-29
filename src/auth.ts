import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";
import type { Provider } from "next-auth/providers";
import { authRedirect } from "@/lib/authOrigin";
import { browserSessionId } from "@/lib/browserSessionId";
import { oauthIdentity } from "@/lib/oauthIdentity";
import { syncAppUserFromIdentity } from "@/lib/authServer";

/**
 * 利用可能な認証プロバイダを構築する。
 *
 * @returns NextAuth providers
 * @example
 * const providers = buildProviders();
 */
function buildProviders(): Provider[] {
  const providers: Provider[] = [];

  if (process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET) {
    providers.push(
      Google({
        checks: ["pkce", "state", "nonce"],
        allowDangerousEmailAccountLinking: false,
      })
    );
  }

  if (process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET) {
    providers.push(
      GitHub({
        checks: ["pkce", "state"],
        allowDangerousEmailAccountLinking: false,
      })
    );
  }

  return providers;
}

const providers = buildProviders();

// Auth.js は HTTP ハンドラーには Request を、サーバーの auth() には undefined を渡す。
export const { handlers, auth, signIn, signOut } = NextAuth((request) => ({
  // NextAuthの旧URL設定も信頼済み設定として扱う。API入口で形式・originを検証する。
  trustHost: process.env.NEXTAUTH_URL ? true : undefined,
  session: {
    strategy: "jwt",
    maxAge: 14 * 24 * 60 * 60,
  },
  pages: {
    signIn: "/login",
    verifyRequest: "/login?sent=1",
  },
  providers,
  callbacks: {
    /**
     * ログイン後の遷移先を同一サイトに限定する。
     * @param params - 遷移先と正規URL
     * @returns 検証済み遷移先
     * @example await callbacks.redirect({ url: "/favorites", baseUrl: "https://app.example" });
     */
    async redirect({ url, baseUrl }) { return authRedirect(url, baseUrl); },
    /**
     * 認証トークンからプロフィールを除き、サインイン時だけ本人識別子とロールを同期する。
     *
     * @param params - NextAuth callback params
     * @returns 更新後 token
     * @example
     * await callbacks.jwt(params);
     */
    async jwt({ token, account }) {
      // 既存Cookieも更新時にプロフィールを取り除く。
      delete token.email;
      delete token.name;
      delete token.picture;
      delete token.displayName;
      // 検証済みOAuth callbackでのみIDを確定。クライアントのsession updateは信用しない。
      if (account && (account.provider === "google" || account.provider === "github")) {
        token.sub = oauthIdentity(account.provider, account.providerAccountId);
        const appUser = await syncAppUserFromIdentity({ identityId: token.sub });
        token.role = appUser?.role ?? "user";
      }
      // Auth.js は確認ごとに exp を再発行する。初回の署名済み期限を保持し、
      // 旧Cookieも導入時点で残っていた有効期間を超えて延長しない。
      if (token.exp !== undefined) {
        const deadline = Math.min(token.sessionDeadline ?? token.exp, token.exp);
        if (!Number.isSafeInteger(deadline) || deadline <= Math.floor(Date.now() / 1000)) return null;
        token.sessionDeadline = deadline;
      }
      return token;
    },
    /**
     * DB照合用IDはサーバーの auth() にだけ返す。
     *
     * @param params - NextAuth callback params
     * @returns session
     * @example
     * await callbacks.session(params);
     */
    async session({ session, token }) {
      const expires = token.sessionDeadline === undefined
        ? session.expires
        : new Date(token.sessionDeadline * 1000).toISOString();
      const identity = typeof token.sub === "string" ? token.sub : "";
      return {
        expires,
        user: {
          id: request && identity ? browserSessionId(identity, expires) : identity,
          role: token.role === "admin" || token.role === "super_admin" ? token.role : "user",
        },
      };
    },
  },
}));
