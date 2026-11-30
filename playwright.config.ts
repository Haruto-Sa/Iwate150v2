import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

// CIはオンデマンドコンパイル・HMRの影響を受けない本番サーバーで検証する。
const production = process.env.CI === "true" || process.env.E2E_SERVER_MODE === "production";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  globalTimeout: 10 * 60_000,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: production ? "bun run build && bun run start" : "bun run dev",
    url: "http://127.0.0.1:3000",
    reuseExistingServer: false,
    timeout: 180_000,
    // テストサーバーだけに渡す毎回異なる鍵。本番設定への既定値は追加しない。
    env: {
      AUTH_URL: "http://127.0.0.1:3000",
      AUTH_SECRET: randomBytes(32).toString("hex"),
      // E2Eは公開モックデータ専用。ローカル.envから実DBやOAuthを引き継がない。
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      AUTH_GOOGLE_ID: "",
      AUTH_GOOGLE_SECRET: "",
      AUTH_GITHUB_ID: "",
      AUTH_GITHUB_SECRET: "",
      AUTH_EMAIL_SERVER_HOST: "",
    },
  },
  projects: [
    {
      name: "iphone",
      testMatch: ["**/integration-appearance.spec.ts", "**/color-theme.spec.ts", "**/page-guides.spec.ts", "**/menu-language.spec.ts", "**/spot-detail.spec.ts", "**/favorites.spec.ts", "**/stamps.spec.ts", "**/public-routes.spec.ts", "**/dialogs.spec.ts", "**/character-assets.spec.ts", "**/camera-capture.spec.ts", "**/photo-sharing.spec.ts", "**/official-spots.spec.ts", "**/spot-statistics.spec.ts", "**/delete-own-data.spec.ts", "**/private-api.spec.ts", "**/app-icons.spec.ts", "**/storage-auth-recovery.spec.ts", "**/municipal-stamps.spec.ts"],
      use: { ...devices["iPhone 13"] },
    },
    {
      name: "android",
      testMatch: ["**/integration-appearance.spec.ts", "**/color-theme.spec.ts", "**/page-guides.spec.ts", "**/menu-language.spec.ts", "**/spot-detail.spec.ts", "**/favorites.spec.ts", "**/stamps.spec.ts", "**/public-routes.spec.ts", "**/dialogs.spec.ts", "**/character-assets.spec.ts", "**/camera-capture.spec.ts", "**/photo-sharing.spec.ts", "**/official-spots.spec.ts", "**/spot-statistics.spec.ts", "**/delete-own-data.spec.ts", "**/private-api.spec.ts", "**/app-icons.spec.ts", "**/storage-auth-recovery.spec.ts", "**/municipal-stamps.spec.ts"],
      use: { ...devices["Pixel 5"] },
    },
    {
      name: "chromium",
      testIgnore: "**/screenshots.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "screenshots",
      testMatch: "**/screenshots.spec.ts",
      use: { ...devices["Desktop Chrome"], viewport: { width: 414, height: 896 } },
    },
    {
      name: "webkit-ui",
      testMatch: ["**/public-accessibility.spec.ts", "**/public-focus.spec.ts", "**/integration-appearance.spec.ts", "**/color-theme.spec.ts", "**/page-guides.spec.ts", "**/menu-language.spec.ts", "**/screenshots.spec.ts", "**/dialogs.spec.ts", "**/favorites.spec.ts", "**/stamps.spec.ts", "**/spot-detail.spec.ts", "**/character-assets.spec.ts", "**/camera-capture.spec.ts", "**/photo-sharing.spec.ts", "**/official-spots.spec.ts", "**/spot-statistics.spec.ts", "**/delete-own-data.spec.ts", "**/private-api.spec.ts", "**/app-icons.spec.ts", "**/storage-auth-recovery.spec.ts", "**/municipal-stamps.spec.ts"],
      use: { ...devices["Desktop Safari"] },
    },
  ],
});
