# Spec Delta

## Purpose

CMS で公開された内容を GitHub Actions と GHCR を経由して安全に本番の nginx 配信へ届け、古い実行による追い越しを防ぎ、ビルド状態を追跡できるようにする。

## ADDED Requirements

### Requirement: Publish からデプロイを起動する

Publish・ロールバック・削除は公開スナップショットの更新と同時に単調増加する公開番号 `seq` を記録し、GitHub Actions の `deploy.yml` をその `seq` 付きで `workflow_dispatch` する MUST。起動に使う認証情報は Worker のシークレットに置き、クライアントへ返してはならない MUST。

#### Scenario: 記事を Publish するとデプロイが起動する

- **WHEN** 利用者が記事を Publish する
- **THEN** 新しい `seq` が採番され、デプロイワークフローがその番号を指定して起動される

#### Scenario: デプロイ起動用の認証情報が漏れない

- **WHEN** クライアントが Publish のレスポンスや管理 API のレスポンスを受け取る
- **THEN** GitHub 起動用のトークンやシークレットはレスポンスに含まれない

### Requirement: スナップショットの再現性

ビルド用 API は指定した `seq` までの `publish_events` を昇順に畳み込んで、その時点で公開されていた全記事のリビジョン（各リビジョンの slug を含む）と参照メディアを決定的に再構成して返す MUST。後続の Publish やロールバックがあっても、過去の `seq` を指定した取得結果は変わってはならない MUST。`seq` 省略時は最新のスナップショットと確定した `seq` を返す MUST。

#### Scenario: seq=2 の取得中に seq=3 が公開される

- **WHEN** ビルド用 API が `seq=2` のスナップショットを返した後に別の記事が Publish される
- **THEN** 次に `seq=2` を取得しても seq=2 時点の内容だけが返り、seq=3 の内容は含まれない

#### Scenario: 削除後の seq を取得する

- **WHEN** 記事の削除後にその削除イベントより前の seq を指定して取得する
- **THEN** 削除前のスナップショットにはその記事が含まれ、削除後の seq には含まれない

#### Scenario: 最新のスナップショットを取得する

- **WHEN** `seq` を省略してビルド用 API を呼ぶ
- **THEN** 現在の最新スナップショットと対応する `seq` が返る

### Requirement: ビルド用 API の認証と返却範囲

ビルド用スナップショット API は `BUILD_TOKEN` の Bearer 認証を要求し、エージェント API からは利用できない MUST。返却するのは公開済みリビジョンと参照メディアのメタデータ・ダウンロード URL だけで、下書きリビジョンや未参照メディアを含めてはならない MUST。

#### Scenario: ビルドトークンなしで取得する

- **WHEN** ビルド用 API をトークンなし、または誤ったトークンで呼ぶ
- **THEN** リクエストは 401 で拒否される

#### Scenario: 下書きを含むデータを取得しようとする

- **WHEN** ビルド用 API に正しいビルドトークンでスナップショットを要求する
- **THEN** 返却内容には公開済みリビジョンとその参照メディアだけが含まれ、下書きは含まれない

### Requirement: メディアの受け渡しと配置

ビルド用スナップショットは参照メディアの ID・ファイル名・Content-Type・サイズ・ハッシュ・認証付きダウンロード URL を含める MUST。デプロイは認証付きでメディアを取得し、既存サイトと同じ `/<slug>/<filename>` のパスへ配置する MUST。R2 の非公開性を崩してはならない MUST。

#### Scenario: 記事の画像を含めてビルドする

- **WHEN** 画像を参照する公開記事をデプロイがビルドする
- **THEN** 画像が既存と同じ URL パスに配置され、公開ページから参照できる

#### Scenario: 参照されないメディアを取得しようとする

- **WHEN** スナップショットに含まれないメディア ID でダウンロード API を呼ぶ
- **THEN** リクエストは 404 で拒否される

### Requirement: ビルド状態の報告

`deploy.yml` はジョブの開始・成功・失敗・キャンセルをコールバック API（`POST /api/build/events/:seq/status`、`BUILD_CALLBACK_TOKEN` 認証）で Worker に報告する MUST。`BUILD_CALLBACK_TOKEN` は状態報告以外に使えてはならない MUST。Worker は `publish_events.build_status` を `pending` / `running` / `success` / `failure` / `cancelled` の間で遷移させる MUST。

#### Scenario: デプロイが成功する

- **WHEN** `deploy.yml` が完了してコールバック API に success を報告する
- **THEN** 対象 `publish_events` の `build_status` が success になる

#### Scenario: ビルド状態 API を別用途に使う

- **WHEN** `BUILD_CALLBACK_TOKEN` で記事の更新 API を呼ぶ
- **THEN** リクエストは 401 で拒否される

