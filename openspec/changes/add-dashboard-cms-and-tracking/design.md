# Design

## Context

- 現行の静的サイトは `vp build` → Docker → GHCR → ArgoCD → nginx で配信されている。`artifacts.krz-tech.net` は `artifacts/` 配下の Markdown / HTML / 画像をファイルシステムから生成し、`krz-tech.net` は Vue の単一ページを `src/` から生成する
- 記事の正本を D1/R2 の CMS に移すため、ビルドはファイルシステムではなくビルド用 API から公開スナップショットを取得する必要がある
- 静的サイトの配信（nginx の Markdown ネゴシエーション、Docker/GHCR/ArgoCD）は今回変えない。ただし slug リダイレクトのための生成 map の include だけ nginx 設定に追加する
- 認証・計測・エージェント API は Cloudflare Workers（Hono + `@hono/zod-openapi` + D1 + R2）で新規構築する
- 参考実装は `../krz-deck/apps/worker`（`cf` CLI + `cloudflare.config.ts` + `cf/config` の `defineConfig`/`bindings` + Hono + OpenAPIHono + WebAuthn + MCP + `@cloudflare/vitest-plugin`）と `../perugraph`（GHCR タグの digest 書き戻し + `image-updater`）
- UI は `../krz-tech-design-system` のトークンと文言ルールに従う

## Goals / Non-Goals

**Goals:**

- CMS の正本・不変リビジョン・公開スナップショットを D1 で一貫して管理する
- 任意の公開番号 `seq` の公開スナップショットを過去のイベントから決定的に再現する
- 公開内容だけをビルドへ渡し、古いデプロイによる追い越しを防ぐ
- 管理画面を Access + WebAuthn の二層で多層防御し、エージェント API を Bearer トークンで分離する
- 記事と `krz-tech.net` の閲覧を軽量に計測し、ヒートマップで可視化する
- エラー応答・ログ・CI を最初から規格化し、実装後の作り直しを避ける

**Non-Goals:**

- `krz-tech.net` のコンテンツを CMS で編集すること
- 静的サイトを Workers Static Assets へ移行すること
- 単体ビューア（画像・PDF・動画・音声・コード・フォルダの単体エントリ）の CMS 移行・編集
- 厳密な読了率推定（30 秒 idle 除外、文字数からの読了時間換算、中央値集計など）
- コラボレーション編集、リアルタイム共同編集、複数ユーザーのロール管理
- 外部公開用の OAuth / MCP 認可サーバー（まずは Bearer トークンのみ）
- Workers Builds / Deploy Hook の利用

## Decisions

### 1. CMS のデータモデルと公開モデル

D1 に作業コピーと公開スナップショットを分離して持つ。`drafts` 単一テーブル案は公開中の内容を編集するとビルド中の内容が変わるため不採用。slug は `revisions` に持たせ、現在公開中の slug は `published` が指すリビジョンのものだけを使う（下書き編集で公開 URL が変わらない）。

```sql
-- 論理記事。slug は持たない
posts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,             -- 'md' | 'html'
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT                 -- 論理削除
)

-- 不変リビジョン。保存のたびに新規行、既存行は更新しない
revisions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id),
  slug TEXT NOT NULL,             -- URL スラッグ（リビジョンごと）
  title TEXT NOT NULL,
  date TEXT NOT NULL,             -- YYYY-MM-DD 公開日
  updated TEXT NOT NULL,          -- YYYY-MM-DD 更新日 (date 以降)
  description TEXT,
  author TEXT,                    -- 'human' | 'ai'
  tags TEXT,                      -- JSON 配列
  format TEXT NOT NULL,           -- 'markdown' | 'html'
  markdown TEXT,                  -- MD 本文（format=markdown）
  html TEXT,                      -- HTML 本文（format=html）
  pinned INTEGER NOT NULL DEFAULT 0,
  thumbnail TEXT,                 -- メディア参照
  content_hash TEXT NOT NULL,     -- 計測ブロック安定キー用
  editor_subject TEXT,            -- Access sub または API トークン名
  created_at TEXT NOT NULL
)

-- 現在公開中のリビジョン（論理記事ごとに 1 行、publish で差し替え。最新状態のキャッシュ）
published (
  post_id TEXT PRIMARY KEY REFERENCES posts(id),
  revision_id TEXT NOT NULL REFERENCES revisions(id),
  published_at TEXT NOT NULL
)

-- 公開イベント。seq は単調増加の公開番号かつスナップショット番号。1 行 = 1 公開操作
publish_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id TEXT,
  revision_id TEXT,
  action TEXT NOT NULL,           -- 'publish' | 'rollback' | 'delete'
  actor_type TEXT NOT NULL,       -- 'access' | 'api_token'
  actor_id TEXT NOT NULL,
  build_status TEXT NOT NULL DEFAULT 'pending',  -- pending|running|success|failure|cancelled
  attempt INTEGER NOT NULL DEFAULT 1,
  build_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)

-- 公開リビジョンに固定されたメディア参照
revision_media (
  revision_id TEXT NOT NULL REFERENCES revisions(id),
  media_id TEXT NOT NULL REFERENCES media(id),
  PRIMARY KEY (revision_id, media_id)
)

-- メディア本体（R2 のキーと検証結果）
media (
  id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL UNIQUE,    -- sha256 + ext、不変
  filename TEXT NOT NULL,         -- 元ファイル名（配信 URL のファイル名復元用）
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
)

-- slug 変更時の旧 URL（ビルド時に生成するリダイレクト定義の元）
redirects (
  from_slug TEXT PRIMARY KEY,
  to_slug TEXT NOT NULL,
  created_at TEXT NOT NULL
)
```

