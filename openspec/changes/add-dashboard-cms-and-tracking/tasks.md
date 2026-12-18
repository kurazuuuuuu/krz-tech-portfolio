# Tasks

## 1. ワークスペースと基盤

- [x] 1.1 `pnpm-workspace.yaml` に `dashboard/*`・`packages/*`・`ingest/*` を追加し、`dashboard/worker`・`dashboard/web`・`packages/api`・`packages/renderer`・`packages/observability`・`ingest/worker` の最小構成を作成する。`vp install`・`vp check`・`pnpm-lock.yaml` の整合が通ることを確認する
- [x] 1.2 依存を追加する：`dashboard/worker` に Hono・`@hono/zod-openapi`・Zod・`@cloudflare/vitest-plugin`・`typescript`、`packages/api` に `openapi-typescript`・`openapi-fetch`、`packages/renderer` に markdown-it・Shiki 等。ルート `package.json` に `openapi` スクリプトを定義し、`vp test` が依存解決込みで実行できることを確認する
- [x] 1.3 `dashboard/worker/cloudflare.config.ts`（`cf/config` の `defineConfig`/`bindings`）に D1/R2 バインディング・`observability`（logs/traces）・`assets.runWorkerFirst` を設定し、`ingest/worker/cloudflare.config.ts` に D1 と Rate Limiting バインディングを設定する。`cf` CLI のスキーマで observability の redact_query_string・source map・Issues に相当するキーを確認して設定する
- [x] 1.4 `packages/renderer` を切り出し、Shiki の WASM を dashboard Worker 上で実行できるか基盤段階で検証する。動かない場合はプレビュー専用小 Worker 等の代替方式を決め、`packages/renderer` を共有する構成を確定する

## 2. データモデルとストア

- [x] 2.1 マイグレーションで `posts` / `revisions` / `published` / `publish_events` / `revision_media` / `media` / `redirects` / `passkeys` / `sessions` / `challenges` / `api_tokens` / `visits` / `block_visits` を作成し、ローカル D1 へ適用できることを確認する
- [x] 2.2 記事ストア（作成・更新・下書き保存・取得・一覧・カーソルページネーション）を実装し、リビジョンが不変で下書き保存が公開内容を変えないことをテストで確認する
- [x] 2.3 slug をリビジョンに持たせ、下書きで slug を変更しても公開 URL が変わらないこと、現在公開中の slug と衝突する保存が 409 `slug_taken` になることをテストで確認する
- [x] 2.4 Publish・ロールバック・削除を D1 の batch で「`revisions` → `publish_events` insert（`seq` 採番）→ `published` upsert」の順に実装し、`published` は `publish_seq` を持たず最新状態のキャッシュとすること、スナップショット畳み込み（`publish`/`rollback` は上書き、`delete` は除外、slug はリビジョンから取得）が同時に更新されることをテストで確認する。過去 seq の取得結果が後続イベントで変わらないことも確認する
- [x] 2.5 slug 正規化・検証（`[a-z0-9]+(?:-[a-z0-9]+)*`・最大 120 文字・危険文字拒否）、`updated` の日付検証（`updated >= date`、`updated` の Asia/Tokyo 自動更新）、slug 変更時の `redirects` 登録と連鎖平坦化・循環拒否、slug 再利用時の redirect 削除と現在公開中 slug の redirect 除外を実装し、テストを通す
- [x] 2.6 楽観ロック（`base_updated_at` 不一致で 409、拡張 `current` に最新状態）を実装し、テストで確認する
- [x] 2.7 HTML 記事のメタデータ抽出・カラム同期と、カラム変更時の本文 HTML メタ書き換え（該当メタがない場合は `<head>` へ挿入）を実装し、テストで確認する
- [x] 2.8 メディアのアップロード検証（形式・サイズ・画像寸法・SVG のサニタイズ/拒否）と非公開 R2 保存、内容ハッシュ＋拡張子の不変キーを実装し、不正ファイルが R2 に作られないことをテストで確認する
- [x] 2.9 公開時の `revision_media` 固定と、`publish_events` が参照するいずれのリビジョン（過去の公開・ロールバック対象を含む）からも参照されなくなったメディアだけの遅延削除・参照カウント保護を実装し、テストで確認する
- [x] 2.10 既存 5 エントリの移行スクリプトを作成し、D1/R2 へ投入する。移行前後で生成 HTML / OGP / sitemap / feed / 画像が一致するスナップショット比較テストを通し、単体ビューア種別が移行対象外であることもテストで確認する

