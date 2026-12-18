import MarkdownIt from "markdown-it";
import { fromHighlighter } from "@shikijs/markdown-it/core";
import { createHighlighter } from "shiki";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { parse as parseYaml } from "yaml";

const FRONTMATTER = /^\s*---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)??---[ \t]*(?:\r?\n|$)/;
const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const AUTHOR_LABELS = { ai: "@AI", human: "@Human" };
const LANGS = [
  "text",
  "javascript",
  "typescript",
  "jsx",
  "tsx",
  "json",
  "bash",
  "shell",
  "yaml",
  "markdown",
  "html",
  "css",
  "vue",
  "python",
  "go",
  "rust",
  "sql",
  "dockerfile",
  "toml",
];

export const escapeHtml = (text) => text.replace(/[&<>"]/g, (char) => ESCAPES[char]);

function decode(text) {
  return text.replace(/&#?\w+;/g, (entity) => {
    const named = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" }[entity];
    if (named) return named;
    if (entity.startsWith("&#x") || entity.startsWith("&#X")) {
      const code = Number.parseInt(entity.slice(3, -1), 16);
      return Number.isNaN(code) ? entity : String.fromCodePoint(code);
    }
    if (entity.startsWith("&#")) {
      const code = Number.parseInt(entity.slice(2, -1), 10);
      return Number.isNaN(code) ? entity : String.fromCodePoint(code);
    }
    return entity;
  });
}

export function htmlToText(html) {
  return decode(
    html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " "),
  ).replace(/\s+/g, " ");
}

export function parseAuthor(value) {
  const author = String(value ?? "")
    .trim()
    .toLowerCase();
  return Object.hasOwn(AUTHOR_LABELS, author) ? author : null;
}

export function isCalendarDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

let parserPromise;
let highlighterPromise;

async function createParser() {
  highlighterPromise ??= createHighlighter({
    themes: ["vitesse-dark"],
    langs: LANGS,
    engine: createJavaScriptRegexEngine(),
  });
  const highlighter = await highlighterPromise;
  const md = new MarkdownIt({ html: true, linkify: true });
  md.use(
    fromHighlighter(highlighter, {
      theme: "vitesse-dark",
      fallbackLanguage: "text",
      defaultLanguage: "text",
    }),
  );
  md.renderer.rules.table_open = (tokens, index) =>
    `<div class="table-scroll" tabindex="0"${readAttrs(tokens[index])}><table>`;
  md.renderer.rules.table_close = () => "</table></div>";
  const renderFence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, index, ...rest) => {
    const token = tokens[index];
    const attrs = readAttrs(token);
    if (token.info.trim() === "mermaid") {
      return `<pre class="mermaid"${attrs}>${escapeHtml(token.content)}</pre>\n`;
    }
    return injectFirstTagAttrs(renderFence(tokens, index, ...rest), attrs);
  };
  return md;
}

const getParser = () => (parserPromise ??= createParser());

function plainText(inline) {
  return inline.children
    .filter((token) => ["text", "code_inline", "softbreak"].includes(token.type))
    .map((token) => token.content || " ")
    .join("")
    .trim();
}

function readFrontmatter(source) {
  const match = FRONTMATTER.exec(source);
  if (!match) return { data: {}, body: source };
  return { data: parseYaml(match[1] ?? "") ?? {}, body: source.slice(match[0].length) };
}

function takeTitle(tokens) {
  const index = tokens.findIndex(
    (token) => token.type === "heading_open" && token.tag === "h1" && token.level === 0,
  );
  if (index < 0) return null;
  const title = plainText(tokens[index + 1]);
  tokens.splice(index, 3);
  return title;
}

function readExcerpt(tokens) {
  for (const [index, token] of tokens.entries()) {
    if (token.type !== "paragraph_open" || token.level !== 0) continue;
    const text = plainText(tokens[index + 1]);
    if (text) return text;
  }
  return "";
}

