import type { NextConfig } from "next";
import { buildObservedHeaderPolicy } from "./src/lib/headerPolicy";
import withSerwistInit from "@serwist/next";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const remotePatterns: Exclude<NonNullable<NextConfig["images"]>["remotePatterns"], undefined> = [];
const remotePatternKeys = new Set<string>();

/**
 * `next/image` の remote pattern を重複なく追加する。
 *
 * @param pattern - 追加対象パターン
 * @returns なし
 * @example
 * pushRemotePattern({
 *   protocol: "https",
 *   hostname: "**.supabase.co",
 *   pathname: "/storage/v1/object/**",
 * });
 */
function pushRemotePattern(
  pattern: Exclude<NonNullable<NextConfig["images"]>["remotePatterns"], undefined>[number]
): void {
  const key = `${pattern.protocol}://${pattern.hostname}${pattern.pathname}`;
  if (remotePatternKeys.has(key)) return;
  remotePatternKeys.add(key);
  remotePatterns.push(pattern);
}

// Supabase Storage の signed/public URL（/sign, /public 含む）を許可
pushRemotePattern({
  protocol: "https",
  hostname: "**.supabase.co",
  pathname: "/storage/v1/object/**",
});

if (supabaseUrl) {
  try {
    const url = new URL(supabaseUrl);
    pushRemotePattern({
      protocol: url.protocol.replace(":", "") as "http" | "https",
      hostname: url.hostname,
      pathname: "/storage/v1/object/**",
    });
  } catch {
    // 環境変数が不正なURL形式でもビルドを継続する
  }
}

const nextConfig: NextConfig = {
  reactCompiler: true,
  outputFileTracingIncludes: {
    "/api/me/municipal-stamps": ["./data/municipalities/iwate-2026.json.gz"],
  },
  turbopack: {},
  images: {
    remotePatterns,
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "X-Frame-Options",
            value: "SAMEORIGIN",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(self), geolocation=(self), microphone=()",
          },
          ...(process.env.NODE_ENV === "production" ? [{
            key: "Content-Security-Policy-Report-Only",
            value: buildObservedHeaderPolicy({
              supabaseUrl,
              faceMeshAssetBase: process.env.NEXT_PUBLIC_MEDIAPIPE_FACE_MESH_ASSET_BASE,
            }),
          }] : []),
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self' https: data:",
              "connect-src 'self' https: wss:",
              "media-src 'self' blob: data:",
              "frame-ancestors 'self'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default process.env.NODE_ENV === "production"
  ? withSerwistInit({
      swSrc: "src/app/sw.ts",
      swDest: "public/sw.js",
      // 補助Workerによる直接保存は、管理画面のNetworkOnly規則を迂回するため無効にする。
      cacheOnNavigation: false,
      additionalPrecacheEntries: [
        {
          url: "/offline",
          revision: process.env.VERCEL_GIT_COMMIT_SHA ?? "offline-v1",
        },
      ],
    })(nextConfig)
  : nextConfig;
