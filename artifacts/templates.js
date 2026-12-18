import { AUTHOR_LABELS } from "./author.js";
import { renderCrown } from "./crown.js";
import { encodePath, escapeHtml } from "./html.js";
import {
  entrySocialTags,
  indexSocialTags,
  markdownPath,
  modifiedDate,
  ORIGIN,
  pathOf,
  renderSocialTags,
  SITE_NAME,
  structuredData,
} from "./social.js";

export const PORTFOLIO = "https://krz-tech.net/";

export const NAVIGATION_TRANSITION =
  "<style>@media (prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}</style>";

const CATEGORY_LABELS = {
  md: "記事",
  html: "HTML",
  image: "画像",
  video: "動画",
  audio: "音声",
  pdf: "PDF",
  code: "コード",
  folder: "フォルダ",
  file: "ファイル",
};

const backLink = (href, label) =>
  `<a class="home" href="${href}" aria-label="${label}" title="${label}"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M5 12l6 6M5 12l6-6" /></svg></a>`;

export const thumbnailPath = (entry) => `_thumb/${entry.slug}.webp`;

function thumbnailUrl(entry) {
  if (!entry.thumbnail) return null;
  return entry.thumbnail.url ?? `/${encodePath(thumbnailPath(entry))}`;
}

const time = (date) => `<time datetime="${date}">${date.replaceAll("-", ".")}</time>`;

const updatedBadge = ({ date, updated }) =>
  updated && updated !== date
    ? `<span class="updated" title="更新日"><span class="label">UPDATED</span>${time(updated)}</span>`
    : "";

const pinnedBadge = (entry) =>
  entry.pinned ? '<span class="pinned" title="固定表示">PINNED</span>' : "";

const draftBadge = (entry) => (entry.draft ? '<span class="draft">下書き</span>' : "");

const authorBadge = ({ author }) =>
  author ? `<span class="author" data-author="${author}">${AUTHOR_LABELS[author]}</span>` : "";

const authorNote = ({ author }) =>
  author === "ai" ? '<p class="author-note">この記事はAIが書いています。</p>' : "";