## 3. エラー応答とログの基盤

- [x] 3.1 `packages/observability` に Problem Details（`problem.ts`・`errors.ts`・`validation.ts`・`error-handler.ts`・`not-found.ts`）を実装し、dashboard から再エクスポートする。400/401/403/404/405/409/413/415/429/500/503 の Problem Details テストを通す
- [x] 3.2 Zod 検証エラーを `validation_failed` の `errors[]`（RFC 6901 JSON Pointer・issue code・日本語 detail・入力値非エコー）に変換する処理を実装し、テストで確認する
- [x] 3.3 500 応答にスタック・内部文言・依存先エラーが含まれず、401 の `WWW-Authenticate`・429 の `Retry-After`・405 の `Allow`・全エラーの `Cache-Control: no-store` が付くことをテストで確認する
- [x] 3.4 構造化ログ（`console.<level>` にオブジェクトを直接渡す）・`request-context.ts`（UUID 発番・`X-Request-Id`・traceId/spanId）・`audit.ts` を実装し、エラー応答の `requestId` と `X-Request-Id` とログの `requestId` が一致することをテストで確認する
- [x] 3.5 4xx は warn、5xx のみ error で出力され、Authorization・Cookie・JWT の sentinel 値が全ログに含まれないこと、クライアントの `X-Request-Id` が採用されないことを console spy のテストで確認する
- [x] 3.6 Publish・ロールバック・削除・メディア変更・トークン発行/失効の各操作で `event: "audit"` のログが操作主体・操作種別・対象・結果付きで出ることをテストで確認する
- [x] 3.7 ingest Worker が `packages/observability` を使って Problem Details と構造化ログを返すことを、403/413/429 のテストで確認する
- [x] 3.8 `cloudflare.config.ts` で Workers Logs・traces・source map・クエリ文字列リダクション・Issues を有効にする設定と設定確認テストを追加する

## 4. 認証とホスト保護

- [x] 4.1 Cloudflare Access JWT 検証（JWKS 取得とキャッシュ、未知 kid での再取得、署名・`iss`・`aud`・`exp`・`nbf`・`kid`）を実装し、有効・期限切れ・署名不正・欠落のテストを通す
- [x] 4.2 二層認証ミドルウェアを実装する：認証 API 以外の管理 API と管理画面は Access JWT と有効なパスキーセッションの両方を要求し、セッションを Access の `sub` に束縛する。Access のみ・セッションなしで 401 `session_required`、別 `sub` のセッションで 401 `session_required` になることをテストで確認する
- [x] 4.3 WebAuthn の初回登録（`DASH_SETUP_TOKEN` を定数時間比較で必須）・ログイン・チャレンジ発行（5 分 TTL・一回限り・D1 と Rate Limiting で試行制限）・複数パスキー登録・設定トークンの自動無効化とローテーションを、RP ID / expectedOrigin 固定で実装し、テストで確認する
- [x] 4.4 パスキーセッション（`__Host-krz_session` Cookie：Secure, HttpOnly, Path=/, Domain なし, SameSite=Lax, Max-Age 7 日、D1 はハッシュ保存、ログアウト・全失効）を実装し、Cookie 属性・ログアウト後 401・期限切れ 401 をテストで確認する
- [x] 4.5 状態変更 API と認証 API の Origin 完全一致検証、dashboard のセキュリティヘッダ（`Cache-Control: no-store`・`X-Content-Type-Options: nosniff`・CSP・`frame-ancestors`）、未知 Host と workers.dev / Preview URL の拒否を実装し、テストで確認する
- [x] 4.6 API トークンの発行（平文は一度だけ）・一覧・失効・Bearer 認証ミドルウェア（SHA-256 保存、`read` / `write` スコープ、`last_used_at` を 1 分粒度で更新）を実装し、スコープ別の許可・拒否と失効後 401 をテストで確認する
- [x] 4.7 `api.krz-tech.net` が Access とセッション Cookie を使わず Bearer だけで認証し、セッション Cookie のみでは 401、`BUILD_TOKEN` / `BUILD_CALLBACK_TOKEN` で記事 API を呼ぶと 401 になることをテストで確認する

