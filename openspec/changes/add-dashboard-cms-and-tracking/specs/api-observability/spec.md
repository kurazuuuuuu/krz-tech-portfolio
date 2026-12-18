# Spec Delta

## Purpose

すべての API エラー応答とログを一貫した規格で提供し、クライアントが機械的に分岐でき、運用者が原因を追跡できるようにする。

## ADDED Requirements

### Requirement: Problem Details によるエラー応答

dashboard Worker と ingest Worker の 4xx と 5xx は `application/problem+json` で返す MUST。応答は `type`、`title`、`status`、`detail`、`instance`、拡張の `code` と `requestId` を含み、`status` は HTTP ステータスと一致し、`instance` はクエリ文字列を含まない `origin + pathname` とする MUST。すべてのエラー応答に `Cache-Control: no-store` を付ける MUST。

#### Scenario: 存在しない記事を取得する

- **WHEN** 存在しない記事 ID の取得 API を呼ぶ
- **THEN** 404 の `application/problem+json` が返り、`code` は `not_found`、`status` は 404、`detail` は日本語で原因と次の行動を示す

#### Scenario: ingest で許可されない Origin から送信する

- **WHEN** 許可されない Origin で `ingest.krz-tech.net/api/read` を呼ぶ
- **THEN** 403 の `application/problem+json` が返り、`X-Request-Id` と `code` が含まれる

#### Scenario: エラー応答がキャッシュされない

- **WHEN** API が 4xx または 5xx を返す
- **THEN** レスポンスには `Cache-Control: no-store` が付く

### Requirement: エラーコードと type・title の安定性

`code` は機械可読で安定した識別子とし、`type` は問題コードごとの絶対 URI（`https://dashboard.krz-tech.net/problems/<slug>` を共通ベースとする）、`title` は問題タイプごとに固定した日本語の要約とする MUST。クライアントは `detail` の文言を解析せず `code` または `type` で分岐できる MUST。問題コードには `bad_request`、`validation_failed`、`unauthenticated`、`session_required`、`forbidden`、`not_found`、`method_not_allowed`、`conflict`、`slug_taken`、`payload_too_large`、`unsupported_media_type`、`rate_limited`、`dependency_unavailable`、`internal_error` を含む MUST。

#### Scenario: 同じ種類のエラーの title と type が一致する

- **WHEN** 異なる記事で同じ種類の 404 を返す
- **THEN** 2 つの応答は同じ `type`、`title`、`code` を持ち、`detail` と `instance` と `requestId` だけが異なる

### Requirement: 入力検証エラー

リクエストのスキーマ検証に失敗した場合は 400 の `validation_failed` とし、拡張の `errors` 配列に各項目の RFC 6901 JSON Pointer の `pointer`、issue の `code`、日本語の `detail` を含める MUST。422 は使用せず、入力値をエコーしてはならない MUST。

#### Scenario: 必須項目が空の記事を作成する

- **WHEN** title を空にして記事作成 API を呼ぶ
- **THEN** 400 の Problem Details が返り、`errors` に `pointer` が `#/title` の項目と日本語の理由が含まれ、送信した値はエコーされない

### Requirement: ステータス別のレスポンス要件

401 は `WWW-Authenticate` ヘッダを、405 は `Allow` ヘッダを、429 は `Retry-After` ヘッダを必ず付ける MUST。409 の競合では拡張メンバーで最新状態を返せる MUST。500 の応答はスタックトレース、内部エラーメッセージ、依存先のエラー詳細を含めてはならない MUST。

#### Scenario: 未認証で管理 API を呼ぶ

- **WHEN** 認証情報なしで管理 API を呼ぶ
- **THEN** 401 の Problem Details が返り、`WWW-Authenticate` ヘッダが付く

#### Scenario: 内部で想定外の例外が発生する

- **WHEN** ハンドラ内で想定外の例外が発生する
- **THEN** 500 の Problem Details が返り、本文には `requestId` と固定の日本語メッセージだけが含まれ、スタックや内部メッセージは含まれない

#### Scenario: 楽観ロックが競合する

