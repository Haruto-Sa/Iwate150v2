import { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: DefaultSession["user"] & {
      id: string;
      /** サーバーの auth() だけが参照する、ログイン時の利用者行。 */
      appUserId?: number;
      role: "user" | "admin" | "super_admin";
    };
  }

  interface User {
    role?: "user" | "admin" | "super_admin";
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    appUserId?: number;
    role?: "user" | "admin" | "super_admin";
    displayName?: string;
    sessionDeadline?: number;
  }
}