## 5. 管理 API・エージェント API・MCP

- [x] 5.1 `schemas.ts` に記事・リビジョン・メディア・公開イベント・エージェント API の Zod スキーマを定義し、REST 契約（`/api/v1/posts` 一覧/作成/取得/下書き更新/削除/Publish/ロールバック、`/api/v1/media`、`/api/v1/builds`、`/api/v1/builds/:seq/retry`、管理 API の dashboard 版、`/api/auth/*`）を `OpenAPIHono` で実装する
- [x] 5.2 `scripts/openapi.export.ts` と生成スクリプト（ルート `pnpm openapi`）を作成し、`packages/api/openapi.json`・`schema.ts`・`openapi-fetch` クライアントを生成できること、生成物をコミット対象にすることを確認する
- [x] 5.3 OpenAPI 生成物の差分検出（`pnpm openapi && git diff --exit-code`）と型チェックを CI と pre-push に組み込み、スキーマ変更後に生成物を更新しないと失敗することを確認する
- [x] 5.4 MCP の Streamable HTTP ステートレスエンドポイントと 6 ツール（`list_posts` / `get_post` / `create_draft` / `update_draft` / `delete_draft` / `publish_post`）を実装し、read トークンで書き込みツールが一覧に出ない・呼ばれると拒否されることをテストで確認する
- [x] 5.5 ビルド用スナップショット API（`BUILD_TOKEN` 必須、指定 `seq` の畳み込みによるスナップショットと参照メディアのメタデータ＋ダウンロード URL のみ返却、`seq` 省略で最新と確定 `seq`）とメディアダウンロード API を実装し、トークンなし 401・下書き非返却・未参照メディア 404・他記事の後続 Publish 後も過去 seq が変わらないことをテストで確認する
- [x] 5.6 Publish から GitHub Actions の `deploy.yml` を `workflow_dispatch` する処理と、`POST /api/build/events/:seq/status`（`BUILD_CALLBACK_TOKEN` 認証、`pending`/`running`/`success`/`failure`/`cancelled` 遷移）を実装し、認証情報がレスポンスに含まれないこと・状態遷移・別用途 401 をテストで確認する

## 6. ビルド切替・CI/CD・ArgoCD

- [x] 6.1 記事取得を `ContentSource` として抽象化し、開発時はフィクスチャ／モックから取得する形へ変更する。`vp dev` がフィクスチャで動作することを確認する（本番の CMS 取得への切替は 8.x の移行完了後に行う）
- [x] 6.2 `ci.yml`（main push / PR / dispatch で常に起動、`concurrency: ci-${{ github.ref }}` / cancel-in-progress、変更判定ジョブでマニフェスト・ドキュメントのみの変更時に重いジョブを `if` でスキップ、`production` に secret を渡さない、pnpm/Vite キャッシュ）を作成し、`paths-ignore` を使わないこと・YAML 検証と actionlint がある環境では lint が通ることを確認する
- [x] 6.3 `deploy.yml`（release / dispatch、`concurrency: deploy-production` / cancel-in-progress、seq 指定と最新解決、push 直前の seq 再確認、ビルド用 API 取得、`vp build`、Docker build、`:sha` → `:main` の順で GHCR push、release タグ、BuildKit `type=gha` キャッシュ、`BUILD_CALLBACK_TOKEN` で状態報告、マニフェストのみ変更スキップ）を作成し、YAML 検証と actionlint を確認する
- [x] 6.4 ローカルフック（pre-commit `vp staged`、pre-push `vp check` / `vp test` / `pnpm openapi` 差分確認 / `pnpm install --frozen-lockfile`）を設定し、`vp staged` 相当と pre-push スクリプトが実行できることを確認する
- [x] 6.5 リダイレクト生成を実装する：`redirects` を平坦化し、現在公開中の slug を除外した `dist/redirects.map`（空でも必ず生成）と旧 slug の静的フォールバック HTML をビルドが出力し、Dockerfile が同梱、`nginx.conf` が map を include して server レベルの safe-if で `/old`・`/old/`・`/old.md` をクエリ保持のまま 301 で `/new/` へ返す。既存の正規表現 location に遮蔽されないこと、非リダイレクト URL の挙動が変わらないことを nginx で検証する
- [x] 6.6 マニフェストを `infra/k8s-manifests/prod/` へ移動し、`deployment.yaml` のイメージを `:main`、`kustomization.yaml` から `newTag: latest` を削除して digest 管理に整理、`image-updater.yaml` を `updateStrategy: digest`・`ignoreTags: [latest]`・`forceUpdate: true`・`:main` 追従、Application の `source.path` を `infra/k8s-manifests/prod` に変更する。`image-updater.yaml` と `application.yaml` は portfolio の kustomization の `resources` に含めず `argocd` namespace へ別途適用することを手順に明記する。YAML の構文と参照パスの整合を確認する
- [x] 6.7 旧 `.github/workflows/actions.yml` と旧 `k8s-manifests/` を削除し、リポジトリ内に旧ワークフローや旧パスへの参照が残っていないことを確認する

