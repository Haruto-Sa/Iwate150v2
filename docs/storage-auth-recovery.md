# 画像配信と認証APIの防御

- `public/images`に実在する画像はローカル配信を優先する。公開済みの同じ画像だけを対応付け、別ホスト・別バケット・未同梱の画像を置換しない。
- 画像追加後は`node scripts/generate-bundled-images.mjs`を実行する。一覧と実ファイルの一致は単体テストで検証する。
- JWTの非利用期限を14日に明示。GoogleはPKCE/state/nonce、GitHubはPKCE/stateを要求する。Auth.jsのCSRF検証を維持する。
- Productionの正規URLはAUTH_URL/NEXTAUTH_URL、またはVercelの配信環境変数から決める。任意のHost/forwardedヘッダーを正規URLに採用しない。独自ドメインではAUTH_URLを明示する。不正/不足設定は503で拒否する。
- HTTPSを必要とし、明示したローカルloopbackだけHTTPを許可する。認証POSTはOrigin・形式・16KiB・5秒を検証する。OAuth GET callbackを維持し、応答はno-store。
- ログイン後とログイン画面のnextリンクをサイト内に制限する。

スキーマ・RLS・秘密値をこの修正で変更しない。実OAuth、外部サービスのWAF/分散レート制限はコードの検証と区別する。既存のセッションCookieはサーバー側失効リストを持たず、14日は絶対期限ではない。