- Publish は D1 の `batch()` で「新 `revisions`（変更がある場合）→ `publish_events` の insert（`AUTOINCREMENT` で `seq` 採番）→ `published` の upsert」の順に 1 トランザクションで行う。`published` は `publish_seq` を持たず、最新 `seq` は `publish_events` を唯一の正として求める。D1 batch 内では `RETURNING` の結果を後続文へ渡せないため、`published` に採番前の `seq` を書くことはしない
- 公開状態は `published` ポインタで表し、ファイルシステム・git には記事本文を置かない
- スナップショット `seq=N` は **`publish_events` の `seq <= N` を昇順に畳み込む**ことで決定的に再構成する：`publish`/`rollback` は `post_id -> revision_id` を上書き、`delete` は `post_id` を除外。初期状態は空。公開 URL の slug は各 `revision_id` が指す `revisions.slug` から取得し、イベント時点の slug 履歴を再現する。これにより全会史の公開状態を再現でき、`published` は最新表示用のキャッシュとして扱う
- 削除/非公開は `publish_events.action='delete'` を記録して新 seq を採番し、デプロイを起動する。公開スナップショットから外れ、ページ・sitemap・feed・OGP は出力されず、URL は 404 になる。下書きの削除は公開済みでなければ物理削除、公開済みなら非公開イベント後に論理削除。削除後の slug 再利用は許可し、再利用した場合は Publish 時に新しい記事がその URL を提供する
- 日付はタイムゾーンを持たないカレンダー日付（`YYYY-MM-DD`）。既存どおり文字列比較で検証し、`updated` は `date` 以降でなければならない。`date` の未来日は拒否しない（予約は別機能とし、公開日そのものとして扱う）。`updated` は明示指定がなく編集で本文が変わった場合のみ JST の当日（既存のと同じ扱い、タイムゾーンは Asia/Tokyo）を自動設定する
- 移行は既存 5 エントリ（`2026-12-07-best-buy-2026/index.md`、`2026-12-07-making-artifacts.md`、`2026-12-08-hermes-agent-usage.md`、`2026-12-08-how-kurazu-uses-muse.md`、`2026-12-09-gear-list/index.html`）と参照画像を D1/R2 に投入する。移行後の slug は `parseEntryName` の `slug`（例: `best-buy-2026`）を使う

### 2. 記事の保存形式と既存レンダラーの互換