## 7. CMS 管理画面

- [x] 7.1 `dashboard/web` に Vue SPA のシェル、ルーティング、左サイドバー／モバイル横スクロールタブを実装し、画面幅を変えたテストで切り替えを確認する
- [x] 7.2 デザインシステムのトークン（`--p0`〜`--p9` を含む緑の濃淡、Doto、`.chip.ai`）と文言ルールをスタイルに取り込み、絵文字なし・ラベル英語・エラー日本語・日付 yyyy-MM-dd・赤の用途限定をチェックリストまたはテストで確認する
- [x] 7.3 記事一覧・新規作成・下書き保存・自動保存・楽観ロック競合表示・削除/非公開を実装し、コンポーネントテストで保存状態・409 時の最新内容表示・削除導線を確認する
- [x] 7.4 Write / Preview / Split エディタ、`packages/renderer` を使うプレビュー API（本番ビルドとのスナップショット比較テストで一致確認）、HTML 記事の sandbox iframe プレビューを実装し、テストを通す
- [x] 7.5 メディアアップロード UI と認証付き画像表示を実装し、下書き画像がプレビューに表示されることをテストで確認する
- [x] 7.6 公開履歴・ロールバック・Builds 画面（状態表示・試行回数・再実行）を実装し、各操作のコンポーネントテストを通す
- [x] 7.7 Settings 画面の API トークン発行（一度だけ平文表示）・一覧・失効と、設定トークンのローテーション UI を実装し、再表示されないことと失効後の利用拒否をテストで確認する

## 8. 閲覧計測とヒートマップ

- [x] 8.1 `artifacts/markdown.js` で `.prose` トップレベルブロックへ `data-read-block` / `data-read-label` / `data-read-kind` / `data-read-chars` を付与し、`block_id` を種別・見出しパス・出現順・短いコンテンツハッシュから生成する。`artifacts/site.js` の `publishHtml` で HTML 記事の `<main>` 直下の `<section>`（なければ直下子要素）へ計測属性を注入し、`aria-label` をラベルにする。表・コード・Mermaid を含む記事と HTML 記事（`gear-list`）で計測要素が欠けないことをテストで確認する
- [x] 8.2 `artifacts/templates.js` を複数スクリプト出力に対応させ、`artifacts/site.js` の `CLIENT_SCRIPTS` に `track.js` を追加し、記事ページに計測スクリプトが出力されることをテストで確認する
- [x] 8.3 `src/components/sections/` の各セクションに `data-read-*` 属性を付与し、`src/main.js` から Vue マウント後に `track.js`（共有モジュールを import）を初期化する。6 セクションが計測対象になることをテストで確認する
- [x] 8.4 `track.js` に可視状態の IntersectionObserver、`visibilitychange` での加算停止、定期送信、`pagehide` の一括送信、bfcache 復帰の再初期化、`sendBeacon` 失敗時の keepalive fetch フォールバックを実装し、フェイクタイマーと DOM のテストで確認する
- [x] 8.5 ingest Worker の POST `/api/read` と OPTIONS を実装し、Origin 完全一致・Origin と site の整合・本文サイズ・ブロック数・ID 形式・Rate Limiting（薄い `RateLimiter` インターフェース＋テスト用フェイク、429 と固定窓長の `Retry-After`）・204 応答・許可 Origin への `Access-Control-Allow-Origin` / `Vary` を Worker 統合テストで確認する
- [x] 8.6 集計 API を実装し、生データから記事・ページ・サイト別の到達率と表示時間が返ること、`block_visits` の upsert が `reached` OR・`visible_ms` max であること、現在の公開リビジョンの `block_id` に一致するものだけが集計されることをテストで確認する
- [x] 8.7 Heatmap 画面にサイト切替（All / artifacts / krz-tech.net）、ブロック／セクション順、緑の濃淡 `--p0`〜`--p9` 表示を実装し、集計 API の結果が画面に反映されることと旧ブロック ID が除外されることをテストで確認する
- [x] 8.8 計測結果に IP・UA・Cookie が保存されないことを D1 の保存内容を確認するテストで検証する