function page(
  site,
  { title, description = "", path, socialTags, headTags = "", script, headScript, body },
) {
  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    ${NAVIGATION_TRANSITION}
    <title>${escapeHtml(title)}</title>
    ${description ? `<meta name="description" content="${escapeHtml(description)}" />` : ""}
    ${path ? `${renderSocialTags(socialTags)}<link rel="canonical" href="${ORIGIN}${path}" />` : '<meta name="robots" content="noindex" />'}
    ${headTags}
    <link rel="icon" href="/favicon.ico" />
    <link rel="alternate" type="application/rss+xml" title="${SITE_NAME}" href="/feed.xml" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Doto:ROND,wght@0..100,100..900&family=Zen+Maru+Gothic:wght@500;700;900&family=Poppins:wght@400;600;700&display=swap" />
    <link rel="stylesheet" href="${site.assets}/style.css" />
    ${headScript ? `<script src="${site.assets}/${headScript}"></script>` : ""}
    ${(Array.isArray(script) ? script : script ? [script] : [])
      .map((name) => `<script type="module" src="${site.assets}/${name}"></script>`)
      .join("\n    ")}
  </head>
  <body>
${body}
    <footer class="site-footer">
      <div class="inner">
        <p>くらず / Kurazu</p>
        ${site.footerLinks}
      </div>
    </footer>
  </body>
</html>
`;
}

function card(entry, order) {
  const thumbnail = thumbnailUrl(entry);
  const media = thumbnail
    ? `<div class="media has-image"><img src="${escapeHtml(thumbnail)}" alt="" width="800" height="450" loading="lazy" decoding="async" /><span class="extension">.${escapeHtml(entry.extension)}</span></div>`
    : `<div class="media" aria-hidden="true">.${escapeHtml(entry.extension)}</div>`;
  const tags = entry.tags.length
    ? `<p class="card-tags">${entry.tags.map((tag) => `<span>#${escapeHtml(tag)}</span>`).join(" ")}</p>`
    : "";
  return `<li data-slug="${escapeHtml(entry.slug)}" data-order="${order}"${entry.pinned ? " data-pinned" : ""} data-kind="${entry.category}" data-author="${entry.author ?? ""}" data-tags="${escapeHtml(JSON.stringify(entry.tags))}"><article class="card">
  ${media}
  <header>
    <h2><a class="card-link" href="${pathOf(entry)}">${escapeHtml(entry.title)}</a></h2>
    ${pinnedBadge(entry)} ${time(entry.date)} ${authorBadge(entry)} ${draftBadge(entry)}
  </header>
  ${entry.excerpt ? `<p class="excerpt">${escapeHtml(entry.excerpt)}</p>` : ""}
  ${tags}
</article></li>`;
}

const pill = (filter, value, label) =>
  `<button type="button" class="pill" data-filter="${filter}" data-value="${escapeHtml(value)}" aria-pressed="false">${escapeHtml(label)}</button>`;

function filters(entries) {
  const kinds = Object.keys(CATEGORY_LABELS).filter((kind) =>
    entries.some((entry) => entry.category === kind),
  );
  const authors = Object.keys(AUTHOR_LABELS).filter((author) =>
    entries.some((entry) => entry.author === author),
  );
  const tags = [...new Set(entries.flatMap((entry) => entry.tags))].sort((a, b) =>
    a.localeCompare(b, "ja"),
  );
  return `<form class="filters" role="search">
  <input type="search" name="q" aria-label="キーワードで検索" placeholder="検索" autocomplete="off" />
  <div class="pills" role="group" aria-label="絞り込み">
    ${kinds.length > 1 ? kinds.map((kind) => pill("kind", kind, `/${CATEGORY_LABELS[kind]}`)).join("\n") : ""}
    ${authors.length > 1 ? authors.map((author) => pill("author", author, AUTHOR_LABELS[author])).join("\n") : ""}
    ${tags.map((tag) => pill("tag", tag, `#${tag}`)).join("\n")}
  </div>
</form>`;
}

// 一覧の既定の並び。ピン留めした記事を上に固定し、それぞれの中は新しい順のまま。
// 絞り込み中はピン留めを無視して order（新しい順）に戻す（client/index.js）。
export const pinnedFirst = (entries) =>
  entries
    .map((entry, order) => ({ entry, order }))
    .sort((a, b) => Number(b.entry.pinned) - Number(a.entry.pinned) || a.order - b.order);

export function indexPage(site, entries) {
  const title = SITE_NAME;
  const description = "くらずのなんでも置き場";
  return page(site, {
    title,
    description,
    path: "/",
    socialTags: indexSocialTags(title, description),
    script: "index.js",
    headScript: "morph.js",
    body: `<header class="masthead">
  <div class="inner">
    ${backLink(PORTFOLIO, "krz-tech.net に戻る")}
    <h1>${renderCrown()}ARTIFACTS</h1>
    <p>なんでも置き場</p>
    ${filters(entries)}
  </div>
</header>
<main class="inner">
  <p class="status" role="status"></p>
  ${entries.length ? "" : '<p class="empty">Coming Soon(´・ω・｀)</p>'}
  <ul class="cards" data-search="${site.assets}/search.json">
${pinnedFirst(entries)
  .map(({ entry, order }) => card(entry, order))
  .join("\n")}
  </ul>
</main>`,
  });
}

function nestHeadings(headings) {
  const root = { level: 0, children: [] };
  const ancestors = [root];
  for (const heading of headings) {
    const node = { ...heading, children: [] };
    while (ancestors.at(-1).level >= node.level) ancestors.pop();
    ancestors.at(-1).children.push(node);
    ancestors.push(node);
  }
  return root.children;
}

function headingList(nodes) {
  if (!nodes.length) return "";
  const items = nodes.map(
    ({ id, text, children }) =>
      `<li><a href="#${encodeURIComponent(id)}">${escapeHtml(text)}</a>${headingList(children)}</li>`,
  );
  return `<ul>${items.join("")}</ul>`;
}

export function tableOfContents(headings) {
  if (headings.length < 3) return "";
  return `<nav class="toc" aria-label="目次"><p>目次</p>${headingList(nestHeadings(headings))}</nav>`;
}

function neighbors({ newer, older }) {
  const link = (entry, label, className) =>
    entry
      ? `<a class="${className}" href="${pathOf(entry)}"><span>${label}</span>${escapeHtml(entry.title)}</a>`
      : "";
  if (!newer && !older) return "";
  return `<nav class="neighbors" aria-label="前後の記事">${link(newer, "NEWER", "newer")}${link(older, "OLDER", "older")}</nav>`;
}

const icon = (paths) =>
  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths.map((d) => `<path d="${d}" />`).join("")}</svg>`;

const ICONS = {
  share: icon([
    "M8 9h-1a2 2 0 0 0 -2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-8a2 2 0 0 0 -2 -2h-1",
    "M12 14v-11",
    "M9 6l3 -3l3 3",
  ]),
  x: icon(["M4 4l11.733 16h4.267l-11.733 -16z", "M4 20l6.768 -6.768m2.46 -2.46l6.772 -6.772"]),
  link: icon([
    "M9 15l6 -6",
    "M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464",
    "M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463",
  ]),
  check: icon(["M5 12l5 5l10 -10"]),
};

export function shareLinks(entry) {
  const url = ORIGIN + pathOf(entry);
  const intent = `https://x.com/intent/post?${new URLSearchParams({ text: `${entry.title}\n${url}` })}`;
  return `<div class="share" role="group" aria-label="この記事をシェア">
  <button type="button" class="share-button" data-share hidden aria-label="シェア" title="シェア">${ICONS.share}</button>
  <a class="share-button" href="${escapeHtml(intent)}" target="_blank" rel="noopener" aria-label="Xでポスト" title="Xでポスト">${ICONS.x}</a>
  <button type="button" class="share-button" data-copy-link aria-label="リンクをコピー" title="リンクをコピー"><span class="idle">${ICONS.link}</span><span class="done">${ICONS.check}</span></button>
  <span class="share-status" role="status"></span>
</div>`;
}

const markdownHeadTags = (entry) =>
  `<link rel="alternate" type="text/markdown" href="${ORIGIN}/${encodePath(markdownPath(entry))}" />${structuredData(entry)}`;

export function articlePage(site, entry, around) {
  const tags = entry.tags.map(
    (tag) => `<a class="pill" href="/?tag=${encodeURIComponent(tag)}">#${escapeHtml(tag)}</a>`,
  );
  return page(site, {
    title: `${entry.title} | ${SITE_NAME}`,
    description: entry.excerpt,
    path: pathOf(entry),
    socialTags: entrySocialTags(entry),
    headTags: entry.category === "md" ? markdownHeadTags(entry) : "",
    script: ["article.js", "track.js"],
    body: `<nav class="topbar inner">${backLink("/", "一覧に戻る")}</nav>
<main data-mermaid="${site.mermaid}" data-read-site="artifacts" data-read-page="${escapeHtml(entry.slug)}" data-read-content-hash="${escapeHtml(entry.contentHash ?? "")}">
  <article class="sheet">
    <header>
      ${time(entry.date)} ${updatedBadge(entry)} ${authorBadge(entry)} ${draftBadge(entry)}
      <h1>${escapeHtml(entry.title)}</h1>
      ${tags.length ? `<div class="pills">${tags.join("")}</div>` : ""}
      ${shareLinks(entry)}
    </header>
    ${authorNote(entry)}
    ${tableOfContents(entry.headings)}
    <div class="prose">
${entry.html}
    </div>
  </article>
  ${neighbors(around)}
</main>`,
  });
}

export function notFoundPage(site) {
  return page(site, {
    title: `404 | ${SITE_NAME}`,
    body: `<main class="inner not-found">
  <h1>404</h1>
  <p>ここには何も置いてないみたい。</p>
  ${backLink("/", "一覧に戻る")}
</main>`,
  });
}

export function feed(entries) {
  const items = entries.map(
    (entry) => `<item>
<title>${escapeHtml(entry.title)}</title>
<link>${ORIGIN}${pathOf(entry)}</link>
<guid>${ORIGIN}${pathOf(entry)}</guid>
<pubDate>${new Date(`${entry.date}T00:00:00+09:00`).toUTCString()}</pubDate>
<description>${escapeHtml(entry.excerpt)}</description>
</item>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${SITE_NAME}</title>
<link>${ORIGIN}/</link>
<description>くらずのなんでも置き場</description>
<language>ja</language>
${items.join("\n")}
</channel></rss>
`;
}

export function sitemap(entries) {
  const urls = [
    `<url><loc>${ORIGIN}/</loc></url>`,
    ...entries.map(
      (entry) =>
        `<url><loc>${ORIGIN}${pathOf(entry)}</loc><lastmod>${modifiedDate(entry)}</lastmod></url>`,
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`;
}

export const robots = () => `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`;
