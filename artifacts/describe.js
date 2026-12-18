import { readFile, stat } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { encodePath, escapeHtml, htmlToText, isRemote, readHtmlMetadata } from "./html.js";
import { renderCode, renderMarkdown } from "./markdown.js";

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const inKilobytes = bytes / 1024;
  return inKilobytes < 1024
    ? `${inKilobytes.toFixed(0)} KB`
    : `${(inKilobytes / 1024).toFixed(1)} MB`;
}

async function embedFile(file) {
  const href = encodePath(file.name);
  const name = escapeHtml(file.name);
  switch (file.category) {
    case "image":
      return `<a href="${href}"><img src="${href}" alt="${name}" loading="lazy" /></a>`;
    case "video":
      return `<video src="${href}" controls playsinline preload="metadata"></video>`;
    case "audio":
      return `<audio src="${href}" controls preload="metadata"></audio>`;
    case "pdf":
      return `<iframe src="${href}" title="${name}" loading="lazy"></iframe>`;
    case "code":
      return renderCode(await readFile(file.path, "utf8"), file.extension);
    default:
      return "";
  }
}

async function renderFile(file) {
  const { size } = await stat(file.path);
  return `<figure class="file">
${await embedFile(file)}
<figcaption><a href="${encodePath(file.name)}" download>${escapeHtml(file.name)}</a> <span>${formatSize(size)}</span></figcaption>
</figure>`;
}

function resolveLocal(files, url) {
  try {
    const name = posix.normalize(decodeURIComponent(url.split(/[?#]/)[0])).normalize("NFC");
    return files.find((file) => file.name === name && file.category === "image");
  } catch {
    return undefined;
  }
}

function findThumbnail({ files }, image) {
  const explicit = files.find(
    (file) => file.category === "image" && /^thumbnail\.\w+$/.test(file.name),
  );
  if (explicit) return { file: explicit };
  if (image && isRemote(image)) return { url: image };
  const local = image && resolveLocal(files, image);
  return local ? { file: local } : null;
}

async function describeViewer(entry) {
  const shown = entry.files.filter((file) => !/^thumbnail\.\w+$/.test(file.name));
  const rendered = await Promise.all(shown.map(renderFile));
  const code = shown.filter((file) => file.category === "code");
  const texts = await Promise.all(code.map((file) => readFile(file.path, "utf8")));
  const image = shown.find((file) => file.category === "image");
  return {
    title: entry.slug,
    excerpt: entry.category === "folder" ? `${shown.length}個のファイル` : "",
    tags: [],
    draft: false,
    pinned: false,
    headings: [],
    html: rendered.join("\n"),
    text: [...shown.map((file) => file.name), ...texts].join(" "),
    thumbnail: findThumbnail(entry) ?? (image ? { file: image } : null),
  };
}

export async function describeEntry(entry) {
  if (!entry.main) return { ...entry, ...(await describeViewer(entry)) };
  const source = await readFile(entry.main.path, "utf8");
  const page =
    entry.category === "md"
      ? { ...(await renderMarkdown(source)), source }
      : { ...readHtmlMetadata(source), source, text: htmlToText(source) };
  if (page.updated && page.updated < entry.date) {
    throw new Error(`updated (${page.updated}) が公開日 (${entry.date}) より前です`);
  }
  let contentHash;
  try {
    contentHash = (await readFile(join(dirname(entry.main.path), ".content-hash"), "utf8")).trim();
  } catch {
    contentHash = undefined;
  }
  return {
    ...entry,
    ...page,
    title: page.title || entry.slug,
    thumbnail: findThumbnail(entry, page.image),
    ...(contentHash ? { contentHash } : {}),
  };
}