### Requirement: ビルドと配信内容の互換性

デプロイは公開スナップショットから既存の静的サイトと同じ出力を生成し、`krz-tech.net` と `artifacts.krz-tech.net` は引き続き nginx で配信される MUST。Markdown ネゴシエーション、末尾スラッシュの 301、`Vary` / `Link` ヘッダ、MIME、既存の画像ファイルの配信挙動はリダイレクト用の生成 map の追加を除いて移行前と同等でなければならない MUST。

#### Scenario: 公開後に既存 URL が同じ挙動で配信される

- **WHEN** 記事を Publish してデプロイが完了した後に既存の記事 URL と `Accept: text/markdown` を付けたリクエストを行う
- **THEN** 移行前と同じステータス、Content-Type、ヘッダ、本文が返る

#### Scenario: リダイレクト対象以外の挙動が変わらない

- **WHEN** リダイレクトが登録されていない既存 URL にアクセスする
- **THEN** 301 は発生せず、移行前と同じ応答が返る

### Requirement: 最新だけを反映する実行制御

CI は同一の ref（ブランチまたは PR）ごとのグループで古い実行をキャンセルし最新だけを実行する MUST。main の CI と PR の CI は互いにキャンセルしてはならない MUST。デプロイは `deploy-production` グループで古い実行をキャンセルし、イメージを push する前に指定 `seq` が最新であることを確認して古ければ中断する MUST。release はその時点の最新スナップショットと確定した `seq` を使って同じ経路を通る MUST。

#### Scenario: main に連続で push する

- **WHEN** main に続けて 2 つのコミットが push される
- **THEN** 先の CI 実行はキャンセルされ、後のコミットの CI だけが完了する

#### Scenario: PR を更新する

- **WHEN** ある PR に新しいコミットが push される
- **THEN** その PR の先の CI はキャンセルされ、main の CI はキャンセルされない

#### Scenario: 古い seq のデプロイが後から到着する

- **WHEN** seq 2 のデプロイ起動後に古い seq 1 のジョブがイメージ push の直前まで進む
- **THEN** seq 1 は最新でないため、`:main` を更新せず中断する

#### Scenario: 連続して Publish する

- **WHEN** 短時間に続けて 2 回 Publish する
- **THEN** 先のデプロイ実行はキャンセルされ、後の公開内容だけがイメージになり反映される

### Requirement: GHCR イメージと ArgoCD の更新

デプロイは不変なコミット指定タグ `:<sha>` を先に、`:main` タグを最後に GHCR へ push する MUST（release 時は `:v...` も push する）。ArgoCD ImageUpdater は `:main` の digest を監視し、`latest` を無視し、`infra/k8s-manifests/prod/kustomization.yaml` に digest を書き戻す MUST。`kustomization.yaml` は `newTag: latest` を持たない MUST。ArgoCD はその git 変更を自動 sync して Deployment を更新する MUST。

#### Scenario: 新しいイメージがデプロイされる

- **WHEN** デプロイが GHCR の `:main` を更新する
- **THEN** ImageUpdater が新しい digest を kustomization に書き戻し、ArgoCD が更新されたイメージで Deployment を同期する

#### Scenario: digest を戻してロールバックする

- **WHEN** 運用者が kustomization の digest を以前のイメージの値に戻す
- **THEN** ArgoCD が以前のイメージで Deployment を同期する

### Requirement: CI のコスト削減

リポジトリは pre-commit でステージ済みファイルの整形と lint、pre-push でチェック・テスト・OpenAPI 差分確認・lockfile の凍結確認を実行する MUST。CI は常に起動して必須チェックを完了させ、変更判定ジョブでマニフェストのみまたはドキュメントのみの変更を検出した場合は重いビルド・テストジョブをスキップする MUST。pnpm・Vite・Docker BuildKit のキャッシュを再利用し、本番シークレットは `production` environment を必要とするジョブだけに渡す MUST。

#### Scenario: Image Updater の書き戻しコミットで重いジョブが走らない

- **WHEN** Image Updater が `infra/k8s-manifests/prod/kustomization.yaml` だけを変更するコミットを push する
- **THEN** CI ワークフローは起動して必須チェックを成功で完了させ、重いビルド・テストジョブはスキップされ、デプロイも起動しない

#### Scenario: ドキュメントだけを変更する

- **WHEN** `openspec/**` などのドキュメントだけを変更するコミットを push する
- **THEN** CI の変更判定ジョブが重いジョブのスキップを判断し、必須チェックは成功扱いになる

#### Scenario: pull request から本番シークレットに触れる

- **WHEN** pull request のチェックワークフローを実行する
- **THEN** 本番環境のシークレットは参照できず、チェックに必要な権限だけが与えられる