- **WHEN** 古い更新日時を指定して記事を更新する
- **THEN** 409 の Problem Details が返り、拡張メンバー `current` で最新状態を確認できる

### Requirement: リクエスト ID とトレース情報

Worker はリクエストごとにランダムな UUID のリクエスト ID を発番し、`X-Request-Id` レスポンスヘッダと Problem Details の `requestId` に同じ値を入れる MUST。クライアントが送ったリクエスト ID を受け入れてはならない MUST。ログには取得できたトレース ID とスパン ID を、全ゼロでない場合だけ含める MUST。トレース情報を自前で生成・外部へ伝播してはならない MUST。

#### Scenario: エラー応答のリクエスト ID がログと一致する

- **WHEN** リクエストが 500 エラーになる
- **THEN** エラー応答の `requestId`、`X-Request-Id` ヘッダ、そのリクエストのエラーログの `requestId` がすべて一致する

#### Scenario: クライアントがリクエスト ID を指定する

- **WHEN** リクエストに `X-Request-Id: fixed` を付けて API を呼ぶ
- **THEN** レスポンスの `X-Request-Id` はクライアント指定値ではなく Worker が発番した値になる

### Requirement: 構造化ログ

Worker のログは `console.<level>` にオブジェクトを直接渡して出力し（1 オブジェクト 1 イベント）、`timestamp`（RFC 3339 UTC）、`level`、`event`、`message`、`requestId`、`service`、`version`、`env` を必須とする MUST。`level` と console メソッドを一致させ、通常リクエストは info、4xx は warn、5xx だけを error とする MUST。

#### Scenario: 4xx を返す

- **WHEN** バリデーションエラーで 400 を返す
- **THEN** warn レベルの構造化ログが出力され、error レベルのログは出力されない

#### Scenario: 5xx を返す

- **WHEN** 想定外の例外で 500 を返す
- **THEN** error レベルの構造化ログが 1 回出力され、`requestId` と `error.stack` を含む

### Requirement: 操作の監査ログ

記事の Publish、ロールバック、削除、メディアの変更、API トークンの発行・失効などの管理操作は、`event: "audit"` の構造化ログとして操作主体、操作種別、対象、結果を記録する MUST。操作主体には Access JWT の `sub` または API トークン名だけを使う MUST。

#### Scenario: 記事を Publish する

- **WHEN** 利用者が記事を Publish する
- **THEN** `event: "audit"` のログが info レベルで出力され、`actorType`、`actorId`、`action`、`targetType`、`targetId`、`result` が含まれる

### Requirement: ログの許可リストと秘匿情報の非出力

ログに含めるフィールドは共通必須（`timestamp`・`level`・`event`・`message`・`requestId`・`service`・`version`・`env`）と条件付き許可（`traceId`・`spanId`、`audit` の `actorType`・`actorId`・`action`・`targetType`・`targetId`・`result`、`http_request` の `method`・`path`・`status`・`durationMs`）に限る MUST。Authorization ヘッダ、Cookie、Access JWT、セッション、API トークン、ビルドトークン、リクエストボディ、レスポンスボディ、クエリ文字列、IP アドレス、User-Agent、メールアドレス、環境変数やバインディングの内容をログやエラー応答に出力してはならない MUST。

#### Scenario: 認証情報を付けたリクエストでエラーになる

- **WHEN** `Authorization: Bearer sentinel-secret` と `Cookie: session=sentinel-cookie` と秘密の JWT を付けて 500 エラーを発生させる
- **THEN** 出力されたすべてのログの内容に `sentinel-secret`、`sentinel-cookie`、JWT の値が含まれない

### Requirement: Workers Observability の設定

Worker は Workers Logs、trace、source map のアップロード、クエリ文字列の自動リダクション、Issues を有効にする MUST。本番ログはエラーを取りこぼさないサンプリング率とし、trace context を自前で生成または外部へ伝播しない MUST。

#### Scenario: 本番の Worker を設定する

- **WHEN** Worker の設定をデプロイする
- **THEN** ログと Issues が有効で、クエリ文字列の自動リダクションと source map アップロードが有効になっている
