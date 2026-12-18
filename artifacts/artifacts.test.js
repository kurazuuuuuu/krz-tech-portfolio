import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { matches, readFilter, writeFilter } from "./client/filter.js";
import { categorize, parseEntryName } from "./entries.js";
import { injectAtHeadStart, parseBackOffset, readHtmlMetadata } from "./html.js";
import { absolutizeLinks } from "./markdownSource.js";
import { renderCode, renderMarkdown } from "./markdown.js";
import { generateSite } from "./site.js";
import { loadTypesetter } from "./typeset.js";
import { tableOfContents } from "./templates.js";

const MD_HUMAN = "---\nauthor: human\n---\n";
const HTML_HUMAN = '<meta name="artifacts-author" content="human">';

describe("parseEntryName", () => {
  it("日付とslugを取り出す", () => {
    expect(parseEntryName("2026-12-07-a-b.md")).toEqual({ date: "2026-12-07", slug: "a-b" });
  });
  it("フォルダ名のドットを拡張子とみなさない", () => {
    expect(parseEntryName("2026-12-07-v1.2", true).slug).toBe("v1.2");
  });
  it.each(["memo.md", "2026-13-01-a.md", "2026-02-30-a.md"])("%s を拒否する", (name) => {
    expect(() => parseEntryName(name)).toThrow(name);
  });
});

describe("categorize", () => {
  it.each([
    ["a.PNG", "", "image"],
    ["a.py", "print(1)", "code"],
    ["Makefile", "all:", "code"],
    ["a.zip", "PK\0", "file"],
  ])("%s", (name, content, expected) => {
    expect(categorize(name, Buffer.from(content))).toBe(expected);
  });
});

describe("markdown", () => {
  it("見出し・概要・タグを読む", async () => {
    const page = await renderMarkdown(
      "---\ntags: [k8s, メモ]\ndraft: true\n---\n# 題\n\n![](a.png)\n\n本文\n\n## 同じ\n\n## 同じ\n",
    );
    expect(page).toMatchObject({
      title: "題",
      excerpt: "本文",
      image: "a.png",
      tags: ["k8s", "メモ"],
      draft: true,
    });
    expect(page.headings.map(({ id }) => id)).toEqual(["同じ", "同じ-2"]);
    expect(page.html).not.toContain("<h1");
  });
  it("空のfrontmatterで本文を消さない", async () => {
    const page = await renderMarkdown("---\n---\n# T\n\nbody\n\n---\n\nmore");
    expect(page).toMatchObject({ title: "T", excerpt: "body" });
  });
  it("未知の言語とバッククォートを含むコードを壊さない", async () => {
    const html = await renderCode("````\n# x\n````", "unknownlang");
    expect(html.match(/<pre/g)).toHaveLength(1);
    expect(html).not.toContain("<h1");
  });
});

it("目次を見出しの深さどおりに入れ子にする", () => {
  const levels = [3, 2, 4, 3, 2].map((level, index) => ({ level, id: `${index}`, text: "x" }));
  const shape = tableOfContents(levels)
    .replace(/<a href="#(\d)">x<\/a>/g, "$1")
    .replace(/<\/?nav[^>]*>|<p>.*?<\/p>/g, "");
  expect(shape).toBe("<ul><li>0</li><li>1<ul><li>2</li><li>3</li></ul></li><li>4</li></ul>");
});

it.each([
  ["<!doctype html><html><HEAD lang=ja><title>", "<!doctype html><html><HEAD lang=ja>@<title>"],
  ["<!doctype html><header>x", "<!doctype html>@<header>x"],
  ["<p>x", "@<p>x"],
  ["<!-- <head> --><!doctype html>\n<title>", "<!-- <head> --><!doctype html>@\n<title>"],
  ['<!doctype html><script>x="<head>"</script>', '<!doctype html>@<script>x="<head>"</script>'],
])("遷移の指定を先頭に入れる: %s", (html, expected) => {
  expect(injectAtHeadStart(html, "@")).toBe(expected);
});

