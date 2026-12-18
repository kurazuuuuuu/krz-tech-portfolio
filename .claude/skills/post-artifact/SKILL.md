---
name: post-artifact
description: artifacts.krz-tech.net に記事・HTML作品を投稿する。CMS の API で下書きを作り、ダッシュボードのプレビューで確認し、OKが出たら Publish する。「記事書きたい」「投稿したい」「artifactsに載せて」「これ公開したい」と言われたとき、既存の投稿を直すときに使う。
---

# artifacts に投稿する

くらずさんと相談しながら1件仕上げ、OKが出たら CMS で Publish する。スマホやクラウドセッションからの利用を想定する。会話は日本語で、気軽な調子でよい。

## 守ること

- **OKが出るまで Publish しない。** 下書きは非公開だが、Publish するとデプロイが走って本番公開される。
- **書き手を偽らない。** 本文や作品を Claude が書いたら `author: ai`、くらずさんが書いたものを体裁だけ直したなら `author: human` にする。
- **体験や感想を創作しない。** 聞いていない出来事・数値・意見は書かず、足りなければ聞く。技術的な事実は一次情報で確かめる。
- 雑に投稿する場所なので、頼まれない限り長くしたり整えすぎたりしない。メモならメモのまま出す。
- 記事の正本は CMS（D1/R2）にある。`content/artifacts/` にファイルを置いたり PR を作ったりしない。
- **単体ビューア種別（画像・PDF・動画・音声・コード・フォルダの単体エントリ）は CMS の対象外。** 記事は Markdown と HTML のみ投稿できる。

## 1. 相談する

渡された材料を先に読み、足りないことだけ聞く。質問は一度に1〜2個。材料が十分なら、聞かずに下書きへ進む。

決めたいのは、何を伝えるか、形式（Markdown 記事・HTML 作品）、URL になる英小文字・数字・ハイフンの短い名前（slug）。形式と名前は提案して、違えば直してもらう。

## 2. CMS に下書きを作る

`api.krz-tech.net` の REST API に write スコープの API トークン（`KRZ_API_TOKEN`。dashboard の Settings で発行）でアクセスする。`KRZ_API_ORIGIN` は既定で `https://api.krz-tech.net`。

- 本文の日付は日本時間の今日（`TZ=Asia/Tokyo date +%F`）、`date` は `YYYY-MM-DD`
- 形式は `format: "markdown"` か `"html"`
- Markdown は先頭の `# 見出し` がタイトルになる（`title` カラムと合わせる）。タグは必要なときだけ足し、既存のタグを優先する
- 公開済みの記事を直したときは `updated` に直した日を入れる（公開日より前は不可。省略すると本文が変わったとき日本時間の当日が入る）
- 一覧の上に固定したい記事は `pinned: true`（くらずさんに頼まれたときだけ）
- HTML 作品は1ファイルで完結させる。タイトル・説明・書き手・タグは API が本文の `<title>` / `<meta name="description">` / `<meta name="artifacts-author">` / `<meta name="keywords">` と同期する
- 画像は先に `POST /api/v1/media` へ base64 でアップロードし、本文から `![説明](filename.webp)` または `<img src="filename.webp">` で参照する（PNG・JPEG・GIF・WebP・AVIF の 5 MB まで、SVG は不可）。R2 は非公開で、ビルド時に記事の URL 配下へ配置される

```sh
# 下書きを作る
curl -fsS -X POST "$KRZ_API_ORIGIN/api/v1/posts" \
  -H "Authorization: Bearer $KRZ_API_TOKEN" -H "Content-Type: application/json" \
  -d '{
    "title": "記事のタイトル",
    "slug": "my-article",
    "date": "2026-12-18",
    "format": "markdown",
    "author": "ai",
    "tags": ["メモ"],
    "markdown": "# 記事のタイトル\n\n本文\n"
  }'
```

返った `id` と `updated_at` を控える。画像を足すときは `POST /api/v1/media` のあと、`GET /api/v1/posts/<id>` で最新の `updated_at` を得てから下書きを更新する。

```sh
# 下書きを更新する（base_updated_at は必須。古いと 409 conflict になる）
curl -fsS -X PUT "$KRZ_API_ORIGIN/api/v1/posts/<id>/draft" \
  -H "Authorization: Bearer $KRZ_API_TOKEN" -H "Content-Type: application/json" \
  -d '{"base_updated_at": "<updated_at>", "markdown": "...", "updated": "2026-12-18"}'
```

受け取った写真には位置情報が入っていることがある。**元ファイルをアップロードせず**、必ず変換して位置情報を落としてから送る。

```sh
node -e 'require("sharp")(process.argv[1]).autoOrient().resize({width:1600,height:1600,fit:"inside",withoutEnlargement:true}).webp({quality:82}).toFile(process.argv[2])' 入力 出力.webp
```

変換後の画像は自分の目で見て、写り込み（顔、住所、通知、トークン）を確かめる。気になるものがあれば、載せる前に聞く。`alt` も書く。画像を作ったり選んだりするときは、会話に画像を出して選んでもらう。

## 3. プレビューを見せる

ダッシュボードの記事エディタ（`https://dashboard.krz-tech.net/articles/<id>`）で Write / Preview / Split を切り替えて確認できる。くらずさんに URL を渡し、必要ならスクリーンショットや要点を短く添える。プレビューは本番と同じレンダラー（Shiki / Mermaid を含む）で描画される。

リンクと一緒に、タイトル、書き手（AI / Human）、公開予定の URL（`https://artifacts.krz-tech.net/<slug>/`）、迷った点だけを短く伝える。

## 4. 確認が取れるまで直す

感想をもらって直し、下書きを更新して再度プレビューを見せる。「いいね」だけで公開の意思が曖昧なら、「これで Publish していい？」と聞く。

## 5. Publish する

公開の OK が出たら Publish する（確認なしで勝手に Publish しない）。

```sh
curl -fsS -X POST "$KRZ_API_ORIGIN/api/v1/posts/<id>/publish" \
  -H "Authorization: Bearer $KRZ_API_TOKEN"
```

Publish すると公開イベント（`seq`）が採番され、GitHub Actions のデプロイが起動する。ビルド・GHCR push・ArgoCD の同期を経て数分で公開される。進捗は dashboard の Builds で確認できる。

最後に公開 URL と、反映まで数分かかることを伝える。公開後に内容を戻したいときは `GET /api/v1/posts/<id>/revisions` でリビジョンを確認し、`POST /api/v1/posts/<id>/rollback` に `revision_id` を渡す。下書きの削除・公開記事の非公開は `DELETE /api/v1/posts/<id>`。
