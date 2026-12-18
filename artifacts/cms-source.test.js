import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { buildMarkdownSource, materializeBundle, renderRedirectMap } from "./cms-source.js";
import { collectEntries } from "./entries.js";
import { describeEntry } from "./describe.js";
import { renderMarkdown } from "./markdown.js";
import { generateSite } from "./site.js";

const root = process.cwd();
const fixtureDir = join(root, "content/artifacts");
const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()();
});

async function fixtureBundle() {
  const entries = await collectEntries(fixtureDir);
  const described = await Promise.all(entries.map((entry) => describeEntry(entry)));
  const mediaFiles = new Map();
  const media = [];
  const posts = [];
  for (const entry of described) {
    if (!["md", "html"].includes(entry.category)) continue;
    for (const file of entry.files) {
      const filename = file.name.split("/").pop();
      if (!mediaFiles.has(filename)) mediaFiles.set(filename, file.path);
      if (!media.some((item) => item.filename === filename)) {
        media.push({ id: filename, filename, download_url: `memory://${filename}` });
      }
    }
    const metadata = entry.category === "md" ? await renderMarkdown(entry.source) : {};
    posts.push({
      slug: entry.slug,
      date: entry.date,
      content_hash: "hash0123456789ab",
      title: entry.title,
      author: entry.author ?? null,
      tags: entry.tags ?? [],
      updated: metadata.updated ?? null,
      pinned: Boolean(entry.pinned),
      format: entry.category === "html" ? "html" : "markdown",
      markdown: entry.category === "md" ? entry.source : null,
      html: entry.category === "html" ? entry.source : null,
      thumbnail: entry.thumbnail?.file ? entry.thumbnail.file.name.split("/").pop() : null,
    });
  }
  const fetchBinary = async (item) => {
    const path = mediaFiles.get(item.filename);
    return path ? new Uint8Array(await readFile(path)) : null;
  };
  return { bundle: { seq: 1, posts, media, redirects: [] }, fetchBinary };
}

describe("CMS materialization", () => {
  it("produces the same site output as the fixture entries for the migrated 5 entries", async () => {
    const { bundle, fetchBinary } = await fixtureBundle();
    expect(bundle.posts).toHaveLength(5);
    const materialized = await materializeBundle(bundle, { fetchBinary });
    cleanups.push(materialized.cleanup);
    const fixtureFiles = await generateSite({ root, content: fixtureDir, includeDrafts: false });
    const cmsFiles = await generateSite({
      root,
      content: materialized.directory,
      includeDrafts: false,
    });
    const slugs = bundle.posts.map((post) => post.slug);
    for (const slug of slugs) {
      const expected = String(await fixtureFiles.get(`${slug}/index.html`)());
      const actual = String(await cmsFiles.get(`${slug}/index.html`)());
      const normalizeHash = (html) =>
        html.replace(/ data-read-content-hash="[^"]*"/g, ' data-read-content-hash=""');
      expect(normalizeHash(actual)).toBe(normalizeHash(expected));
      expect(actual).toContain('data-read-content-hash="hash0123456789ab"');
      expect(cmsFiles.has(`${slug}/.content-hash`)).toBe(false);
      if (bundle.posts.find((post) => post.slug === slug).format === "markdown") {
        expect(String(await cmsFiles.get(`${slug}.md`)())).toBe(
          String(await fixtureFiles.get(`${slug}.md`)()),
        );
      }
    }
    expect(String(await cmsFiles.get("feed.xml")())).toBe(
      String(await fixtureFiles.get("feed.xml")()),
    );
    expect(String(await cmsFiles.get("sitemap.xml")())).toBe(
      String(await fixtureFiles.get("sitemap.xml")()),
    );
    expect(String(await cmsFiles.get("index.html")())).toBe(
      String(await fixtureFiles.get("index.html")()),
    );
  });

  it("strips frontmatter and leading H1 when building Markdown sources", () => {
    const source = buildMarkdownSource({
      title: "Title",
      date: "2026-12-07",
      updated: "2026-12-08",
      author: "ai",
      tags: ["a", "b"],
      pinned: true,
      markdown: "---\nauthor: human\n---\n# Old\n\nBody",
    });
    expect(source).toContain('title: "Title"');
    expect(source).toContain("author: ai");
    expect(source).toContain("updated: 2026-12-08");
    expect(source).toContain("pinned: true");
    expect(source).not.toContain("# Old");
    expect(source.endsWith("Body\n")).toBe(true);
  });

  it("renders a redirect map and emits static fallback pages for redirects", async () => {
    const map = renderRedirectMap([
      { from: "a-b", to: "c" },
      { from: "old", to: "new" },
    ]);
    expect(map).toContain("~^/a-b(?:/|\\.md$|$) /c/;");
    expect(map).toContain("~^/old(?:/|\\.md$|$) /new/;");
    expect(map).toContain('default "";');
    const files = await generateSite({
      root,
      content: fixtureDir,
      includeDrafts: false,
      redirects: [{ from: "old-slug", to: "gear-list" }],
    });
    const fallback = String(await files.get("old-slug/index.html")());
    expect(fallback).toContain('http-equiv="refresh"');
    expect(fallback).toContain("url=/gear-list/");
  });
});
