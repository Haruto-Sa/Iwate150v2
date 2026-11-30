# 市町村スタンプ

全33市町村の行政区域に対して、取得操作時だけ測位する。本人APIで所有者をセッションから決め、精度100m以内・測位から60秒以内・精度円と20mの余裕が境界内に収まることを検証する。端末の座標を完全な不正防止とは扱わない。

本人専用の`municipal_stamps`に市町村と取得日を記録する。地点保存は初期無効。明示同意があるときだけ緯度経度を小数3桁（岩手県付近で約100m）へ丸め、地図には「取得地点付近」と表示する。正確な座標・測位時刻・精度は保存しない。地図を開くと付近のタイルを外部地図サービスへ要求する。

同一本人・市町村の一意制約で重複を防ぎ、再送で地点を上書きしない。個別削除とusers削除のcascadeで消去できる。本人以外を照会・変更できず、取得失敗を空の成功一覧にしない。Service Workerの既存`/api/me/*`非キャッシュ境界を使う。

## ファイルと適用

- `src/lib/municipalStampApi.ts` / `municipalStampPolicy.ts`
- `src/components/stamps/` / `src/lib/privateUserClient.ts`
- `data/municipalities/`（元データ・出典・ライセンスはmanifest）
- 非公開の`supabase/schema.sql`と`supabase/migrations/20261130_municipal_stamps.sql`

追加SQLはGit管理しない。DB担当者は非公開ファイルとバックアップ、既存users型、権限を確認して適用する。新表のRLSを有効にしanon/authenticatedの直接アクセスを拒否、service_role経由の本人APIだけが操作する。本番DBへ適用するまでは本人一覧が503になる。既存スポット記録の移行や位置補完は行わない。

## 検証境界

ローカルPostgreSQLに実際の追加SQLを適用し、RLS有効化、匿名読取拒否、直接書込拒否、一意制約、座標丸め、市町村制約、他人を残すcascadeを検証した。APIテストは所有者条件を評価するDBモデル、画面E2Eは本人APIを差し替える。実SupabaseのRLS・実OAuth・実測GPSは別途確認が必要。