it.each([
  [undefined, { x: 0, y: 0 }],
  ["0 80", { x: 0, y: 80 }],
  ["-40px, 12.5px", { x: -40, y: 12.5 }],
  ["999 -999", { x: 200, y: -200 }],
  ["abc", { x: 0, y: 0 }],
])("戻るボタンのオフセット: %s", (text, expected) => {
  expect(parseBackOffset(text)).toEqual(expected);
});

it("HTMLのメタ情報を属性の順序によらず読む", () => {
  expect(
    readHtmlMetadata(
      `<title>A &amp; B</title><meta content="x > y" name='description'><meta name="keywords" content="a, b"><meta name="artifacts" content="no-back">`,
    ),
  ).toMatchObject({ title: "A & B", excerpt: "x > y", tags: ["a", "b"], backButton: false });
});

describe("filter", () => {
  const entry = { kind: "md", author: "ai", tags: ["k8s"], text: "Ｋubernetes でハマった" };
  it.each([
    [{ q: "", kind: "", tag: "" }, true],
    [{ q: "kubernetes ハマ", kind: "md", tag: "k8s" }, true],
    [{ q: "kubernetes 無い", kind: "", tag: "" }, false],
    [{ q: "", kind: "html", tag: "" }, false],
    [{ q: "", author: "ai" }, true],
    [{ q: "", author: "human" }, false],
    [{ q: "", kind: "", tag: "x" }, false],
  ])("%o", (filter, expected) => expect(matches(entry, filter)).toBe(expected));
  it("URLと往復できる", () => {
    const filter = { q: "a b&c", kind: "md", author: "ai", tag: "メモ" };
    expect(readFilter(writeFilter(filter))).toEqual(filter);
  });
});

it("シェア画像の文字を全部描く", async () => {
  const typesetter = await loadTypesetter(process.cwd());
  expect(typesetter.dots("A")).toHaveLength(16);
  const draw = (value) => typesetter.textPath(value, { x: 0, y: 0, size: 68, fill: "#000" });
  const glyphs = [..."k8sで模様"].map((char) => draw(char).match(/M/g).length);
  const total = glyphs.reduce((sum, count) => sum + count, 0);
  expect(draw("k8sで模様").match(/M/g)).toHaveLength(total);
  expect(draw("k8sで模様")).not.toMatch(/NaN|undefined/);
  const { lines } = typesetter.fit("長い題名、".repeat(50), {
    steps: [{ size: 50, maxLines: 3 }],
    width: 500,
  });
  expect(lines).toHaveLength(3);
  expect(lines.at(-1).endsWith("…")).toBe(true);
  expect(typesetter.supported("Vue → React ①★※髙🎉 a～b")).toBe("Vue → React ①★※髙 a〜b");
  expect(draw("→★髙")).not.toBe(draw("🎉🎉🎉"));
  for (const line of lines) expect(typesetter.measure(line, 50)).toBeLessThanOrEqual(500);
});

describe("absolutizeLinks", () => {
  const base = "https://example.com/post/";
  it.each([
    ["![a](x.png)", "![a](https://example.com/post/x.png)"],
    ['![a](./img/x.png "t")', '![a](https://example.com/post/img/x.png "t")'],
    ["![a](x(1).png)", "![a](https://example.com/post/x(1).png)"],
    [
      "[![a](x.png)](y.pdf)",
      "[![a](https://example.com/post/x.png)](https://example.com/post/y.pdf)",
    ],
    ["![a](<b c.png>)", "![a](https://example.com/post/b%20c.png)"],
    ["[a](/other/)", "[a](https://example.com/other/)"],
    ["[a]: x.png", "[a]: https://example.com/post/x.png"],
    ['<img alt="a" src="x.png">', '<img alt="a" src="https://example.com/post/x.png">'],
    ["[a]: x.png 'b'", "[a]: https://example.com/post/x.png 'b'"],
    [
      '<video poster="p.png" src="v.mp4">',
      '<video poster="https://example.com/post/p.png" src="https://example.com/post/v.mp4">',
    ],
    ["`code` ![a](x.png)", "`code` ![a](https://example.com/post/x.png)"],
    ["```\na\n```\n![a](x.png)", "```\na\n```\n![a](https://example.com/post/x.png)"],
  ])("絶対URLにする: %j", (source, expected) => {
    expect(absolutizeLinks(source, base)).toBe(expected);
  });
  it.each([
    "[a](https://example.org/x?y=1)",
    "[a](mailto:a@example.org)",
    "[a](#b)",
    "[^1]: 説明です",
    "[注意]: これは 普通の文",
    "<https://example.org/>",
    "`![a](x.png)`",
    "``a ` ![a](x.png)``",
    "```md\n![a](x.png)\n```",
    "````md\n```\n![a](x.png)\n```\n````",
    '~~~\n<img src="x.png">\n~~~',
    "```\n\n![a](x.png)",
    "- a\n  ```\n  [a](b)\n  ```",
  ])("変えない: %j", (source) => {
    expect(absolutizeLinks(source, base)).toBe(source);
  });
});

