# Dashboard / CMS / 閲覧計測 手動セットアップ手順

このリポジトリは以下の 3 つの Worker と 2 つの静的サイトを運用する。

- `dashboard/worker`: `dashboard.krz-tech.net`（Access + パスキーセッション、管理 API、Vue SPA 配信）と `api.krz-tech.net`（Bearer API トークン、REST / MCP、ビルド用 API）
- `ingest/worker`: `ingest.krz-tech.net`（`POST /api/read` のみ、Access なし、Origin 完全一致）
- `dashboard/web`: CMS SPA（dashboard Worker の Static Assets）
- `krz-tech.net` / `artifacts.krz-tech.net`: 引き続き nginx（Docker → GHCR → ArgoCD）

## 1. Cloudflare

### D1 / R2

共通 D1 データベース `krz-cms` を 1 つ作り、dashboard と ingest の両 Worker から同じバインディング名 `DB` で参照する。マイグレーションは `dashboard/worker/migrations/` にある。

```sh
pnpm --filter @krz/dashboard-worker db:migrate
```

R2 バケット `krz-cms-media` を作成する（公開アクセスなし、Worker バインディング `MEDIA` のみ）。メディアは Worker 経由で magic bytes・寸法・サイズを検証してから保存し、ビルド用 API または認証済み API 経由でのみ取得する。

### Access

Cloudflare Access のアプリケーションを `dashboard.krz-tech.net` にだけ作成する（`api.krz-tech.net` には付けない。Bearer トークンで認証する）。チームドメイン（例: `https://<team>.cloudflareaccess.com`）とアプリケーションの AUD タグを控え、`dashboard/worker/cloudflare.config.ts` の `ACCESS_TEAM_DOMAIN` と secret `ACCESS_AUD` に設定する。

### Worker secrets と vars

`dashboard/worker` に以下を設定する。

| 名前                    | 内容                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `DASH_SETUP_TOKEN`      | 最初のパスキー登録用の合言葉                                                        |
| `BUILD_TOKEN`           | ビルド用 API（`/api/build/bundle`, `/api/build/media/*`）専用                       |
| `BUILD_CALLBACK_TOKEN`  | ビルド状態報告（`/api/build/events/:seq/status`）専用                               |
| `DEPLOY_WORKFLOW_TOKEN` | GitHub Actions `deploy.yml` の `workflow_dispatch` 用（repo の Actions write 権限） |
| `ACCESS_AUD`            | Access アプリの AUD                                                                 |

`ingest/worker` は `DB` と任意の Rate Limiting バインディング。レート制限の上限と窓長は `INGEST_RATE_LIMIT`（既定 60）と `INGEST_RATE_WINDOW`（既定 60 秒）で調整する。dashboard の認証試行は `AUTH_RATE_LIMIT` / `AUTH_RATE_WINDOW`（既定 30 / 60 秒）。本番で Cloudflare の Rate Limiting バインディングを使う場合は `RATE_LIMITER` バインディングを設定する（ローカルとテストでは D1/インメモリの固定窓フォールバックが動く）。

Observability は `cloudflare.config.ts` の `observability` で Workers Logs・traces・`redactQueryString`・Issues を有効にしている。`cf` CLI のスキーマは `pnpm --filter @krz/dashboard-worker typecheck` 実行時に生成される Workers 型で確認する。

### デプロイ

```sh
pnpm --filter @krz/dashboard-worker typecheck
pnpm --filter @krz/dashboard-worker deploy
pnpm --filter @krz/ingest-worker typecheck
pnpm --filter @krz/ingest-worker deploy
```

カスタムドメインは `dashboard.krz-tech.net`・`api.krz-tech.net`・`ingest.krz-tech.net`。workers.dev と Preview URL は無効とする（dashboard Worker は `domains` のみ設定し `workersDev` を有効にしない）。

## 2. GitHub

- `production` environment を作成し、secret `BUILD_TOKEN`（Worker の同名 secret と同じ値）と `BUILD_CALLBACK_TOKEN`（同じ値）を置く。PR のチェックには渡さない。
- `ci.yml` は main push・PR・dispatch で常に起動する。`infra/k8s-manifests/**`・`openspec/**`・`.claude/**`・`*.md` のみの変更では変更判定ジョブが重いジョブをスキップする（`paths-ignore` は必須チェックが Pending になるため使わない）。
- `deploy.yml` は `release: published` と `workflow_dispatch`（`seq` 省略可）で起動し、`concurrency: deploy-production` で古い実行をキャンセルする。push 直前に `seq` が最新であることをビルド用 API で確認し、古ければ push せず終了する。`:sha`（release 時は `:v...` も）を先、`:main` を最後に push する。
- 初回だけで良い手動確認: Actions から `api.krz-tech.net` への到達性（`BUILD_TOKEN` で `/api/build/bundle` を取得できること）と、`vp build` が Node / pnpm で成功すること。

## 3. ArgoCD / ImageUpdater

- マニフェストは `infra/k8s-manifests/prod/` に移動した。ArgoCD Application `krz-tech-portfolio` の `spec.source.path` を手動で `infra/k8s-manifests/prod` に更新する。
- `image-updater.yaml` と `application.yaml` は portfolio の `kustomization.yaml` の `resources` に含めず、`argocd` namespace へ別途適用する（portfolio の kustomization は `namespace: argocd-prod` を持つため、含めると namespace が変換され ImageUpdater コントローラの監視外になる）。
- ImageUpdater コントローラを導入し、write-back 用の Git 認証 Secret を用意する。`main` に branch protection を設定している場合は、write-back 用 GitHub App / PAT に bypass を付与するか、write-back を PR 方式にする。
- `image-updater.yaml` は `ghcr.io/kurazuuuuuu/krz-tech-portfolio:main` を `updateStrategy: digest`・`ignoreTags: [latest]`・`forceUpdate: true` で追従し、`kustomization.yaml` に digest を書き戻す。`kustomization.yaml` は `newTag: latest` を持たない。初回は digest を手動で確認する。
- `kustomization.yaml` の digest を以前の値に戻すと ArgoCD が旧イメージへ同期する（ロールバック）。記事内容のロールバックは dashboard の公開履歴から行う。

## 4. 初回投稿とスモークテスト

1. dashboard Worker と ingest Worker をデプロイする。
2. `https://dashboard.krz-tech.net` を開き、`DASH_SETUP_TOKEN` を使ってパスキーを登録する。
3. Settings で write スコープの API トークンを発行し、`KRZ_API_TOKEN` として控える（平文は一度だけ表示される）。
4. 既存 5 エントリを移行する: `KRZ_API_TOKEN=... node scripts/migrate-artifacts.mjs`（先に `--dry-run` で確認する）。
5. 記事を Publish し、Builds で `pending → running → success` が進むこと、ArgoCD と ImageUpdater が新しい digest を反映すること、nginx の記事 URL・`Accept: text/markdown`・slug 変更時の 301 リダイレクトを確認する。
6. dashboard の Heatmap と ingest の受け取り（`Origin` 検証、429）をスモークテストする。