function assignHeadingIds(tokens) {
  const used = new Set();
  const headings = [];
  for (const [index, token] of tokens.entries()) {
    if (token.type !== "heading_open" || !["h2", "h3", "h4"].includes(token.tag)) continue;
    const text = plainText(tokens[index + 1]);
    const base = text.toLowerCase().replace(/\s+/g, "-") || "section";
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    token.attrSet("id", id);
    headings.push({ id, text, level: Number(token.tag[1]) });
  }
  return headings;
}

function firstImage(tokens) {
  for (const token of tokens) {
    const image = token.children?.find((child) => child.type === "image");
    if (image) return image.attrGet("src");
  }
  return undefined;
}

function readUpdated(value) {
  if (value === undefined || value === null) return null;
  if (!isCalendarDate(value)) throw new Error(`updated は 2026-12-07 の形にしてください: ${value}`);
  return value;
}

const READ_KINDS = {
  heading_open: "heading",
  paragraph_open: "paragraph",
  table_open: "table",
  blockquote_open: "quote",
  bullet_list_open: "list",
  ordered_list_open: "list",
  fence: "code",
  code_block: "code",
  html_block: "html",
  hr: "hr",
};

function hashText(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0").slice(0, 6);
}

function tokenText(token) {
  if (token.type === "inline") {
    return token.children
      ? token.children
          .filter((child) => ["text", "code_inline", "softbreak", "hardbreak"].includes(child.type))
          .map((child) => child.content || " ")
          .join("")
          .trim()
      : "";
  }
  return token.content ?? "";
}

function spanText(tokens, start, end) {
  let text = "";
  for (let index = start; index <= end; index++) {
    text += tokenText(tokens[index]);
  }
  return text.replace(/\s+/g, " ").trim();
}

function readAttrs(token) {
  const meta = token.meta?.read;
  if (!meta) return "";
  return (
    ` data-read-block="${escapeHtml(meta.id)}"` +
    ` data-read-label="${escapeHtml(meta.label)}"` +
    ` data-read-kind="${escapeHtml(meta.kind)}"` +
    ` data-read-chars="${meta.chars}"`
  );
}

function injectFirstTagAttrs(html, attrs) {
  if (!attrs) return html;
  return html.replace(/^(<[a-zA-Z][a-zA-Z0-9-]*)/, `$1${attrs}`);
}

// 計測用に、トップレベルブロックへ安定した識別子・ラベル・種別・文字数を付ける。
// block_id は同じ公開リビジョン内の集計とヒートマップ表示で一致すればよく、
// 記事を編集して内容や並びが変わると変わりうる（古い ID は表示側で除外する）。
function assignReadBlocks(tokens) {
  let section = "top";
  let headingPath = [];
  let sectionIndex = 0;
  const counters = new Map();
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.level !== 0) continue;
    const kind =
      READ_KINDS[token.type] ??
      (token.type.endsWith("_open") ? token.type.replace(/_open$/, "") : null);
    if (!kind) continue;
    // 対になる close トークンまでを 1 ブロックとして扱う
    let end = index;
    if (token.nesting === 1) {
      let depth = 1;
      for (let cursor = index + 1; cursor < tokens.length; cursor++) {
        const candidate = tokens[cursor];
        if (candidate.type === token.type) depth += 1;
        if (candidate.type === token.type.replace(/_open$/, "_close")) {
          depth -= 1;
          if (depth === 0) {
            end = cursor;
            break;
          }
        }
      }
    }
    const text =
      token.type === "heading_open" ||
      token.type === "paragraph_open" ||
      token.type.endsWith("_open") ||
      token.type === "table_open" ||
      token.type === "blockquote_open"
        ? spanText(tokens, index, end)
        : token.type === "fence" || token.type === "code_block"
          ? token.content.trim()
          : tokenText(token);
    let label = "";
    if (token.type === "heading_open") {
      label = text || "Heading";
      section = text.toLowerCase().replace(/\s+/g, "-") || `section-${++sectionIndex}`;
      headingPath = [label];
    } else if (kind === "table") {
      label = "Table";
    } else if (kind === "code") {
      const info = (token.info ?? "").trim();
      label = info && info !== "mermaid" ? info : info === "mermaid" ? "mermaid" : "Code";
    } else if (kind === "hr") {
      label = "Divider";
    } else if (kind === "list") {
      label = text.slice(0, 40) || "List";
    } else if (kind === "html") {
      label = "HTML";
    } else {
      label = text.slice(0, 40) || kind;
    }
    const counterKey = `${section}:${kind}`;
    const occurrence = (counters.get(counterKey) ?? 0) + 1;
    counters.set(counterKey, occurrence);
    const hashSource = token.type === "fence" || token.type === "code_block" ? token.content : text;
    const id =
      `${kind}:${headingPath.join(">") || "top"}:${occurrence}:${hashText(hashSource)}`.slice(
        0,
        120,
      );
    const meta = { id, label: label.slice(0, 80), kind, chars: text.length };
    token.meta = { ...token.meta, read: meta };
    if (token.nesting === 1 || token.type === "hr") {
      if (
        token.type !== "html_block" &&
        token.type !== "fence" &&
        token.type !== "code_block" &&
        token.type !== "table_open" &&
        token.type !== "hr"
      ) {
        token.attrSet("data-read-block", meta.id);
        token.attrSet("data-read-label", meta.label);
        token.attrSet("data-read-kind", meta.kind);
        token.attrSet("data-read-chars", String(meta.chars));
      }
    }
    if (token.type === "heading_open") {
      for (let cursor = index + 3; cursor < tokens.length; cursor++) {
        const candidate = tokens[cursor];
        if (
          candidate.level === 0 &&
          candidate.type === "heading_open" &&
          !["h2", "h3", "h4"].includes(candidate.tag)
        )
          break;
      }
    }
    index = end;
  }
}

