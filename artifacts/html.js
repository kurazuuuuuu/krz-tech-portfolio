const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };

export const escapeHtml = (text) => text.replace(/[&<>"]/g, (char) => ESCAPES[char]);

const decode = (text) => text.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name) => ENTITIES[name]);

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
  for (const [tag] of html.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
    const { name, property, content } = readAttributes(tag);
    const key = (name ?? property)?.toLowerCase();
    if (key && content) meta[key] ??= content;
  }
  const options = splitList(meta.artifacts?.toLowerCase());
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  return {
    title: title && decode(title).trim(),
    excerpt: meta.description ?? "",
    image: meta["og:image"],
    tags: splitList(meta.keywords),
    draft: options.includes("draft"),
    backButton: !options.includes("no-back"),
    backOffset: parseBackOffset(meta["artifacts-back-offset"]),
  };
}

export function htmlToText(html) {
  return decode(
    html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " "),
  ).replace(/\s+/g, " ");
}

export function injectAtHeadStart(html, fragment) {
  const anchor = [/<head(?:\s[^>]*)?>/i, /<html(?:\s[^>]*)?>/i, /^\s*<!doctype[^>]*>/i]
    .map((pattern) => pattern.exec(html))
    .find(Boolean);
  const index = anchor ? anchor.index + anchor[0].length : 0;
  return html.slice(0, index) + fragment + html.slice(index);
}
