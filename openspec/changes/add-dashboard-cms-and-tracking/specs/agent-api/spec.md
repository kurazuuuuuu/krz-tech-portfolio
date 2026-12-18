# Spec Delta

## Purpose

AI エージェントと外部クライアントが API トークンで REST および MCP から記事の下書き作成・編集・削除・公開を行えるようにし、型付き OpenAPI インターフェースを提供する。

## ADDED Requirements

### Requirement: API トークン

API トークンは `api.krz-tech.net` の管理 API と MCP の Bearer 認証に使われ、発行時に一度だけ平文が表示され、D1 には SHA-256 ハッシュだけが保存される MUST。トークンは `read` または `write` スコープを持ち、いつでも失効できる MUST。`read` は取得系のみ、`write` は作成・更新・削除・Publish を許可する MUST。

#### Scenario: write スコープのトークンで下書きを作成する

- **WHEN** write スコープの有効な Bearer トークンで記事作成 API を呼ぶ
- **THEN** 下書き記事が作成され、操作主体としてトークン名が記録される

#### Scenario: read スコープのトークンで書き込む

- **WHEN** read スコープのトークンで更新または Publish を要求する
- **THEN** リクエストは 403 で拒否され、記事は変更されない

#### Scenario: 失効したトークンを使う

- **WHEN** 失効済みのトークンで API を呼ぶ
- **THEN** リクエストは 401 で拒否される

### Requirement: api ホストの認証分離

`api.krz-tech.net` は Cloudflare Access とセッション Cookie を使わず、Bearer トークンだけで認証する MUST。`api.krz-tech.net` 以外の Host や、Bearer トークンを持たずセッション Cookie だけのリクエストは 401 で拒否する MUST。`BUILD_TOKEN` や `BUILD_CALLBACK_TOKEN` をエージェント API の認証に使ってはならない MUST。

#### Scenario: セッション Cookie だけで api ホストを呼ぶ

- **WHEN** Bearer トークンを付けずにセッション Cookie だけで API を呼ぶ
- **THEN** リクエストは 401 で拒否される

#### Scenario: ビルド用トークンで記事 API を呼ぶ

- **WHEN** `BUILD_TOKEN` を Bearer として記事の更新 API を呼ぶ
- **THEN** リクエストは 401 で拒否される

### Requirement: REST API の契約

`api.krz-tech.net` は記事・下書き・公開・メディア・ビルドに関する REST API を提供する MUST。`GET /api/v1/posts`（カーソルページネーション `cursor` / `limit`）、`POST /api/v1/posts`（201 + `Location`）、`GET /api/v1/posts/:id`、`PUT /api/v1/posts/:id/draft`（`base_updated_at` 必須、不一致は 409 と最新状態を返す）、`DELETE /api/v1/posts/:id`、`POST /api/v1/posts/:id/publish`、`POST /api/v1/posts/:id/rollback`、`GET/POST/DELETE /api/v1/media`、`GET /api/v1/builds`、`POST /api/v1/builds/:seq/retry` を提供する MUST。管理 API は同じ操作を dashboard ホストのセッション認証で提供する MUST。

#### Scenario: 記事を作成する

- **WHEN** `POST /api/v1/posts` に有効な下書きデータを送る
- **THEN** 201 が返り、`Location` ヘッダと作成された記事の ID が返る

#### Scenario: 一覧をページネーションする

- **WHEN** 記事一覧 API に `limit` と `cursor` を指定して呼ぶ
- **THEN** 指定件数までの記事と次ページ用のカーソルが返る

#### Scenario: 古い状態で下書きを更新する

- **WHEN** `PUT /api/v1/posts/:id/draft` に現在値と異なる `base_updated_at` を指定する
- **THEN** 409 `conflict` が返り、拡張メンバー `current` に最新の更新日時と本文が含まれる

### Requirement: OpenAPI 定義とクライアント型の共有

API の入力・出力スキーマは `schemas.ts` を唯一の定義元とし、そこから OpenAPI 定義 (`packages/api/openapi.json`)、型付きスキーマ (`packages/api/src/schema.ts`)、`openapi-fetch` クライアントを生成する MUST。生成物はコミットし、CI と pre-push で `pnpm openapi` 実行後の差分を検出する MUST。

#### Scenario: OpenAPI 定義と実装の差分を検出する

- **WHEN** スキーマを変更したが生成物を更新せずに CI を実行する
- **THEN** 生成物の差分チェックが失敗し、CI が失敗する

#### Scenario: 生成したクライアントで API を呼ぶ

- **WHEN** 生成した型付きクライアントで記事一覧 API を呼ぶ
- **THEN** パスとレスポンスの型がスキーマと一致し、型チェックが通る

### Requirement: MCP エンドポイントとツール

`api.krz-tech.net/mcp` は Streamable HTTP のステートレスな MCP エンドポイントとして動作し、REST と同じストア処理と入力スキーマを共有する MUST。ツールとして `list_posts`、`get_post`、`create_draft`、`update_draft`、`delete_draft`、`publish_post` を提供する MUST。`write` スコープのないトークンでは書き込みツールを一覧に含めず、呼ばれても拒否する MUST。

#### Scenario: MCP で記事一覧を取得する

- **WHEN** クライアントが有効なトークンで MCP の `list_posts` ツールを呼ぶ
- **THEN** 記事の一覧が構造化された結果として返る

#### Scenario: write トークンで MCP から Publish する

- **WHEN** write スコープのトークンで `publish_post` ツールを呼ぶ
- **THEN** 対象記事が公開され、公開イベントとデプロイが起動される

#### Scenario: read トークンで書き込みツールを呼ぶ

- **WHEN** read スコープのトークンで `create_draft` や `publish_post` を呼ぶ
- **THEN** 書き込みツールは利用できず、エラーが返る

### Requirement: トークン管理画面

dashboard の Settings 画面は API トークンの発行・一覧・失効を提供する MUST。平文のトークンは発行直後の画面で一度だけ表示し、再表示しない MUST。

#### Scenario: トークンを発行する

- **WHEN** 利用者が Settings で write スコープのトークンを発行する
- **THEN** 平文トークンが一度だけ表示され、以後の画面ではトークン名とスコープだけが表示される

#### Scenario: トークンを失効する

- **WHEN** 利用者が発行済みトークンを失効する
- **THEN** そのトークンを使った以後の API / MCP 呼び出しは拒否される