const cache = new Map();

async function render(source) {
  const md = await getParser();
  const { data, body } = readFrontmatter(source);
  const tokens = md.parse(body, {});
  const title = data.title ? String(data.title) : takeTitle(tokens);
  const headings = assignHeadingIds(tokens);
  assignReadBlocks(tokens);
  const html = md.renderer.render(tokens, md.options, {});
  return {
    title,
    excerpt: readExcerpt(tokens),
    image: firstImage(tokens),
    tags: [data.tags ?? []].flat().map(String),
    author: parseAuthor(data.author),
    updated: readUpdated(data.updated),
    draft: ![undefined, null, false].includes(data.draft),
    pinned: ![undefined, null, false].includes(data.pinned),
    headings,
    html,
    text: htmlToText(html),
    ...(typeof data.content_hash === "string" ? { contentHash: data.content_hash } : {}),
  };
}

export async function renderMarkdown(source) {
  if (!cache.has(source)) cache.set(source, render(source));
  return cache.get(source);
}

export async function renderCode(source, language) {
  const longestRun = Math.max(0, ...(source.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  const { html } = await renderMarkdown(`\n${fence}${language}\n${source}\n${fence}\n`);
  return html;
}

// プレビュー用：本文 HTML だけを返す。frontmatter は取り除く。
export async function renderMarkdownHtml(source) {
  const page = await renderMarkdown(source);
  return page.html;
}

// HTML 記事からメタデータを抽出する（保存時のカラム同期とプレビュー用）
export function readHtmlMetadata(html) {
  const meta = {};
  const options = [];
  const visible = html.replace(/<!--[\s\S]*?--|<script\b[\s\S]*?<\/script>/gi, "");
  for (const [tag] of visible.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
    const attrs = {};
    for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      attrs[match[1].toLowerCase()] = decode(match[2] ?? match[3] ?? match[4]);
    }
    const content = attrs.content;
    if (!content) continue;
    for (const key of [attrs.name, attrs.property]) {
      if (key) meta[key.toLowerCase()] ??= content;
    }
    if (attrs.name?.toLowerCase() === "artifacts") {
      options.push(...content.toLowerCase().split(/[\s,]+/));
    }
  }
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(visible)?.[1];
  const splitList = (text) =>
    (text ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  return {
    title: title && decode(title).trim(),
    excerpt: meta.description ?? "",
    image: meta["og:image"],
    tags: splitList(meta.keywords),
    author: parseAuthor(meta["artifacts-author"]),
    draft: options.includes("draft"),
    pinned: options.includes("pinned"),
  };
}
