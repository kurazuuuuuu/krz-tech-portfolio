# [ポートフォリオサイト](https://krz-tech.net)

## 使用している技術

- **Framework**: Vue.js 3 / Vite
- **3D / Graphics**:
  - Three.js
    - SPARK (3DGSレンダー)
    <!-- - tsParticles -->
- **Animation**:
  - CSS Animations / Scroll-driven Animations (ライブラリ不使用)
- **Icons**:
  - [tabler ICONS](https://tabler.io/icons) (SVG)

## 構成

- `src/`, `artifacts/`, `content/artifacts/`: 静的サイト（`krz-tech.net` / `artifacts.krz-tech.net`）。配信は nginx（Docker → GHCR → ArgoCD）。記事の正本は CMS に移行し、`content/artifacts` はレンダラーのフィクスチャとして残している
- `dashboard/worker`: Cloudflare Worker（Hono + OpenAPIHono、D1/R2、Access + パスキーセッション、API トークン、MCP、ビルド用 API）
- `dashboard/web`: CMS の Vue 3 SPA
- `ingest/worker`: 閲覧計測の受信用 Worker（`ingest.krz-tech.net`）
- `packages/api`: OpenAPI 生成物と型付きクライアント、`packages/observability`: Problem Details と構造化ログ、`packages/renderer`: 共有 Markdown レンダラー
- `infra/k8s-manifests/prod`: ArgoCD / ImageUpdater のマニフェスト
- 手動セットアップ手順は `docs/setup.md`、仕様は `openspec/` を参照

## コマンド

```sh
vp check                     # 整形・lint・型チェック
vp test                      # 静的サイトのテスト
pnpm test:workers            # dashboard / ingest Worker のテスト
pnpm openapi                 # OpenAPI 定義と型付きスキーマを更新
vp build                     # 静的サイトのビルド（BUILD_TOKEN があれば CMS の公開スナップショットを使用）
pnpm --filter @krz/dashboard-web build
```
