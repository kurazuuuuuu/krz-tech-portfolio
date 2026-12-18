# Proposal

## Why

`artifacts.krz-tech.net` の記事はファイルベースで、書く・直す・公開するたびに git とビルドが必要になっている。また、どの記事やセクションがどれだけ見られているかを知る手段がない。記事を D1/R2 正本の CMS で管理し、`dashboard.krz-tech.net` で編集・公開と閲覧ヒートマップを扱えるようにする。あわせて AI エージェントから API / MCP で記事を書けるようにし、エラー応答とログは最初から規格に沿った形にしておく。

## What Changes

- `dashboard.krz-tech.net` に WordPress 風の CMS（記事作成・編集・自動保存・下書き・プレビュー・画像アップロード・Publish・ロールバック・削除/非公開）を追加する
- 記事の正本を GitHub から **D1（本文・リビジョン・公開状態）＋ R2（メディア）** へ移す。既存 5 エントリ（Markdown 4 本＋ HTML `gear-list` 1 本）を移行する
- 下書きと公開スナップショットを分離する（`posts` / `revisions` / `published` / `publish_events`）。slug もリビジョンに属し、Publish 時だけ公開 slug が切り替わる
- Publish を GitHub Actions のデプロイへつなぐ：Worker が `deploy.yml` を起動 → Actions がビルド用 API から公開スナップショットと参照メディアを取得 → `vp build` → GHCR push → ArgoCD Image Updater が digest を書き戻す → ArgoCD が nginx を更新。Actions はビルド状態をコールバック API へ報告する
- slug 変更時はビルドがリダイレクト定義を出力し、nginx が旧 URL を 301 で新 URL へ転送する
- `api.krz-tech.net` に Bearer API トークン認証の REST API と MCP（Streamable HTTP）を追加し、AI エージェントが下書き作成・編集・削除・Publish できるようにする
- `dashboard.krz-tech.net` を Cloudflare Access JWT 検証＋ Worker 側 WebAuthn パスキーセッションの二層で保護する
- `artifacts.krz-tech.net` と `krz-tech.net` にブロック／セクション単位のカジュアルな閲覧計測を追加し、`ingest.krz-tech.net` で受けて D1 に保存、dashboard のヒートマップで可視化する
- API エラーを RFC 9457 Problem Details、ログを構造化 JSON（4xx は warn、5xx のみ error、秘匿情報を出さない）に統一する。ingest も同じ規格に揃える
- CI/CD を見直す：ローカル git hook で前倒し、main push と PR は同じ ref 単位のグループで最新だけ実行（古い実行をキャンセル）、デプロイは release と CMS Publish から起動し最新だけ反映する
- ArgoCD 周りを整理する：`infra/k8s-manifests/prod/` へ移動し、`:main` の digest 追従（`latest` をやめる）
- **BREAKING**: 記事の正本が git でなくなる。`content/artifacts` への直接ファイル追加・PR 運用と `post-artifact` スキルの従来手順を置き換える。単体ビューア（画像・PDF・動画・音声・コード・フォルダの単体エントリ）は今回の CMS 対象外とし、移行しない

## Capabilities

### New Capabilities

- `content-cms`: CMS の記事ライフサイクル。投稿・下書き・不変リビジョン・公開/ロールバック・削除/非公開・slug のライフサイクルとリダイレクト・日付規則・メディア管理（非公開 R2）・HTML 作品の扱い・管理画面の編集体験
- `dashboard-access`: 管理画面と管理 API の認証。Cloudflare Access JWT 検証、二層認証（Access + パスキーセッション）、初回セットアップ、WebAuthn パスキー登録/ログイン、セッション Cookie 属性、Origin/CSP 等の保護
- `agent-api`: AI エージェント向けの入口。API トークンの発行・失効・スコープ、REST エンドポイントと楽観ロック契約、MCP のツール、型共有の OpenAPI
- `content-delivery`: 公開内容の配信パイプライン。ビルド用スナップショット API（seq 再現性・参照メディア受け渡し）、`deploy.yml`、ビルド状態報告、GHCR イメージ、ArgoCD ImageUpdater の digest 書き戻し、CI の concurrency とキャッシュ
- `readership-tracking`: `artifacts.krz-tech.net` の記事ブロックと `krz-tech.net` のセクションの閲覧計測、ingest Worker（CORS・レート制限）、集計とヒートマップ表示
- `api-observability`: API のエラー応答（Problem Details）と構造化ログの規格

### Modified Capabilities

（なし。既存の spec はまだない）

## Impact

- **新規パッケージ**：`dashboard/worker`（Hono + OpenAPIHono、D1/R2 バインディング）、`dashboard/web`（Vue 3 SPA）、`packages/api`（OpenAPI 生成と型付きクライアント）、`packages/renderer`（ビルドとプレビューで共有する Markdown/HTML レンダラー）、`packages/observability`（Problem Details と構造化ログの共通実装）、`ingest/worker`、pnpm workspace 設定
- **既存の静的サイト**：`artifacts/markdown.js`（ブロック属性付与）、`artifacts/site.js`・`artifacts/templates.js`（計測スクリプト出力）、`artifacts/client/`、`src/components/sections/` と `src/main.js`（krz-tech.net のセクション計測）。既存の外観・配信挙動（nginx、Markdown ネゴシエーション）は維持する。リダイレクト用の生成 map を読み込む小さな nginx 設定追加のみ行う
- **ビルド**：`vp build` は CMS から公開スナップショットを取得して記事を生成する形へ。`scripts/preview-artifact.mjs` と `.claude/skills/post-artifact/SKILL.md` を CMS 前提へ変更
- **CI/CD・インフラ**：`.github/workflows/actions.yml` を `ci.yml` / `deploy.yml` に置き換え、`Dockerfile`・`nginx.conf` を更新（リダイレクト map の include）。`k8s-manifests/` を `infra/k8s-manifests/prod/` へ移動し `image-updater.yaml` を `:main` digest 追従へ変更
- **Cloudflare / GitHub の手動設定**：D1、R2、Access アプリ、API トークン、Worker secrets（`DASH_SETUP_TOKEN`、`BUILD_TOKEN`、`BUILD_CALLBACK_TOKEN`、デプロイ起動用トークン）、Workers Rate Limiting バインディング、`production` environment、ImageUpdater の write-back 認証
- **既存コンテンツ**：`content/artifacts` の Markdown 4 本と HTML 1 本、および参照画像を D1/R2 へ移行。単体ビューア種別（画像・PDF・動画・音声・コード・フォルダ）は移行対象外
