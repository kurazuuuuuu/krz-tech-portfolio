# Spec Delta

## Purpose

`artifacts.krz-tech.net` の記事ブロックと `krz-tech.net` のセクションの閲覧をカジュアルに記録し、管理画面のヒートマップで見られるようにする。

## ADDED Requirements

### Requirement: 記事ブロックの計測

`artifacts.krz-tech.net` の計測対象は Markdown 記事と HTML 記事のページとし、計測単位は Markdown 記事では `.prose` のトップレベルブロック、HTML 記事では `<main>` 直下の `<section>`（存在しなければ `<main>` の直下子要素）とする MUST。ビルド時に各単位へ計測用属性（識別子・ラベル・種別・文字数）を付与する MUST。コードブロックや Mermaid の置換後も計測対象の要素が欠けないようにする MUST。一覧ページと 404 は計測対象外とする MUST。

#### Scenario: 記事を表示してページを離れる

- **WHEN** 読者が記事を開き、複数のブロックを画面内に表示してページを離れる
- **THEN** 画面内に入った各ブロックの到達と表示時間が計測データとして送信される

#### Scenario: コードブロックを含む記事を表示する

- **WHEN** コードブロックや Mermaid 図を含む記事を読者が表示する
- **THEN** 置換後も各ブロックの計測が継続され、欠落や重複計測が起きない

#### Scenario: HTML 記事を表示する

- **WHEN** 読者が HTML 記事（`gear-list`）を表示する
- **THEN** ビルド時に `<main>` 直下の各 `<section>` へ計測属性が付与され、`aria-label` がラベルとして Markdown 記事と同じ形式で送信される

### Requirement: krz-tech.net のセクション計測

`krz-tech.net` の単一ページは Hero、Profile、Skills、Works、Topa'z、Contact の各セクションを計測単位とする MUST。Vue の描画完了後に計測を開始し、セクションごとの到達と表示時間を記録する MUST。計測スクリプトは `artifacts` と共有するモジュールから `src/` へ import してバンドルする MUST。計測は閲覧解析とヒートマップ表示だけに使い、`krz-tech.net` の内容を CMS で編集する機能は提供しない MUST。

#### Scenario: トップページを閲覧する

- **WHEN** 読者が `krz-tech.net` を開いて複数のセクションを表示する
- **THEN** 各セクションの到達と表示時間が他の閲覧データと同じ形式で記録される

#### Scenario: Vue の描画前に計測を開始しない

- **WHEN** ページの初回描画前にセクションの計測初期化が走らない
- **THEN** Vue のマウント完了後にのみ計測が開始され、存在しない要素への計測は発生しない

### Requirement: 計測の粒度とブロック識別子

計測はブロックまたはセクションの到達フラグと画面表示時間を保存する MUST。`block_id` は種別・見出しパス（HTML 記事はセクションラベル）・同種の出現順・短いコンテンツハッシュから生成し、同じ公開リビジョン内の計測と表示で一致する MUST（記事編集で内容や順序が変わると一部の ID が変わり、過去のデータが一致しなくなることは許容する）。同じ `visit_id` と `block_id` の再送は upsert し、`reached` は OR、`visible_ms` は最大値で記録する MUST。`visits` への記録は `visit_id` をキーに冪等で行う MUST。

#### Scenario: 途中までしか読まない

- **WHEN** 読者が記事の前半だけ表示してページを離れる
- **THEN** 表示したブロックだけが到達済みとして記録され、表示しなかったブロックは未到達として扱える

#### Scenario: 同じ計測データを再送する

- **WHEN** 同じ visit の同じブロックの計測データが複数回届く
- **THEN** 行は増えず、到達フラグは一度立つと維持され、表示時間は最大値が保存される

### Requirement: 表示状態に応じた時間計測

計測はタブが非表示の間は表示時間を加算せず、一定間隔と `pagehide` で未送信分をまとめて送信する MUST。bfcache から復帰した場合は計測を再初期化し、同じページ表示で二重に送信しない MUST。

#### Scenario: タブを非表示にしてから戻る

- **WHEN** 読者が記事を表示したまま別タブへ切り替え、しばらく後に戻る
- **THEN** 非表示だった時間は表示時間に加算されない

#### Scenario: bfcache から復帰する

- **WHEN** 読者が戻る操作で bfcache からページが復帰する
- **THEN** 計測が再初期化され、復帰前の計測データが重複して送信されない