describe("generateSite", () => {
  let content;
  const put = async (name, body) => {
    const path = join(content, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  };
  const generate = (includeDrafts = false) =>
    generateSite({ root: process.cwd(), content, includeDrafts });

  beforeEach(async () => {
    content = await mkdtemp(join(tmpdir(), "artifacts-"));
  });
  afterEach(() => rm(content, { recursive: true }));

  it.each([
    ["md", "---\ndraft: true\n---\n# ひみつ"],
    ["md", "---\ndraft: yes\n---\n# ひみつ"],
    ["md", '---\ndraft: "true"\n---\n# ひみつ'],
    ["md", "\uFEFF---\ndraft: true\n---\n# ひみつ"],
    ["md", "\n---\ndraft: true\n---\n# ひみつ"],
    ["md", "---\ndraft: true\n--- \n# ひみつ"],
    ["html", '<meta name="artifacts" content="Draft"><p>ひみつ'],
    ["html", '<meta name="artifacts" content="no-back draft"><p>ひみつ'],
    [
      "html",
      '<meta name="artifacts" content="no-back"><meta name="artifacts" content="draft">ひみつ',
    ],
  ])("下書きを公開物のどこにも出さない: %s %j", async (extension, source) => {
    await put(`2026-01-01-secret.${extension}`, source);
    const files = await generate();
    expect(files.has("secret/index.html")).toBe(false);
    for (const [path, produce] of files) {
      expect(String(await produce()), path).not.toContain("ひみつ");
    }
    expect((await generate(true)).has("secret/index.html")).toBe(true);
  });
  it("ピン留めした記事を一覧の上に固定し、それ以外は新しい順のまま", async () => {
    await put("2026-01-01-old.md", `---\nauthor: human\npinned: true\n---\n# old`);
    await put(
      "2026-01-02-mid.html",
      `${HTML_HUMAN}<meta name="artifacts" content="pinned"><title>mid</title>`,
    );
    await put("2026-01-03-new.md", `${MD_HUMAN}# new`);
    await put("2026-01-04-newest.md", `${MD_HUMAN}# newest`);
    const files = await generate();
    const index = String(await files.get("index.html")());
    const cards = [...index.matchAll(/<li data-slug="([^"]+)" data-order="(\d+)"( data-pinned)?/g)];
    expect(cards.map(([, slug, order, pinned]) => [slug, Number(order), Boolean(pinned)])).toEqual([
      ["mid", 2, true],
      ["old", 3, true],
      ["newest", 0, false],
      ["new", 1, false],
    ]);
    expect(index.match(/class="pinned"/g)).toHaveLength(2);
    const feed = String(await files.get("feed.xml")());
    expect(feed.indexOf("/newest/")).toBeLessThan(feed.indexOf("/old/"));
  });
  it("HTMLは戻るボタン以外そのまま、no-backなら戻るボタンなしで計測スクリプトだけ入れる", async () => {
    const plain = `${HTML_HUMAN}<title>a</title><body>x</body>`;
    const optOut = `${HTML_HUMAN}<meta name="artifacts" content="no-back"><p>x`;
    await put("2026-01-01-a.html", plain);
    await put("2026-01-02-b.html", optOut);
    const files = await generate();
    const output = await files.get("a/index.html")();
    expect(output).toContain("back.js");
    expect(output).toContain("track.js");
    expect(output).toMatch(/^<meta .*<style>.*back\.js" data-x="0" data-y="0"><\/script>/);
    expect(output.endsWith(plain)).toBe(true);
    const noBack = await files.get("b/index.html")();
    expect(noBack).not.toContain("back.js");
    expect(noBack).toContain("track.js");
    expect(noBack.endsWith(optOut)).toBe(true);
  });

  it("記事ブロックに計測属性を付け、HTML記事はmain直下のsectionを計測単位にする", async () => {
    await put("2026-01-01-a.md", `${MD_HUMAN}# Title\n\n段落\n\n\`\`\`js\nconst x = 1\n\`\`\`\n`);
    const htmlSource = `${HTML_HUMAN}<title>Gear</title><main class="wrap"><section aria-label="Computer"><article class="card"><p>x</p></article></section><section aria-label="Audio"><p>y</p></section></main>`;
    await put("2026-01-02-gear/index.html", htmlSource);
    const files = await generate();
    const article = await files.get("a/index.html")();
    expect(article).toContain("data-read-block=");
    expect(article).toContain('data-read-kind="paragraph"');
    expect(article).toContain('data-read-kind="code"');
    expect(article).toContain("track.js");
    expect(article).toContain('data-read-site="artifacts"');
    expect(article).toContain('data-read-page="a"');
    const html = await files.get("gear/index.html")();
    expect(html).toContain('data-read-block="section:Computer:0:');
    expect(html).toContain('data-read-label="Audio"');
    expect(html).toContain('data-read-site="artifacts"');
  });
  it("画像からサムネイルを作る", async () => {
    const png = await sharp({ create: { width: 40, height: 90, channels: 3, background: "red" } })
      .png()
      .toBuffer();
    await put("2026-01-01-pic.png", png);
    await put("2026-01-02-post/index.md", `${MD_HUMAN}# a\n\n![](./img/x.png)`);
    await put("2026-01-02-post/img/x.png", png);
    const files = await generate();
    for (const path of ["_thumb/pic.webp", "_thumb/post.webp"]) {
      expect(await sharp(await files.get(path)()).metadata()).toMatchObject({
        width: 800,
        height: 450,
      });
    }
    expect(files.has("post/img/x.png")).toBe(true);
  });
  it("隠しファイルと隠しフォルダを公開しない", async () => {
    await put("2026-01-01-a/.hidden/x.txt", "x");
    await put("2026-01-01-a/.env", "x");
    await put("2026-01-01-a/ok.txt", "x");
    const paths = [...(await generate()).keys()].filter((path) => path.startsWith("a/"));
    expect(paths.sort()).toEqual(["a/index.html", "a/ok.txt"]);
  });
  it("サムネイルがなければ、どんなタイトルでもシェア画像を作る", async () => {
    const titles = ["あ", "🎉", "長い「タイトル」、".repeat(40), "W".repeat(300), "a & <b>"];
    for (const [index, title] of titles.entries()) {
      await put(`2026-01-01-t${index}.md`, `${MD_HUMAN}# ${title}`);
    }
    const files = await generate();
    for (const path of ["_og.png", ...titles.map((_, index) => `_og/t${index}.png`)]) {
      expect(await sharp(await files.get(path)()).metadata(), path).toMatchObject({
        format: "png",
        width: 1200,
        height: 630,
      });
    }
    expect(await files.get("t0/index.html")()).toContain(
      'property="og:image" content="https://artifacts.krz-tech.net/_og/t0.png"',
    );
  });
  it("サムネイルがあれば、写真にタイトルを重ねたシェア画像を作る", async () => {
    const photo = await sharp({
      create: { width: 40, height: 90, channels: 3, background: "#f00" },
    })
      .png()
      .toBuffer();
    const titles = ["あ", "長い「タイトル」、".repeat(40), "a & <b>"];
    for (const [index, title] of titles.entries()) {
      await put(`2026-01-01-p${index}/index.md`, `${MD_HUMAN}# ${title}`);
      await put(`2026-01-01-p${index}/thumbnail.png`, photo);
    }
    await put("2026-01-02-h/index.html", `${HTML_HUMAN}<meta property="og:image" content="c.png">`);
    await put("2026-01-02-h/c.png", photo);
    const files = await generate();
    for (const slug of [...titles.map((_, index) => `p${index}`), "h"]) {
      const image = await files.get(`_og/${slug}.jpg`)();
      expect(await sharp(image).metadata(), slug).toMatchObject({
        format: "jpeg",
        width: 1200,
        height: 630,
      });
      const { data } = await sharp(image)
        .extract({ left: 600, top: 470, width: 1, height: 1 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect([...data], `${slug}: タイトルカードが写真に重なる`).not.toEqual([255, 0, 0]);
    }
  });
  it("HTMLに足りないOGPだけを補う", async () => {
    await put("2026-01-01-a.html", `${HTML_HUMAN}<title>"A"</title>`);
    await put(
      "2026-01-02-b.html",
      `${HTML_HUMAN}<meta property="og:title" content="自作"><meta property="og:image" content="https://example.com/x.png">`,
    );
    const files = await generate();
    const bare = await files.get("a/index.html")();
    expect(bare).toContain('property="og:title" content="&quot;A&quot;"');
    expect(bare).toContain('content="https://artifacts.krz-tech.net/_og/a.png"');
    const written = await files.get("b/index.html")();
    expect(written.match(/og:title/g)).toHaveLength(1);
    expect(written.match(/og:image/g)).toHaveLength(1);
    expect(written).toContain("twitter:card");
    expect(files.has("_og/b.png")).toBe(false);
  });
  it("HTMLに書かれたOGPを正しく読み取る", async () => {
    await put(
      "2026-01-01-a.html",
      `${HTML_HUMAN}<!-- <meta property="og:title" content="消した"> --><title>A &mdash; B</title><meta name="image" property="og:image" content="https://example.com/x.png">`,
    );
    await put(
      "2026-01-02-b/index.html",
      `${HTML_HUMAN}<meta property="og:image" content="cover.png">`,
    );
    await put(
      "2026-01-02-b/cover.png",
      await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } })
        .png()
        .toBuffer(),
    );
    const files = await generate();
    const a = await files.get("a/index.html")();
    expect(a).toContain('property="og:title" content="A — B"');
    expect(a.match(/og:image/g)).toHaveLength(1);
    const b = await files.get("b/index.html")();
    expect(b).toMatch(/_og\/b\.jpg.*cover\.png/s);
  });
  it.each([
    ["md", "# a"],
    ["md", "---\nauthor: robot\n---\n# a"],
    ["md", "---\nauthor: @ai\n---\n# a"],
    ["html", "<p>a"],
    ["html", `<script>const x = '${HTML_HUMAN}'</script>`],
  ])("書き手がなければ止める: %s %j", async (extension, source) => {
    await put(`2026-01-01-a.${extension}`, source);
    await expect(generate()).rejects.toThrow("2026-01-01-a");
  });
  it("書き手を表示し、AIの記事にだけ一言添える", async () => {
    await put("2026-01-01-a.md", "---\nauthor: AI\n---\n# a");
    await put("2026-01-02-h.md", `${MD_HUMAN}# h`);
    await put("2026-01-03-w.html", '<meta name="artifacts-author" content="ai"><p>w');
    await put("2026-01-04-f.txt", "f");
    const files = await generate();
    const read = (path) => files.get(path)();
    expect(await read("a/index.html")).toContain("この記事はAIが書いています。");
    expect(await read("h/index.html")).toContain(">@Human</span>");
    expect(await read("h/index.html")).not.toContain("AIが書いています");
    expect(await read("f/index.html")).not.toContain("data-author");
    const index = await read("index.html");
    expect(index.match(/class="author" data-author="ai"/g)).toHaveLength(2);
    expect(index.match(/data-filter="author"/g)).toHaveLength(2);
  });
  it("記事にシェアボタンを置く", async () => {
    await put("2026-01-01-a.md", `${MD_HUMAN}# A & B`);
    const page = await (await generate()).get("a/index.html")();
    expect(page).toContain("data-share hidden");
    expect(page).toContain("data-copy-link");
    expect(page).toContain(
      'href="https://x.com/intent/post?text=A+%26+B%0Ahttps%3A%2F%2Fartifacts.krz-tech.net%2Fa%2F"',
    );
  });
  it("Markdown記事だけ原文を出し、HTMLから案内する", async () => {
    const source = "---\nauthor: ai\nupdated: 2026-02-03\n---\n# </script>題\n\n[a](b.txt)";
    await put("2026-01-01-日本/index.md", source);
    await put("2026-01-01-日本/b.txt", "b");
    await put("2026-01-02-w.html", `${HTML_HUMAN}<p>w`);
    const files = await generate();
    const origin = "https://artifacts.krz-tech.net";
    const slug = encodeURIComponent("日本");
    expect(await files.get("日本.md")()).toBe(source.replace("b.txt", `${origin}/${slug}/b.txt`));
    expect(files.has("w.md")).toBe(false);
    const html = await files.get("日本/index.html")();
    expect(html).toContain(`type="text/markdown" href="${origin}/${slug}.md"`);
    const json = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)[1];
    expect(JSON.parse(json)).toMatchObject({
      headline: expect.stringContaining("題"),
      dateModified: "2026-02-03T00:00:00+09:00",
      author: { "@type": "Organization" },
    });
    const sitemap = await files.get("sitemap.xml")();
    expect(sitemap).toContain("<lastmod>2026-02-03</lastmod>");
    expect(sitemap).toContain("<lastmod>2026-01-02</lastmod>");
  });
  it("更新日を記事の公開日の横とOGPに出す", async () => {
    await put("2026-01-01-a.md", "---\nauthor: ai\nupdated: 2026-02-03\n---\n# a");
    await put("2026-01-01-b.md", "---\nauthor: ai\nupdated: 2026-01-01\n---\n# b");
    await put("2026-01-01-c.md", `${MD_HUMAN}# c`);
    const files = await generate();
    const a = await files.get("a/index.html")();
    expect(a).toContain(
      '<span class="updated" title="更新日"><span class="label">UPDATED</span><time datetime="2026-02-03">2026.02.03</time></span>',
    );
    expect(a).toContain('property="article:modified_time" content="2026-02-03T00:00:00+09:00"');
    const b = await files.get("b/index.html")();
    expect(b).not.toContain('title="更新日"');
    const c = await files.get("c/index.html")();
    expect(c).not.toContain('title="更新日"');
    expect(c).not.toContain("article:modified_time");
  });
  it("updatedが公開日より前なら止める", async () => {
    await put("2026-01-02-a.md", "---\nauthor: ai\nupdated: 2026-01-01\n---\n# a");
    await expect(generate()).rejects.toThrow("updated");
  });
  it("updatedが日付でなければ止める", async () => {
    await put("2026-01-01-a.md", "---\nauthor: ai\nupdated: きのう\n---\n# a");
    await expect(generate()).rejects.toThrow("updated");
  });
  it("URLの重複を拒否する", async () => {
    await put("2026-01-01-a.md", `${MD_HUMAN}a`);
    await put("2026-01-02-a.md", `${MD_HUMAN}b`);
    await expect(generate()).rejects.toThrow("重複");
  });
  it("Mermaidを使う記事があるときだけ本体を含める", async () => {
    const hasMermaid = (files) => [...files.keys()].some((path) => path.includes("mermaid.esm"));
    await put("2026-01-01-a.md", `${MD_HUMAN}a`);
    expect(hasMermaid(await generate())).toBe(false);
    await put("2026-01-02-b.md", `${MD_HUMAN}\`\`\`mermaid\ngraph TD; A-->B\n\`\`\``);
    expect(hasMermaid(await generate())).toBe(true);
  });
});
