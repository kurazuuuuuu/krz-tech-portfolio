// 既存の content/artifacts の記事（Markdown / HTML）と参照画像を CMS の下書きへ移行し、Publish する。
// 使い方: KRZ_API_TOKEN=<write token> [KRZ_API_ORIGIN=https://api.krz-tech.net] node scripts/migrate-artifacts.mjs [--dry-run]
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { collectEntries, parseEntryName } from "../artifacts/entries.js";
import { describeEntry } from "../artifacts/describe.js";
import { renderMarkdown } from "../artifacts/markdown.js";

const root = process.cwd();
const apiOrigin = (process.env.KRZ_API_ORIGIN ?? "https://api.krz-tech.net").replace(/\/+$/, "");
const token = process.env.KRZ_API_TOKEN;
const dryRun = process.argv.includes("--dry-run");
const CONTENT = join(root, "content/artifacts");

if (!dryRun && !token) {
  console.error("KRZ_API_TOKEN（write スコープの API トークン）を指定してください。");
  process.exit(1);
}

async function call(method, path, body) {
  const response = await fetch(`${apiOrigin}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error(
      `${method} ${path} failed (${response.status}): ${data?.detail ?? response.statusText}`,
    );
  }
  return data;
}

const entries = await collectEntries(CONTENT);
const described = await Promise.all(entries.map((entry) => describeEntry(entry)));
const targets = described.filter((entry) => ["md", "html"].includes(entry.category));
console.log(`移行対象: ${targets.length} エントリ`);
let failures = 0;

for (const entry of targets) {
  try {
    const { date, slug } = parseEntryName(
      `${dateOf(entry)}-${entry.slug}.${entry.category === "html" ? "html" : "md"}`,
      false,
    );
    const uploaded = [];
    for (const file of entry.files) {
      if (file.category !== "image") {
        console.warn(`  スキップ（画像以外の添付）: ${entry.slug}/${file.name}`);
        continue;
      }
      const bytes = await readFile(file.path);
      const data = bytes.toString("base64");
      if (!dryRun) {
        const result = await call("POST", "/api/v1/media", {
          filename: basename(file.name),
          data: `data:${mimeFor(file.name)};base64,${data}`,
        });
        uploaded.push(result.media.id);
      } else {
        uploaded.push(`dry:${file.name}`);
      }
    }
    const metadata =
      entry.category === "md" ? await renderMarkdown(entry.source) : { updated: undefined };
    const thumbnailFile =
      entry.thumbnail && "file" in entry.thumbnail && entry.thumbnail.file
        ? basename(entry.thumbnail.file.name)
        : null;
    const body = {
      title: entry.title,
      slug,
      date,
      ...(metadata.updated ? { updated: metadata.updated } : {}),
      description: entry.excerpt || null,
      author: entry.author ?? null,
      tags: entry.tags ?? [],
      format: entry.category === "html" ? "html" : "markdown",
      pinned: Boolean(entry.pinned),
      thumbnail: thumbnailFile,
      ...(entry.category === "html" ? { html: entry.source } : { markdown: entry.source }),
    };
    console.log(`  ${dryRun ? "[dry-run] " : ""}${slug}: ${body.format}, media=${uploaded.length}`);
    if (dryRun) continue;
    const created = await call("POST", "/api/v1/posts", body);
    await call("POST", `/api/v1/posts/${created.id}/publish`);
  } catch (error) {
    failures += 1;
    console.error(
      `  失敗: ${entry.slug}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

if (failures) {
  console.error(`${failures} 件の移行に失敗しました。`);
  process.exit(1);
}

function dateOf(entry) {
  return entry.date;
}

function mimeFor(name) {
  const ext = name.toLowerCase().split(".").pop();
  return (
    {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      avif: "image/avif",
    }[ext] ?? "application/octet-stream"
  );
}
