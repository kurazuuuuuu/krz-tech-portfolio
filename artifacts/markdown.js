import MarkdownIt from "markdown-it";
import Shiki from "@shikijs/markdown-it";
import { parse as parseYaml } from "yaml";
import { parseAuthor } from "./author.js";
import { isCalendarDate } from "./entries.js";
import { escapeHtml, htmlToText } from "./html.js";

const FRONTMATTER = /^\s*---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)??---[ \t]*(?:\r?\n|$)/;

let parser;
const cache = new Map();

async function createParser() {
  const md = new MarkdownIt({ html: true, linkify: true });
  md.use(await Shiki({ theme: "vitesse-dark", fallbackLanguage: "text" }));
  md.renderer.rules.table_open = () => '<div class="table-scroll" tabindex="0"><table>';
  md.renderer.rules.table_close = () => "</table></div>";
  const renderFence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, index, ...rest) =>
    tokens[index].info.trim() === "mermaid"
      ? `<pre class="mermaid">${escapeHtml(tokens[index].content)}</pre>\n`
      : renderFence(tokens, index, ...rest);
  return md;
}

const getParser = () => (parser ??= createParser());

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

async function render(source) {
  const md = await getParser();
  const { data, body } = readFrontmatter(source);
  const tokens = md.parse(body, {});
  const title = data.title ? String(data.title) : takeTitle(tokens);
  const headings = assignHeadingIds(tokens);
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
