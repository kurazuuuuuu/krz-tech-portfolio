import { stat, writeFile } from "node:fs/promises";
import { basename, extname, join, posix } from "node:path";
import sharp from "sharp";
import { parseEntryName } from "../artifacts/entries.js";
import { generateSite } from "../artifacts/site.js";

const ORIGIN = "https://artifacts.krz-tech.net";
const RASTER = [".png", ".jpg", ".jpeg", ".webp", ".avif"];
const MEDIA_TYPES = {
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
};

async function replaceAsync(text, pattern, replace) {
  const results = await Promise.all([...text.matchAll(pattern)].map((match) => replace(...match)));
  return text.replace(pattern, () => results.shift());
}

async function toDataUri(path, content) {
  const extension = extname(path).toLowerCase();
  if (RASTER.includes(extension)) {
    const image = await sharp(content)
      .autoOrient()
      .resize({ width: 1600, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    return `data:image/webp;base64,${image.toString("base64")}`;
  }
  const type = MEDIA_TYPES[extension];
  return type && `data:${type};base64,${Buffer.from(content).toString("base64")}`;
}

async function renderPreview(files, slug) {
  const produce = files.get(`${slug}/index.html`);
  if (!produce) throw new Error(`見つかりません: ${slug}`);
  const read = (path) => files.get(path.slice(1))();
  let html = await produce();
  html = html.replace(/<script src="[^"]*\/back\.js"[^>]*><\/script>/, "");
  html = await replaceAsync(
    html,
    /<link rel="stylesheet" href="(\/_site\/[^"]+)" \/>/g,
    async (_, path) => `<style>${await read(path)}</style>`,
  );
  html = await replaceAsync(
    html,
    /<script type="module" src="(\/_site\/[^"]+)"><\/script>/g,
    async (_, path) => `<script type="module">${await read(path)}</script>`,
  );
  html = html.replace(
    /\/_site\/mermaid-([\d.]+)\//,
    "https://cdn.jsdelivr.net/npm/mermaid@$1/dist/",
  );
  html = html.replace(/ href="\/(?!\/)/g, ` href="${ORIGIN}/`);
  return replaceAsync(html, / src="([^":]+)"/g, async (original, url) => {
    const path = posix.join(slug, decodeURIComponent(url)).normalize("NFC");
    const uri = files.has(path) && (await toDataUri(path, await files.get(path)()));
    return uri ? ` src="${uri}"` : original;
  });
}

const [name, output] = process.argv.slice(2);
if (!name || !output) {
  console.error(
    "使い方: node scripts/preview-artifact.mjs <content/artifacts内の名前> <出力先.html>",
  );
  process.exit(1);
}

const entryName = basename(name);
const isDirectory = (await stat(join("content/artifacts", entryName))).isDirectory();
const { slug } = parseEntryName(entryName, isDirectory);
const files = await generateSite({
  root: process.cwd(),
  content: "content/artifacts",
  includeDrafts: true,
});
const html = await renderPreview(files, slug);
await writeFile(output, html);
console.log(`${output} (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MB)`);
