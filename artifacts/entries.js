import { readdir, readFile } from "node:fs/promises";
import { basename, extname, join, relative, sep } from "node:path";

const ENTRY_NAME = /^(\d{4}-\d{2}-\d{2})-(.+)$/;

const CATEGORY_EXTENSIONS = {
  md: ["md"],
  html: ["html"],
  image: ["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"],
  video: ["mp4", "webm", "mov"],
  audio: ["mp3", "wav", "m4a", "ogg", "flac"],
  pdf: ["pdf"],
};
const TEXT_SIZE_LIMIT = 256 * 1024;

const extensionOf = (name) => extname(name).slice(1).toLowerCase();

export function isCalendarDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

export function parseEntryName(name, isDirectory = false) {
  const suffix = isDirectory ? "" : extname(name);
  const match = ENTRY_NAME.exec(suffix ? name.slice(0, -suffix.length) : name);
  if (!match || !isCalendarDate(match[1])) {
    throw new Error(`artifacts: 名前を「2026-12-07-名前」の形にしてください: ${name}`);
  }
  return { date: match[1], slug: match[2].normalize("NFC") };
}

export function categorize(name, content) {
  const extension = extensionOf(name);
  for (const [category, extensions] of Object.entries(CATEGORY_EXTENSIONS)) {
    if (extensions.includes(extension)) return category;
  }
  if (content.length > TEXT_SIZE_LIMIT || content.includes(0)) return "file";
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(content);
    return "code";
  } catch {
    return "file";
  }
}

const isHidden = (path) => path.split(sep).some((part) => part.startsWith("."));

async function describeFile(path, name) {
  const category = categorize(name, await readFile(path));
  return { path, name: name.normalize("NFC"), extension: extensionOf(name), category };
}

async function listFiles(directory) {
  const dirents = await readdir(directory, { recursive: true, withFileTypes: true });
  const paths = dirents
    .filter((dirent) => dirent.isFile())
    .map((dirent) => join(dirent.parentPath, dirent.name))
    .filter((path) => !isHidden(relative(directory, path)))
    .sort((a, b) => a.localeCompare(b, "ja", { numeric: true }));
  return Promise.all(paths.map((path) => describeFile(path, relative(directory, path))));
}

async function readDirectoryEntry(path) {
  const files = await listFiles(path);
  const main = ["index.md", "index.html"]
    .map((name) => files.find((file) => file.name === name))
    .find(Boolean);
  if (!main) return { category: "folder", extension: "folder", main: null, files };
  return {
    category: main.category,
    extension: main.extension,
    main,
    files: files.filter((file) => file !== main),
  };
}

async function readFileEntry(path, slug) {
  const suffix = extname(path);
  const file = await describeFile(path, `${slug}${suffix}`);
  const isPage = ["md", "html"].includes(file.category);
  return {
    category: file.category,
    extension: file.extension || "file",
    main: isPage ? file : null,
    files: isPage ? [] : [file],
  };
}

export async function collectEntries(root) {
  const dirents = await readdir(root, { withFileTypes: true });
  const entries = await Promise.all(
    dirents
      .filter((dirent) => !dirent.name.startsWith("."))
      .map(async (dirent) => {
        const path = join(root, dirent.name);
        const isDirectory = dirent.isDirectory();
        const name = parseEntryName(basename(path), isDirectory);
        const content = isDirectory
          ? await readDirectoryEntry(path)
          : await readFileEntry(path, name.slug);
        return { ...name, ...content };
      }),
  );
  return entries.sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}
