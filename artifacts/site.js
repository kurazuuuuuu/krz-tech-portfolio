import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { requireAuthors } from "./author.js";
import { collectEntries } from "./entries.js";
import { describeEntry } from "./describe.js";
import { renderFooterLinks } from "./footerLinks.js";
import { injectAtHeadStart } from "./html.js";
import { absolutizeLinks } from "./markdownSource.js";
import {
  renderEntryShareImage,
  renderIndexShareImage,
  renderPhotoShareImage,
} from "./shareImage.js";
import {
  INDEX_SHARE_IMAGE,
  markdownPath,
  missingSocialTags,
  ORIGIN,
  pathOf,
  renderSocialTags,
  shareImagePath,
} from "./social.js";
import {
  articlePage,
  feed,
  indexPage,
  NAVIGATION_TRANSITION,
  notFoundPage,
  PORTFOLIO,
  robots,
  sitemap,
  thumbnailPath,
} from "./templates.js";

const SEARCH_TEXT_LIMIT = 20_000;
const FULLSCREEN_MORPH = `${NAVIGATION_TRANSITION}<style>::view-transition{pointer-events:none}::view-transition-group(sheet){animation-duration:.65s;animation-timing-function:cubic-bezier(.45,0,.15,1)}::view-transition-group(home){z-index:1;animation-duration:.65s}::view-transition-image-pair(sheet){overflow:clip}::view-transition-old(sheet),::view-transition-new(sheet){height:100%;object-fit:cover;object-position:top}</style><script>for(const type of["pageswap","pagereveal"])addEventListener(type,({viewTransition})=>{if(!viewTransition)return;const{style}=document.documentElement,reset=()=>{style.viewTransitionName=""};style.viewTransitionName="sheet";viewTransition.finished.then(reset,reset)})</script>`;
const CLIENT_SCRIPTS = ["index.js", "filter.js", "morph.js", "article.js", "back.js"];

async function loadAssets(root, entries) {
  const contents = new Map();
  const tokens = await readFile(join(root, "src/styles/tokens.css"), "utf8");
  contents.set("style.css", tokens + (await readFile(join(root, "artifacts/style.css"), "utf8")));
  for (const name of CLIENT_SCRIPTS) {
    contents.set(name, await readFile(join(root, "artifacts/client", name), "utf8"));
  }
  const search = entries.map(({ slug, text }) => [slug, text.slice(0, SEARCH_TEXT_LIMIT)]);
  contents.set("search.json", JSON.stringify(Object.fromEntries(search)));
  const hash = createHash("sha256")
    .update(JSON.stringify([...contents]))
    .digest("hex")
    .slice(0, 12);
  return { directory: `_site/${hash}`, contents };
}

async function mermaidFiles(root, directory) {
  const dist = join(root, "node_modules/mermaid/dist");
  const chunks = await readdir(join(dist, "chunks/mermaid.esm.min"));
  return ["mermaid.esm.min.mjs", ...chunks.map((name) => `chunks/mermaid.esm.min/${name}`)]
    .filter((name) => name.endsWith(".mjs"))
    .map((name) => [`${directory}/${name}`, () => readFile(join(dist, name))]);
}

const renderThumbnail = (path) =>
  sharp(path)
    .autoOrient()
    .resize(800, 450, { fit: "cover" })
    .flatten({ background: "#ffffff" })
    .webp({ quality: 78 })
    .toBuffer();

async function fromImage(path, render) {
  try {
    return await render(path);
  } catch (cause) {
    throw new Error(`artifacts: 画像を読めません: ${path}`, { cause });
  }
}

async function describe(entry) {
  try {
    return await describeEntry(entry);
  } catch (cause) {
    throw new Error(`artifacts: 読めません: ${entry.date}-${entry.slug}: ${cause.message}`, {
      cause,
    });
  }
}

function publishHtml(site, entry) {
  const { source, backButton, backOffset } = entry;
  if (!backButton) return source;
  const socialTags = renderSocialTags(missingSocialTags(entry));
  const backScript = `<script src="${site.assets}/back.js" data-x="${backOffset.x}" data-y="${backOffset.y}"></script>`;
  return injectAtHeadStart(
    source,
    '<meta charset="utf-8" />' + socialTags + FULLSCREEN_MORPH + backScript,
  );
}

export async function generateSite({ root, content, includeDrafts }) {
  const described = await Promise.all((await collectEntries(content)).map(describe));
  const entries = described.filter((entry) => includeDrafts || !entry.draft);
  requireAuthors(entries);
  const files = new Map();
  const add = (path, produce) => {
    if (files.has(path)) throw new Error(`artifacts: 出力先が重複しています: ${path}`);
    files.set(path, produce);
  };

  const { version } = JSON.parse(
    await readFile(join(root, "node_modules/mermaid/package.json"), "utf8"),
  );
  const mermaidDirectory = `_site/mermaid-${version}`;
  const assets = await loadAssets(root, entries);
  const site = {
    assets: `/${assets.directory}`,
    mermaid: `/${mermaidDirectory}/mermaid.esm.min.mjs`,
    footerLinks: await renderFooterLinks(PORTFOLIO),
  };

  for (const [name, body] of assets.contents) add(`${assets.directory}/${name}`, () => body);
  if (entries.some((entry) => entry.html?.includes('<pre class="mermaid">'))) {
    for (const [path, produce] of await mermaidFiles(root, mermaidDirectory)) add(path, produce);
  }
  add("favicon.ico", () => readFile(join(root, "public/img/favicon.ico")));
  add(INDEX_SHARE_IMAGE, () => renderIndexShareImage(root));
  add("index.html", () => indexPage(site, entries));
  add("404.html", () => notFoundPage(site));
  add("feed.xml", () => feed(entries));
  add("sitemap.xml", () => sitemap(entries));
  add("robots.txt", () => robots());

  for (const [index, entry] of entries.entries()) {
    const around = { newer: entries[index - 1], older: entries[index + 1] };
    add(`${entry.slug}/index.html`, () =>
      entry.category === "html" ? publishHtml(site, entry) : articlePage(site, entry, around),
    );
    if (entry.category === "md") {
      add(markdownPath(entry), () => absolutizeLinks(entry.source, ORIGIN + pathOf(entry)));
    }
    for (const file of entry.files) add(`${entry.slug}/${file.name}`, () => readFile(file.path));
    const photo = entry.thumbnail?.file?.path;
    if (photo) add(thumbnailPath(entry), () => fromImage(photo, renderThumbnail));
    const shareImage = shareImagePath(entry);
    if (shareImage) {
      add(shareImage, () =>
        photo
          ? fromImage(photo, (path) => renderPhotoShareImage(root, path, entry))
          : renderEntryShareImage(root, entry),
      );
    }
  }
  return files;
}
