import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";

const FRONTMATTER = /^\s*---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)??---[ \t]*(?:\r?\n|$)/;
const MEDIA_PATTERNS = [
  /!\[[^\]]*\]\(([^)\s]+)/g,
  /<img\b[^>]*\bsrc\s*=\s*"([^"]+)"/gi,
  /<img\b[^>]*\bsrc\s*=\s*'([^']+)'/gi,
];
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function yamlString(value) {
  return JSON.stringify(String(value));
}

function sameList(a, b) {
  if (a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

function preservesRawSource(raw, match, revision) {
  let data = {};
  if (match) {
    try {
      data = parseYaml(match[1] ?? "") ?? {};
    } catch {
      data = {};
    }
  }
  const withoutFm = match ? raw.slice(match[0].length) : raw;
  const heading = /^\s*#\s+(.+?)\s*$/m.exec(withoutFm);
  const rawTitle =
    data.title !== undefined ? String(data.title) : heading ? heading[1].trim() : null;
  if (rawTitle !== revision.title) return false;
  const rawAuthor = data.author ? String(data.author).trim().toLowerCase() : null;
  if (rawAuthor !== (revision.author ?? null)) return false;
  const rawTags = [data.tags ?? []].flat().map(String);
  if (!sameList(rawTags, Array.isArray(revision.tags) ? revision.tags : [])) return false;
  const rawUpdated =
    data.updated !== undefined && data.updated !== null ? String(data.updated) : null;
  const expectedUpdated =
    revision.updated && revision.updated !== revision.date ? revision.updated : null;
  if (rawUpdated !== expectedUpdated) return false;
  const rawPinned = ![undefined, null, false].includes(data.pinned);
  if (rawPinned !== Boolean(revision.pinned)) return false;
  return true;
}

export function buildMarkdownSource(revision) {
  const raw = String(revision.markdown ?? "");
  const match = FRONTMATTER.exec(raw);
  // 移行済みの既存記事は、列が元の本文と一致している限り元のソースをそのまま使う。
  if (preservesRawSource(raw, match, revision)) return raw;
  const body = (match ? raw.slice(match[0].length) : raw)
    .replace(/^\s*\r?\n/, "")
    .replace(/^#\s+.*(?:\r?\n)+/, "")
    .trim();
  const lines = ["---"];
  if (revision.title) lines.push(`title: ${yamlString(revision.title)}`);
  if (revision.author) lines.push(`author: ${revision.author}`);
  if (Array.isArray(revision.tags) && revision.tags.length) {
    lines.push(`tags: [${revision.tags.map((tag) => yamlString(tag)).join(", ")}]`);
  }
  if (revision.updated && revision.updated !== revision.date)
    lines.push(`updated: ${revision.updated}`);
  if (revision.pinned) lines.push("pinned: true");
  lines.push("---");
  return `${lines.join("\n")}\n${body}\n`;
}

export function extractMediaFilenames(content) {
  const names = new Set();
  if (!content) return [];
  const add = (raw) => {
    if (!raw) return;
    const base = raw.split(/[?#]/)[0].split("/").pop();
    if (!base) return;
    try {
      names.add(decodeURIComponent(base));
    } catch {
      names.add(base);
    }
  };
  for (const pattern of MEDIA_PATTERNS) {
    for (const match of String(content).matchAll(pattern)) add(match[1]);
  }
  return [...names];
}

export async function materializeBundle(bundle, { fetchBinary, targetRoot } = {}) {
  const directory = await mkdtemp(
    targetRoot ? join(targetRoot, "artifacts-cms-") : join(tmpdir(), "artifacts-cms-"),
  );
  const mediaById = new Map((bundle.media ?? []).map((media) => [media.id, media]));
  const mediaByFilename = new Map((bundle.media ?? []).map((media) => [media.filename, media]));
  const fetched = new Map();
  const loadMedia = async (media) => {
    if (!fetched.has(media.id)) {
      const bytes = await fetchBinary(media);
      fetched.set(media.id, bytes);
    }
    return fetched.get(media.id);
  };
  for (const post of bundle.posts ?? []) {
    if (!SLUG_PATTERN.test(post.slug ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(post.date ?? "")) {
      throw new Error(`artifacts: CMS の記事の slug/date が不正です: ${post.slug}`);
    }
    const entryDir = join(directory, `${post.date}-${post.slug}`);
    await mkdir(entryDir, { recursive: true });
    const format = post.format === "html" ? "html" : "markdown";
    const content = format === "html" ? String(post.html ?? "") : String(post.markdown ?? "");
    if (format === "html") {
      await writeFile(join(entryDir, "index.html"), content);
    } else {
      await writeFile(join(entryDir, "index.md"), buildMarkdownSource(post));
    }
    if (post.content_hash) {
      await writeFile(join(entryDir, ".content-hash"), String(post.content_hash));
    }
    const filenames = new Set(extractMediaFilenames(content));
    if (post.thumbnail) filenames.add(String(post.thumbnail).split(/[?#]/)[0].split("/").pop());
    for (const filename of filenames) {
      if (
        !filename ||
        filename.includes("/") ||
        filename.includes("\\") ||
        filename.startsWith(".")
      )
        continue;
      const media = mediaByFilename.get(filename);
      if (!media) continue;
      const bytes = await loadMedia(media);
      if (bytes) await writeFile(join(entryDir, filename), bytes);
    }
  }
  // 参照されなかったメディアも含めて未使用警告を避ける
  void mediaById;
  return {
    directory,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
}

export async function fetchCmsBundle({ apiOrigin, token, seq, fetchImpl = fetch }) {
  const origin = apiOrigin.replace(/\/+$/, "");
  const query = seq ? `?seq=${encodeURIComponent(seq)}` : "";
  const response = await fetchImpl(`${origin}/api/build/bundle${query}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(
      `artifacts: ビルド用 API から公開スナップショットを取得できませんでした (${response.status})`,
    );
  }
  const bundle = await response.json();
  const fetchBinary = async (media) => {
    const url = media.download_url.startsWith("http")
      ? media.download_url
      : `${origin}${media.download_url}`;
    const mediaResponse = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!mediaResponse.ok) {
      throw new Error(
        `artifacts: メディアを取得できませんでした: ${media.filename} (${mediaResponse.status})`,
      );
    }
    return new Uint8Array(await mediaResponse.arrayBuffer());
  };
  return { bundle, fetchBinary };
}

export function renderRedirectMap(redirects = []) {
  const lines = ["map $uri $redirect_target {", '  default "";'];
  const valid = redirects
    .filter(
      (redirect) =>
        SLUG_PATTERN.test(redirect.from ?? "") &&
        SLUG_PATTERN.test(redirect.to ?? "") &&
        redirect.from !== redirect.to,
    )
    .toSorted((a, b) => b.from.length - a.from.length);
  for (const redirect of valid) {
    lines.push(`  ~^/${redirect.from}(?:/|\\.md$|$) /${redirect.to}/;`);
  }
  lines.push("}");
  return `${lines.join("\n")}\n`;
}