## 9. 移行と既存ワークフロー

- [x] 9.1 本番ビルドの取得元を CMS（ビルド用 API）へ切り替え、`content/artifacts` が実行時に参照されないことを確認する。`content/artifacts` はレンダラーのテスト用フィクスチャとして残す
- [x] 9.2 `.claude/skills/post-artifact/SKILL.md` を CMS API / CLI で下書き作成→Publish する手順へ書き換え、単体ビューア種別が対象外であることを明記する。`README.md`・`AGENTS.md` 等の旧手順参照も更新する
- [x] 9.3 `scripts/preview-artifact.mjs` を CMS プレビューまたは廃止に置き換え、リポジトリ内の参照を整理する

## 10. 本番デプロイ準備と手動セットアップ

- [x] 10.1 手動セットアップ手順を文書化する：D1 作成とマイグレーション適用・R2 バケット作成（非公開）・Access アプリ（dashboard のみ）・カスタムドメイン/DNS・Workers Rate Limiting バインディング（上限値と固定窓長の記録）・Worker secrets（`DASH_SETUP_TOKEN`、`BUILD_TOKEN`、`BUILD_CALLBACK_TOKEN`、`DEPLOY_WORKFLOW_TOKEN`）・GitHub `production` environment と secret・ImageUpdater コントローラ導入と `argocd` namespace への `image-updater.yaml`/`application.yaml` 適用・write-back 用 Secret・main 直接 push の branch protection bypass（GitHub App/PAT）または PR 方式の選択・ArgoCD Application の `source.path` 更新
- [ ] 10.2 D1 と R2 を準備し、本番 D1 へマイグレーションを適用する。適用前のバックアップ/エクスポートと、破壊的変更を別ステップにする方針を手順に含める
- [ ] 10.3 dashboard Worker・ingest Worker・dashboard SPA をデプロイし、カスタムドメインと Host 分岐（dashboard/api/ingest）・Access 保護・workers.dev 無効化・Origin 検証をスモークテストする
- [ ] 10.4 初回管理者セットアップを実行し、本番で Publish → Actions → ビルド用 API 取得 → GHCR push → ImageUpdater 書き戻し → ArgoCD sync → nginx 配信までの E2E を確認する。メディア取得と BUILD_TOKEN 到達性も実測する

## 11. 統合検証とレビュー

- [x] 11.1 `vp check`・`vp test`・`vp build`・`pnpm openapi` 差分確認を一通り実行し、すべて成功することを確認する
- [x] 11.2 nginx で配信される `krz-tech.net` / `artifacts.krz-tech.net` の Markdown ネゴシエーション、末尾スラッシュ 301、`Vary` / `Link`、MIME のパリティチェックと、slug 変更時の 301 リダイレクト・非リダイレクト URL の挙動不変を確認する
- [x] 11.3 実装と spec の対応をサブエージェントにレビューさせ、未解決事項（`cf` observability キー、ImageUpdater の `ignoreTags` と newTag 解決、JWKS キャッシュ、Actions からの api 到達性）の結果を design へ反映する

## Workflow follow-up

- 手動セットアップと本番デプロイの確認が完了した後に、変更をアーカイブして `openspec/specs/` にメイン specs を反映する
- アーカイブ後に `openspec validate --strict` と生成された specs の内容を確認する
