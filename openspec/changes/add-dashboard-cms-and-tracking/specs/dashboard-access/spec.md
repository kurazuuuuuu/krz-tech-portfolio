# Spec Delta

## Purpose

管理画面と管理 API を Cloudflare Access と Worker 側の WebAuthn パスキーで二層に保護し、未認証のアクセスや別ホスト・別主体からの迂回を防ぐ。

## ADDED Requirements

### Requirement: Cloudflare Access JWT の検証

dashboard ホストのリクエストは `Cf-Access-Jwt-Assertion` をチームの JWKS で署名、`iss`、`aud`、`exp`、`nbf`、`kid` まで検証する MUST。トークンがない、期限切れ、署名不一致、JWKS の `kid` 不一致で検証に失敗したリクエストは 401 を返す MUST。JWKS はキャッシュし、未知の `kid` では再取得する MUST。

#### Scenario: 有効な Access トークンでアクセスする

- **WHEN** 有効な Access JWT を付けてリクエストする
- **THEN** 検証を通過し、検証済みの `sub` が得られる

#### Scenario: 期限切れの Access トークンでアクセスする

- **WHEN** 期限切れまたは署名の合わない Access JWT を付けて管理 API を呼ぶ
- **THEN** リクエストは 401 の Problem Details で拒否される

### Requirement: 管理 API の二層認証とセッションの主体束縛

認証 API を除く管理 API と管理画面は、有効な Access JWT と有効なパスキーセッションの両方を要求する MUST。セッションは作成時の Access JWT の `sub` に束縛され、リクエストの Access JWT の `sub` と一致しない場合は 401 `session_required` で拒否する MUST。Access JWT だけ、またはセッションだけでは管理 API を操作できない MUST。

#### Scenario: Access は有効だがセッションがない

- **WHEN** 有効な Access JWT を付けるがパスキーセッションの Cookie なしで管理 API を呼ぶ
- **THEN** リクエストは 401 `session_required` で拒否される

#### Scenario: 別の sub のセッションを使う

- **WHEN** ある Access `sub` で作られたセッション Cookie を別の `sub` の Access JWT と一緒に管理 API へ送る
- **THEN** リクエストは 401 `session_required` で拒否される

### Requirement: 初回セットアップとパスキー登録

最初のパスキー登録は `DASH_SETUP_TOKEN` を定数時間比較で照合できたリクエストだけが実行できる MUST。登録後は設定トークンを無効化・ローテーションできる MUST。チャレンジは短い有効期限を持ち、一度しか使えず、登録・ログインの試行はレート制限される MUST。複数パスキーの登録と紛失時の再登録手順を提供する MUST。

#### Scenario: 設定トークンなしで初回登録する

- **WHEN** 正しい設定トークンを付けずに最初のパスキーを登録しようとする
- **THEN** 登録は拒否され、パスキーは作成されない

#### Scenario: 使用済みチャレンジでログインする

- **WHEN** すでに使用したチャレンジ、または期限切れのチャレンジでログインしようとする
- **THEN** 認証は失敗し、セッションは作成されない

### Requirement: RP ID とオリジンの固定

WebAuthn の RP ID は `dashboard.krz-tech.net`、想定オリジンは `https://dashboard.krz-tech.net` に固定する MUST。リクエストの Host ヘッダから RP ID やオリジンを組み立ててはならない MUST。

#### Scenario: 別ホスト名でパスキー認証を試みる

- **WHEN** 別のホスト名でパスキー登録またはログインの検証を要求する
- **THEN** 想定オリジンと一致しないため認証は失敗する

### Requirement: パスキーセッション

ログイン成功後は推測できないセッショントークンを `__Host-krz_session` Cookie（Secure、HttpOnly、Path=/、Domain なし、SameSite=Lax、Max-Age 7 日）で発行する MUST。D1 にはトークンのハッシュだけを保存し、期限切れ・ログアウト済み・全失効済みのセッションを無効として扱う MUST。全セッションの失効操作を提供する MUST。

#### Scenario: ログアウト後にセッションを使う

- **WHEN** ログアウトした後に以前のセッション Cookie で管理 API を呼ぶ
- **THEN** リクエストは 401 で拒否される

#### Scenario: セッション Cookie の属性を確認する

- **WHEN** ログイン成功時のレスポンス Cookie を確認する
- **THEN** Cookie は `__Host-` 接頭辞、Secure、HttpOnly、Path=/、SameSite=Lax、Max-Age を持ち Domain 属性を持たない

### Requirement: 状態変更リクエストの Origin 保護

状態を変更する管理 API と認証 API（チャレンジ発行・登録・ログイン・ログアウト）は `Origin` が `https://dashboard.krz-tech.net` と完全一致することを要求する MUST。不一致または欠落したリクエストは 403 で拒否する MUST。

#### Scenario: 許可されない Origin から変更を要求する

- **WHEN** `Origin` が dashboard と異なるリクエストで記事を保存しようとする
- **THEN** リクエストは 403 で拒否され、記事は変更されない

#### Scenario: Origin なしでログインを要求する

- **WHEN** `Origin` ヘッダなしでパスキーのログイン検証を要求する
- **THEN** リクエストは 403 で拒否され、セッションは作成されない

### Requirement: 管理画面のセキュリティヘッダ

dashboard のレスポンスは `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、CSP、`frame-ancestors` 等のセキュリティヘッダを付ける MUST。

#### Scenario: 管理画面のレスポンスヘッダを確認する

- **WHEN** 管理画面または管理 API のレスポンスを受け取る
- **THEN** `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、CSP が付いている

### Requirement: ホストと公開経路の制限

dashboard ドメインでも api ホストでもない Host へのリクエストと、無効化した workers.dev・Preview URL からの管理 API・管理画面への到達は拒否する MUST。未知の Host へのリクエストは 404 または 403 で拒否する MUST。

#### Scenario: workers.dev の URL で管理 API を呼ぶ

- **WHEN** Worker の workers.dev URL に管理 API のパスをリクエストする
- **THEN** リクエストは拒否され、管理機能は提供されない

#### Scenario: 未知の Host でリクエストする

- **WHEN** dashboard でも api でもない Host にリクエストを送る
- **THEN** リクエストは拒否される
