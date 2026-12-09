import MarkdownIt from "markdown-it";
import { parseAuthor } from "./author.js";

const { unescapeAll } = new MarkdownIt().utils;
const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

export const escapeHtml = (text) => text.replace(/[&<>"]/g, (char) => ESCAPES[char]);

const decode = (text) => text.replace(/&#?\w+;/g, (entity) => unescapeAll(entity));

export const isRemote = (url) => /^https?:\/\//.test(url);

export const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");

const splitList = (text) =>
  (text ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

function readAttributes(tag) {
  const attributes = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    attributes[match[1].toLowerCase()] = decode(match[2] ?? match[3] ?? match[4]);
  }
  return attributes;
}

const BACK_OFFSET_LIMIT = 200;

export function parseBackOffset(text = "") {
  const [x = 0, y = 0] = text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((value) => {
      const pixels = Number.parseFloat(value) || 0;
      return Math.min(Math.max(pixels, -BACK_OFFSET_LIMIT), BACK_OFFSET_LIMIT);
    });
  return { x, y };
}

export function readHtmlMetadata(html) {
  const meta = {};
  const options = [];
  const visible = html.replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>/gi, "");
  for (const [tag] of visible.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
    const { name, property, content } = readAttributes(tag);
    if (!content) continue;
    for (const key of [name, property]) {
      if (key) meta[key.toLowerCase()] ??= content;
    }
    if (name?.toLowerCase() === "artifacts") options.push(...content.toLowerCase().split(/[\s,]+/));
  }
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(visible)?.[1];
  return {
    title: title && decode(title).trim(),
    excerpt: meta.description ?? "",
    image: meta["og:image"],
    tags: splitList(meta.keywords),
    author: parseAuthor(meta["artifacts-author"]),
    draft: options.includes("draft"),
    pinned: options.includes("pinned"),
    metaNames: Object.keys(meta),
    backButton: !options.includes("no-back"),
    backOffset: parseBackOffset(meta["artifacts-back-offset"]),
  };
}

export function htmlToText(html) {
  return decode(
    html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " "),
  ).replace(/\s+/g, " ");
}

const DOCUMENT_START = new RegExp(
  ["<!doctype[^>]*>", "<html(?:\\s[^>]*)?>", "<head(?:\\s[^>]*)?>"]
    .map((tag) => `(?:(?:\\s|<!--[\\s\\S]*?-->)*${tag})?`)
    .reduce((pattern, part) => pattern + part, "^\\uFEFF?"),
  "i",
);

export function injectAtHeadStart(html, fragment) {
  const index = DOCUMENT_START.exec(html)[0].length;
  return html.slice(0, index) + fragment + html.slice(index);
}