- 既存の `artifacts/entries.js` の命名規則（Markdown / HTML）と `artifacts/describe.js` の `updated` 検証を D1 保存時にも適用する
- slug は `[a-z0-9]+(?:-[a-z0-9]+)*`、最大 120 文字とし、`/`・`\`・`..`・制御文字を拒否する。NFC 正規化する。公開中記事の slug と衝突する場合は 409 `slug_taken`
- 公開済み記事の slug を変更して Publish すると、旧公開 slug から新 slug への `redirects` を同一 batch で登録する。連鎖（a→b→c）はビルド時に最終 slug へ平坦化し、循環は保存・ビルド時に拒否する。ある記事を公開するとき、その記事の slug と一致する既存 redirect 行は同一 batch で削除し、ビルド時の平坦化でも **現在公開中の slug を `from_slug` に持つリダイレクトを除外**する（削除後の slug 再利用で生きた記事が 301 されないようにする）
- `title` frontmatter による H1 抑制を保つため、CMS 保存時に本文先頭の H1 を除去するか `title` を常に frontmatter に出力する。移行スクリプトで既存 4 本の出力が変わらないことをスナップショット比較で確認する
- HTML 記事は HTML 本文を正本とし、保存時に `<title>` / `meta description` / `keywords` / `artifacts-author` / `og:image` を抽出してリビジョンのカラムへ同期する。カラム側を編集した場合は保存時に本文 HTML の該当メタを書き換える（該当メタが存在しない場合は `<head>` に挿入する）
- 移行後も `content/artifacts` はレンダラーのテスト用フィクスチャとして残し、本番ビルドの取得元からは外す

### 3. Worker 構成とホスト分離

```text
dashboard/worker    Cloudflare Worker（Hono + OpenAPIHono + D1 + R2 + Static Assets）
  - dashboard.krz-tech.net : Access JWT 検証 + WebAuthn セッション（二層）、管理 API、Vue SPA 配信
  - api.krz-tech.net       : Bearer API トークン / BUILD_TOKEN、REST /api/v1/*、/mcp、/api/build/*
  - API・認証・MCP パス（`/api/*`・`/mcp`・`/api/auth/*`）は `assets.runWorkerFirst` で必ず Worker が先に受け、SPA と静的アセットはそれ以外のパスを Static Assets が配信する。dashboard/api のカスタムドメインだけをルートにし workers.dev を無効化する。Host 検証は Worker が処理するリクエストで常に行う

ingest/worker       小さな別 Worker（Hono、D1 バインディング、Rate Limiting バインディング）
  - ingest.krz-tech.net    : POST /api/read のみ。Access なし、Origin 検証

dashboard/web       Vue 3 SPA（Vite+ でビルド、dashboard Worker の Static Assets として配信）
packages/api        OpenAPI 生成物と openapi-fetch の型付きクライアント
packages/renderer   ビルド（Node）とプレビュー（Worker）で共有する Markdown/HTML レンダラー
packages/observability  Problem Details と構造化ログの共通実装（dashboard と ingest で共用）
```

- dashboard と ingest を別 Worker にする理由：Static Assets が Worker より先に応答する構成だと ingest ホストに SPA が漏れたり、Access の適用範囲が曖昧になるため
- `api.krz-tech.net` を dashboard Worker の別カスタムドメインに同居させる理由：D1/R2 とストア処理・スキーマを共有でき、ビルド用 API も同じストア関数を使えるため。Host ごとに認証ミドルウェアを差し替え、未知の Host は拒否する
- Worker 設定は krz-deck と同じく `cloudflare.config.ts`（`cf/config` の `defineConfig`/`bindings`）で行う。`observability: { logs: { enabled: true }, traces: { enabled: true } }`、`assets.runWorkerFirst` に `/api/*`・`/mcp`・`/mcp/*`・`/api/auth/*` を指定。Wrangler 固有キー（`observability`・`redact_query_string`・`upload_source_maps`・`issues`）の対応は krz-deck の設定と `cf` CLI のスキーマを実装時に確認し、設定ファイルは `cloudflare.config.ts` に一本化する

### 4. API 設計（OpenAPI-first）と REST 契約

- `dashboard/worker/src/schemas.ts` を唯一のスキーマ定義元とし、`@hono/zod-openapi` の `OpenAPIHono` でルートを定義する
- `dashboard/worker/scripts/openapi.export.ts` が `packages/api/openapi.json` を生成し、`openapi-typescript` で `packages/api/src/schema.ts`、`openapi-fetch` で型付きクライアントを作る。生成物はコミットし、CI と pre-push で `pnpm openapi && git diff --exit-code` により差分を検出する。`openapi` スクリプトはルート `package.json` に定義する
- 主な REST エンドポイント（管理 API は dashboard ホストで Access+セッション、エージェント API は api ホストで Bearer）：
  - `GET /api/v1/posts`（一覧・カーソルページネーション `cursor` / `limit`）
  - `POST /api/v1/posts`（下書き作成、201 + `Location`）
  - `GET /api/v1/posts/:id`（リビジョン含む詳細）
  - `PUT /api/v1/posts/:id/draft`（下書き更新。`base_updated_at` 必須、不一致は 409 `conflict`。201/200）
  - `DELETE /api/v1/posts/:id`（下書き削除または非公開、204/202）
  - `POST /api/v1/posts/:id/publish`（Publish、202 + `publish_event`）
  - `POST /api/v1/posts/:id/rollback`（`revision_id` 指定、202）
  - `GET /api/v1/media`・`POST /api/v1/media`・`DELETE /api/v1/media/:id`
  - `GET /api/v1/builds`・`POST /api/v1/builds/:seq/retry`
  - 認証 API は dashboard ホストの `/api/auth/*`
- 楽観ロックは更新リクエストの `base_updated_at` と現在値の不一致を 409 `conflict` とし、拡張 `current` に最新の `updated_at` と本文を含める。`PUT` 系は `base_updated_at` を必須にする
- エージェント API は `/api/v1/*` と同じストア関数・スキーマを使い、`write` スコープを要求する。`/mcp` は Streamable HTTP のステートレス実装（POST 1 回に JSON 1 つ）。ツールは `list_posts` / `get_post` / `create_draft` / `update_draft` / `delete_draft` / `publish_post` とし、`write` フラグで read トークンから隠す／拒否する

### 5. 認証・セッション

- `dashboard.krz-tech.net` は Cloudflare Access の背後に置き、Worker は `Cf-Access-Jwt-Assertion` をチームの JWKS で検証する（署名・`iss`・`aud`・`exp`・`nbf`・`kid`。JWKS はキャッシュし、kid 不一致や検証失敗時は再取得）
- **管理 API と管理画面は Access JWT に加えて有効なパスキーセッションの両方を必須**とする（二層認証）。セッションは Access JWT の `sub` に束縛し、`sub` 不一致は 401 `session_required`。Access JWT は `sub` の取得とエッジ保護に使い、操作主体の最終確定はセッション経由の `sub` とする
- 例外は認証 API（`/api/auth/*`: チャレンジ発行・登録・ログイン・ログアウト・状態確認）のみ。ただし登録・ログイン・ログアウトも Access JWT と Origin 完全一致を要求する
- WebAuthn は krz-deck の `auth.ts` を流用し、RP ID を `dashboard.krz-tech.net`、expectedOrigin を `https://dashboard.krz-tech.net` に固定する（リクエスト Host から作らない）
- 初回登録は `DASH_SETUP_TOKEN`（Worker secret、定数時間比較）を要求し、登録後に自動無効化・ローテーション可能にする。複数パスキー登録と紛失時の再登録手順を提供する
- セッションは `__Host-krz_session` Cookie（Secure, HttpOnly, Path=/, SameSite=Lax, Domain なし, Max-Age 7 日）。D1 には SHA-256 トークンハッシュを保存し、有効期限切れ・ログアウト・全失効で無効化する
- チャレンジは短 TTL（5 分）・一回限りで消費し、登録・ログインの試行は Worker 側（D1）と Cloudflare Rate Limiting バインディングで制限する
- 状態変更 API と認証 API は `Origin` が `https://dashboard.krz-tech.net`（api ホストは対象外）と完全一致することを要求する。`workers.dev` / Preview URL は無効化する
- API トークンは `api_tokens(id, name, token_hash, scope, created_at, last_used_at, revoked_at)` に保存し、平文は発行時だけ表示。`read` は取得系のみ、`write` は作成・更新・削除・Publish まで。`BUILD_TOKEN` は別 secret で `/api/build/*` 専用、`BUILD_CALLBACK_TOKEN` はビルド状態報告専用、`DEPLOY_WORKFLOW_TOKEN` は Actions dispatch 専用とし、用途を混在させない。`last_used_at` は 1 分粒度に間引いて更新する

### 6. 計測と ingest

- 計測はカジュアルに「到達フラグ」と「画面表示時間」だけを保存する。厳密な読了推定はしない
- 計測対象ページは Markdown 記事・HTML 記事（`gear-list` を含む）・`krz-tech.net` トップページ。一覧ページ・404 は対象外
- `artifacts/markdown.js` のトークンレンダリングで Markdown 記事の `.prose` トップレベルブロックに `data-read-block` / `data-read-label` / `data-read-kind` / `data-read-chars` を付与する。表は `table-scroll` ラッパー、fence は mermaid/Shiki 分岐があるため、ラッパーに属性を付けて置換後も要素が残るようにする。HTML 記事（`gear-list` には `.prose` が存在しない）は `<main>` 直下の `<section>` を計測単位とし、`artifacts/site.js` の `publishHtml` がビルド時に `data-read-*` を注入する（`<section>` の `aria-label` をラベルにし、`<section>` がなければ `<main>` の直下子要素を単位にする）
- `block_id` は「`kind` + 見出しパス（HTML 記事はセクションラベル）+ 同種の出現順 + 短いコンテンツハッシュ」から生成し、同じ公開リビジョン内の計測と表示で一致する識別子とする（記事編集で内容や順序が変わると一部のブロック ID が変わりうることは許容し、ヒートマップは現在の公開リビジョンの ID に一致するデータだけを表示する。一致しない旧 ID は不明ブロックとして除外する）。`block_visits` は `(visit_id, block_id)` を upsert し、`reached` は OR、`visible_ms` は最大値を採る（クライアントは累積値を送る）。`visits` の INSERT は `visit_id` をキーに `INSERT OR IGNORE` で冪等にする
- `artifacts/site.js` の `CLIENT_SCRIPTS` に `track.js` を追加し、`artifacts/templates.js` の `page()` を複数スクリプト出力に対応させる。`krz-tech.net` は `track.js` を `src/` から共有モジュールとして import してバンドルし、Vue マウント後に初期化する
- `krz-tech.net` は `src/components/sections/` の各セクションのルート要素に同じ `data-read-*` 属性を付ける（hero / profile / skills / works / topaz / contact）
- `track.js` は `IntersectionObserver` でブロックの可視状態を監視し、`visibilitychange` で非表示中の加算を止め、一定間隔と `pagehide` で未送信分を送る。bfcache 復帰（`pageshow.persisted`）では再初期化する
- 送信は `text/plain` の JSON を `navigator.sendBeacon('https://ingest.krz-tech.net/api/read', blob)` で行い、CORS プリフライトを避ける。失敗時は `fetch(..., { keepalive: true, mode: "cors" })` にフォールバックする
- ingest は許可 Origin（`https://artifacts.krz-tech.net` / `https://krz-tech.net`）と一致する場合、204 とエラー応答の両方に `Access-Control-Allow-Origin: <その Origin>` と `Vary: Origin` を付ける。プリフライト用に `OPTIONS /api/read` で `Access-Control-Allow-Methods: POST` と `Access-Control-Allow-Headers: Content-Type` を返す
- レート制限は Cloudflare Workers Rate Limiting バインディングを使い、キーはクライアント IP を一時利用して永続保存しない。上限超過時は 429 と固定窓長（設定値）の `Retry-After` を返す。バインディングは薄い `RateLimiter` インターフェースの向こうに置き、テストでは注入可能なフェイクで検証し、実値の上限と窓長は手動セットアップで設定・記録する。D1 には IP を保存しない
- D1 スキーマ：

```sql
visits (
  id TEXT PRIMARY KEY,            -- ランダム visit_id
  site TEXT NOT NULL,             -- 'artifacts' | 'portfolio'
  page TEXT NOT NULL,             -- 記事スラッグまたは '/'
  device TEXT NOT NULL,           -- 'mobile' | 'tablet' | 'desktop'
  created_at TEXT NOT NULL
)

block_visits (
  visit_id TEXT NOT NULL REFERENCES visits(id),
  site TEXT NOT NULL,
  page TEXT NOT NULL,
  block_id TEXT NOT NULL,         -- 安定キー（kind + 見出しパス + 出現順 + 短いハッシュ）
  block_kind TEXT NOT NULL,       -- 'paragraph' | 'heading' | 'code' | 'table' | 'section' など
  label TEXT,
  chars INTEGER NOT NULL DEFAULT 0,
  reached INTEGER NOT NULL DEFAULT 0,
  visible_ms INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT,
  PRIMARY KEY (visit_id, block_id)
)
```

- 生データを残すため、集計は D1 の SQL でブロック／セクションごとの到達率と表示時間（平均・合計）を計算し、後から集計方法を変えられるようにする
- 人情報は保存しない（Cookie・IP・UA は使わない。IP はレート制限のキーとして一時的にのみ処理する）

### 7. エラー応答とログ

- `packages/observability` に Problem Details と構造化ログの実装を置き、dashboard Worker と ingest Worker で共有する。`dashboard/worker/src/api/problem.ts` はその再エクスポートとする
- `PROBLEMS` 表に `code` / `type` slug / `title` / `status` を定義。`type` は `https://dashboard.krz-tech.net/problems/<slug>` を共通ベースとし、ingest でも同じ URI を使う。エラーコードに `session_required` を追加する
- `app.onError` は `AppError` / `ZodError` / Hono の `HTTPException` / 未捕捉例外を振り分け、すべて Problem Details に変換する。500 ではスタックや内部文言を返さない。401 に `WWW-Authenticate`、405 に `Allow`、429 に `Retry-After` を必ず付ける
- ログは `console.<level>` に **オブジェクトを直接渡す**（Workers Logs が JSON として扱う）。`level` とメソッドを一致させる（info→`console.info` / warn→`console.warn` / error→`console.error`）。テストでは同じ `createLogger` 経由の spy で、渡されたオブジェクトの内容を検証する
- 許可リスト：共通必須は `timestamp`（RFC 3339 UTC）、`level`、`event`、`message`、`requestId`、`service`、`version`、`env`。条件付き許可は `traceId` / `spanId`（全ゼロなら省略）、イベント別に `audit` の `actorType` / `actorId` / `action` / `targetType` / `targetId` / `result`、`http_request` の `method` / `path` / `status` / `durationMs`。ヘッダ・ボディ・クエリ・IP・UA・email・`env` 全体は出さない
- `request-context.ts` でリクエスト ID を発番し、`X-Request-Id` とログと Problem の `requestId` を一致させる。traceId/spanId は `cloudflare:workers` の `tracing` から取得し、自前生成・外部伝播はしない
- 4xx は warn、5xx のみ error。Publish・ロールバック・削除・メディア変更・トークン操作は `event: "audit"` で記録する
- `cloudflare.config.ts` の `observability` で logs / traces を有効化し、source map のアップロード、クエリ文字列の自動リダクション、Issues の有効化を実装時の `cf` CLI スキーマ確認のうえ設定する

### 8. ビルド・デプロイ・CI

- 公開の流れ：`Publish` → D1 batch（リビジョン・公開ポインタ・`publish_events`）→ Worker が GitHub Actions の `deploy.yml` を `workflow_dispatch`（`input: seq` 指定）→ Actions が `api.krz-tech.net/api/build/bundle?seq=<n>` を `Authorization: Bearer <BUILD_TOKEN>` で取得 → 参照メディアを `/api/build/media/:id` で取得 → `vp build` → Docker build → GHCR push
- ビルド用 API は指定 `seq` のスナップショットを `publish_events` の畳み込みで再構成し、その時点で公開されていたリビジョンと参照メディアのメタデータ・ダウンロード URL だけを返す。下書き・未参照メディアは返さない。`seq` 省略または `latest` でその時点の最新スナップショットと確定した `seq` を返す
- メディアは bundle に「`id`, `filename`, `content_type`, `bytes`, `sha256`, `downloadUrl`」を含め、Actions が認証付きで取得して既存と同じ `/<slug>/<filename>` の出力パスへ配置する。参照が公開履歴（ロールバック可能な全リビジョン）から消えるまで R2 オブジェクトと `media` 行を保持し、未参照になってから遅延削除する
- 公開順序の保護：`deploy.yml` は最初に取得した `seq` が最新か確認し、イメージ push 直前に再確認して古ければ中断する。push は `:<sha>` を先、`:main` を最後にする。TOCTOU（確認後に別の古い実行が `:main` を上書きする余地）は残余リスクとして Actions 側の `concurrency: deploy-production` と組み合わせて抑える
- ビルド状態の報告：`deploy.yml` の各ジョブが `POST /api/build/events/:seq/status`（`Authorization: Bearer <BUILD_CALLBACK_TOKEN>`）で `running` / `success` / `failure` / `cancelled` を報告する。失敗時の再実行は dashboard から `POST /api/v1/builds/:seq/retry` を呼び、同じ `seq` を再 dispatch して `attempt` を増やす
- CI は `push: main`・`pull_request`・`workflow_dispatch` で常に起動し、`concurrency: ci-${{ github.ref }}` / `cancel-in-progress: true`（ref ごとに独立。main と PR は互いにキャンセルしない）。`paths-ignore` は使わない（ワークフローが起動しないと必須チェックが Pending のまま残りマージ不能になるため）。軽量な変更判定ジョブで `infra/k8s-manifests/**` やドキュメントのみの変更を検出し、重いビルド・テストジョブをジョブレベルの `if` でスキップする（スキップされたジョブは必須チェック上は成功扱い）
- `deploy.yml` は `release: published` と `workflow_dispatch` で起動。push トリガーを持たないため ImageUpdater の書き戻しコミットでは起動しない。release 時は bundle の latest 解決で得た `seq` を使い、push 前確認もその `seq` で行う。`concurrency: deploy-production` / `cancel-in-progress: true`
- ローカル：pre-commit は `vp staged`、pre-push は `vp check` / `vp test` / `pnpm openapi` 差異確認（+ `pnpm install --frozen-lockfile` の整合）。GitHub Actions は PR チェックと release / dispatch のデプロイに絞り、本番 secret は `production` environment だけに置く。Docker BuildKit の `type=gha` キャッシュを使う
- イメージタグは `:main` と `:<sha>`（release 時は `:v...` も）。`infra/k8s-manifests/prod/kustomization.yaml` は `newTag: latest` を削除し digest のみ（または `newTag: main` と digest）に整理する。`image-updater.yaml` は `updateStrategy: digest`、`ignoreTags: [latest]`、`forceUpdate: true`、`:main` 追従、`writeBackTarget: kustomization`。ImageUpdater コントローラの導入と `image-updater.yaml` / `application.yaml` の適用は portfolio の kustomization の `resources` に含めず、`argocd` namespace へ別途適用する（portfolio の kustomization は `namespace: argocd-prod` を持ち、含めると namespace 変換でコントローラの監視外に出るため）。ImageUpdater の write-back 用 GitHub 認証 Secret、main への直接 push を許可する branch protection の bypass（GitHub App / PAT）または PR 方式、を手動セットアップ手順に含める
- 移行時は `infra/k8s-manifests/prod/application.yaml` に移動し、ArgoCD Application の `source.path` を手動で `infra/k8s-manifests/prod` に更新する
- 旧 `.github/workflows/actions.yml` と旧 `k8s-manifests/` は置き換え・削除する
- リダイレクトは、ビルドが `redirects` から平坦化済みの nginx map（`dist/redirects.map`、空でも必ず生成）と静的フォールバック（旧 slug の `index.html` meta refresh）を生成し、Dockerfile が map をイメージに同梱、`nginx.conf` が top-level で include する。リダイレクト判定は **server レベルの safe-if**（`if ($redirect_target) { return 301 $redirect_target$is_args$args; }`）に置き、既存の正規表現 location（`location ~ ^/(?<artifacts_slug>[^/]+)/$` や `location ~ \.md$`）より先に全リクエストへ効かせる。`/old`・`/old/`・`/old.md` のいずれも `/new/` へクエリを保持して 301 し、`absolute_redirect off` の相対 Location を使う。既存のネゴシエーション・キャッシュ・MIME 挙動は変えない
- メディアは `publish_events` が参照するいずれかのリビジョン（過去の公開・ロールバック対象を含む）から参照されている間は削除してはならない。どの公開履歴リビジョンからも参照されなくなった場合だけ遅延削除する

### 9. CMS UI

- `dashboard/web` は Vue 3 SPA。状態管理は標準の Composition API と小さな composable に足る範囲に留め、ルーティングは `vue-router` を使う
- 画面：Overview / Articles / Article Editor（Write / Preview / Split）/ Media / Heatmap / Builds / Settings
- プレビューは **`packages/renderer` を dashboard Worker 上で実行**し、本番ビルドと同じレンダラー実装を使う。Shiki の WASM を Worker で動かせることを基盤フェーズで検証し、同一入力のプレビュー API 出力とビルド出力のスナップショット比較テストで一致を保証する。HTML プレビューは sandbox iframe
- デザインシステムのトークン（`--p0`〜`--p9` を含む緑の濃淡、Doto、`.chip.ai` 等）は `dashboard/web/src/styles/` に取り込む。既存 `src/styles/tokens.css` には `--p0`〜`--p9` がないことに注意する
- 文言：画面ラベル・見出し・ボタンは英語、エラー・確認・説明は日本語、日付 yyyy-MM-dd、絵文字なし、赤はエラーと削除だけ

### 10. ローカル開発・移行

- `vp dev` の記事取得は `ContentSource` のような取得口に抽象化し、開発時はローカルのフィクスチャまたは CMS モックから読む。本番ビルドはビルド用 API から読む
- `.claude/skills/post-artifact/SKILL.md` は CMS の API / CLI で下書き作成→ Publish する手順に書き換える。単体ビューア種別（画像・PDF・動画等）が対象外であることも明記
- `scripts/preview-artifact.mjs` は CMS プレビューに置き換えて廃止する
- 既存 5 エントリの移行スクリプトと、移行前後の生成 HTML / OGP / sitemap / feed などの比較テストを用意する。**移行スクリプトと比較テストを本番ビルド切替より先に実行する順序にする**
- 旧 `k8s-manifests/` からの移動と ArgoCD Application の path 変更を移行手順に含める

## Risks / Trade-offs

- [Workers 上での Shiki 実行とバンドルサイズ・CPU 時間] → 基盤フェーズで WASM 実行を検証し、ダメならプレビュー専用小 Worker または事前レンダリングへ切り替える。いずれも `packages/renderer` を共有して差分テストで一致を担保
- [D1 の書き込み単一ライター特性と ingest の負荷] → 計測はブロック単位の upsert にまとめ、本文サイズ・ブロック数・レート制限バインディングで制限し、生データを残して日次集計へ寄せる余地を残す
- [`image-updater` の書き戻しコミットが CI / デプロイを再起動する] → CI の変更判定ジョブで `infra/k8s-manifests/**` のみの変更時に重いジョブをスキップし、`deploy.yml` は push トリガーを持たないことで再起動を防ぐ
- [Actions からの CMS API 到達性・Node/pnpm バージョン差] → 最初の実装マイルストーンで production 相当のクリーンビルドを実測し、必要なら配置や Node 固定を調整する
- [`:main` push の TOCTOU] → `:<sha>` を先に push し、`:main` 直前に最新 seq を再確認、`concurrency` で最新のみ実行。完全な原子性は GHCR タグ操作の制約上残るリスクとして明記
- [WebAuthn の challenge 発行が未認証で D1 を叩く] → 短 TTL、一回限り、D1 と Rate Limiting バインディングの併用で悪用コストを上げる
- [R2 の未参照オブジェクト増加] → 公開履歴から参照が消えた後だけ遅延削除し、参照カウントで保護する
- [Secrets の Preview 漏えい] → 本番 secret は `production` environment のみに置き、PR のチェックには渡さない
- [ImageUpdater の write-back 競合・権限不足] → write-back 用 Secret とブランチ保護の設定を手動セットアップ手順に明記し、初回は手動更新で検証する

## Migration Plan

1. ローカルと CI の基盤（workspace、Worker / SPA 雛形、`packages/renderer` の Worker 実行検証、`packages/observability`、D1 マイグレーション）を作る
2. 認証とストアを実装し、D1/R2・Access アプリ・Worker secrets・Rate Limiting バインディングを手動で準備する
3. 既存 5 エントリを移行スクリプトで D1/R2 に投入し、移行前後のビルド出力を比較する
4. ビルドを CMS 取得（ビルド用 API）に切り替え、`deploy.yml` と `ci.yml` を追加する
5. `infra/k8s-manifests/prod/` へマニフェストを移し、ImageUpdater を `:main` digest 追従に変更し、`kustomization.yaml` の `latest` を整理して ArgoCD Application の path を更新する
6. 旧 `k8s-manifests/`・旧 `actions.yml` を削除し、`content/artifacts` を本番ビルドの取得元から外す
7. 本番へデプロイ（D1 マイグレーション適用 → R2 作成 → secret 投入 → dashboard/ingest Worker デプロイ → カスタムドメイン・Access・DNS 設定 → スモークテスト → Publish→デプロイ E2E）
8. ロールバックは、デプロイ前なら旧イメージの digest を `kustomization.yaml` に戻して ArgoCD に同期させ、記事内容は `published` ポインタを前のリビジョンへ戻して再デプロイする。DB マイグレーションは前方互換のみとし、破壊的変更は別ステップにする。ファイルベース運用へ戻す場合は移行コミットより前のコミットと旧ワークフローを参照する

## Open Questions

- `cloudflare.config.ts` の `observability` は `@cloudflare/config` のスキーマで `logs` / `traces` / `redactQueryString` / `issues.enabled` を設定済み。source map アップロードは設定キーが公開されていないため、`cf build` / `cf deploy` の実際のアップロード挙動を本番デプロイ前に確認する
- ImageUpdater は `updateStrategy: digest`・`ignoreTags: [latest]`・`forceUpdate: true` を `commonUpdateSettings` に置き、perugraph の dev 構成と同一構造であることを確認した。初回の digest 書き戻しと `newTag` 解決は実クラスタで確認する
- Cloudflare Access の JWKS は isolate 内メモリに 5 分キャッシュし、未知の `kid` で再取得する実装にした。GitHub Actions から `api.krz-tech.net` への到達性は本番デプロイ時に実測して確定する
- ネストしたセクションを持つ HTML 記事の計測フォールバック（`<main>` 直下子要素への属性付与）は、現行 5 エントリの構造（`<main>` 直下の `<section>`）に合わせて実装した。必要になった時点で対象要素を拡張する