### Requirement: プライバシー

計測は Cookie・IP アドレス・User-Agent を保存してはならない MUST。保存するのはランダムな訪問識別子、サイト種別、ページ、端末種別、ブロックの到達と表示時間、`content_hash` だけとする MUST。IP はレート制限のキーとして一時的にのみ処理し、永続化してはならない MUST。

#### Scenario: 計測リクエストを保存する

- **WHEN** 計測データを受信して D1 に保存する
- **THEN** 保存レコードには IP アドレス、User-Agent、Cookie の値が含まれず、未知の訪問ごとに新しいランダム識別子が使われる

### Requirement: ingest の受信境界

計測データは `ingest.krz-tech.net` の専用 Worker の POST `/api/read` だけで受け付け、Cloudflare Access を要求しない MUST。`Origin` が `https://artifacts.krz-tech.net` または `https://krz-tech.net` と完全一致し、かつ `site` がその Origin と整合する場合だけ受理する MUST。成功時は 204 を返す MUST。

#### Scenario: 許可された Origin から送信する

- **WHEN** `https://artifacts.krz-tech.net` のページから `site=artifacts` の計測を POST する
- **THEN** データが保存され、204 が返る

#### Scenario: Origin とサイトが一致しない

- **WHEN** `https://artifacts.krz-tech.net` から `site=portfolio` の計測を POST する
- **THEN** リクエストは 403 の Problem Details で拒否され、データは保存されない

#### Scenario: 許可されない Origin から送信する

- **WHEN** 許可リストにない Origin から計測を POST する
- **THEN** リクエストは 403 の Problem Details で拒否される

### Requirement: 送信形式と CORS 応答

ブラウザからの計測送信は `text/plain` の JSON を送ることで CORS プリフライトを発生させず、送信に失敗した場合は `fetch(..., { keepalive: true })` へフォールバックする MUST。ingest は許可 Origin のリクエストに対して成功・エラーの両方で `Access-Control-Allow-Origin` と `Vary: Origin` を返し、`OPTIONS /api/read` にプリフライト応答を返す MUST。

#### Scenario: sendBeacon が失敗して fetch にフォールバックする

- **WHEN** `sendBeacon` が失敗し、許可された Origin のページから `fetch` で計測を送る
- **THEN** リクエストに `Access-Control-Allow-Origin` が付いた応答が返り、計測データが保存される

### Requirement: 入力検証とレート制限

ingest は本文サイズ、ブロック数、サイト種別、ページとブロック識別子の形式を検証し、上限超過を 413 または 400 で拒否する MUST。リクエストは Cloudflare Workers Rate Limiting バインディングで制限し、上限超過時は 429 と `Retry-After` を返す MUST。

#### Scenario: 巨大な本文を送る

- **WHEN** 上限を超えるサイズの計測データを POST する
- **THEN** リクエストは 413 で拒否され、保存されない

#### Scenario: 短時間に大量送信する

- **WHEN** 同じ送信元から短時間に上限を超える回数の計測を POST する
- **THEN** リクエストは 429 で拒否され、`Retry-After` が返る

### Requirement: ヒートマップ表示

管理画面はサイト切替（All / artifacts / krz-tech.net）を持ち、記事またはページごとにブロック・セクション順のヒートマップを表示する MUST。ヒートマップは現在の公開リビジョンのブロック ID と一致するデータだけを集計し、一致しない旧 ID は除外する MUST。ブロックまたはセクションごとの到達率と表示時間を既存の緑の濃淡 `--p0`〜`--p9` で表す MUST。

#### Scenario: artifacts の記事ヒートマップを見る

- **WHEN** 利用者が記事を選んでヒートマップを開く
- **THEN** 現在の公開リビジョンのブロックが順番に並び、到達率と表示時間に応じた緑の濃淡で表示される

#### Scenario: krz-tech.net のヒートマップを見る

- **WHEN** サイト切替で krz-tech.net を選ぶ
- **THEN** Hero から Contact までの各セクションが順番に並び、到達率と表示時間に応じた濃淡で表示される

#### Scenario: 公開リビジョンから消えたブロックのデータがある

- **WHEN** 記事の編集でブロックが削除された後にヒートマップを開く
- **THEN** 存在しない旧ブロック ID は表示されず、現在のブロックだけが集計対象になる
