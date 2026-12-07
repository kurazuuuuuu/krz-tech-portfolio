import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { generateSite } from "./site.js";

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "text/xml; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".gif": "image/gif",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
};

async function respond(files, req, res) {
  const { pathname } = new URL(req.url, "http://localhost");
  const path = decodeURIComponent(pathname).slice(1);
  if (path.endsWith("/.md")) {
    res.writeHead(301, { Location: pathname.replace(/\/\.md$/, ".md") }).end();
    return;
  }
  const markdown = path.replace(/\/$/, ".md");
  if (
    path.endsWith("/") &&
    files.has(markdown) &&
    /text\/markdown/i.test(req.headers.accept ?? "")
  ) {
    const body = await files.get(markdown)();
    res
      .writeHead(200, { "Content-Type": "text/markdown; charset=utf-8", Vary: "Accept" })
      .end(body);
    return;
  }
  if (files.has(`${path}/index.html`)) {
    res.writeHead(301, { Location: `${pathname}/` }).end();
    return;
  }
  const requested = path === "" || path.endsWith("/") ? `${path}index.html` : path;
  const found = files.has(requested);
  const file = found ? requested : "404.html";
  const body = await files.get(file)();
  res
    .writeHead(found ? 200 : 404, {
      "Content-Type": CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Cache-Control": "no-store",
    })
    .end(body);
}

export async function writeSite(files, directory) {
  await rm(directory, { recursive: true, force: true });
  for (const [file, produce] of files) {
    const path = join(directory, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, await produce());
  }
}

export function artifacts() {
  let config;
  const generate = (includeDrafts) =>
    generateSite({
      root: config.root,
      content: join(config.root, "content/artifacts"),
      includeDrafts,
    });
  return {
    name: "artifacts",
    configResolved(resolved) {
      config = resolved;
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.headers.host?.startsWith("artifacts.")) return next();
        try {
          await respond(await generate(true), req, res);
        } catch (error) {
          next(error);
        }
      });
    },
    async closeBundle() {
      if (config.command !== "build") return;
      await writeSite(await generate(false), join(config.root, "dist-artifacts"));
    },
  };
}
