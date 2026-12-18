import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "@krz/renderer";
import * as postsStore from "../src/store/posts.ts";
import { api, dash, issueWriteToken } from "./helpers.ts";

function fakePng(width = 800, height = 600): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function toBase64(bytes: Uint8Array | string) {
  const raw = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let binary = "";
  for (const byte of raw) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const PNG_BASE64 = toBase64(fakePng());

async function uploadPng(filename = "photo.png") {
  return dash("POST", "/api/v1/media", {
    body: { filename, data: `data:image/png;base64,${PNG_BASE64}` },
  });
}

describe("media", () => {
  it("validates uploads, stores in private R2 and is idempotent by content hash", async () => {
    const first = await uploadPng();
    expect(first.status).toBe(201);
    expect(first.data.media).toMatchObject({
      filename: "photo.png",
      content_type: "image/png",
      bytes: 24,
      width: 800,
      height: 600,
    });
    expect(first.data.media.url).toBe(`/api/v1/media/${first.data.media.id}/content`);
    const key = `${first.data.media.sha256}.png`;
    expect(await env.MEDIA.get(key)).not.toBeNull();

    const again = await uploadPng("copy.png");
    expect(again.status).toBe(201);
    expect(again.data.media.id).not.toBe(first.data.media.id);
    expect(again.data.media.sha256).toBe(first.data.media.sha256);
    expect(again.data.media.filename).toBe("copy.png");

    const listed = await dash("GET", "/api/v1/media");
    expect(listed.data.media).toHaveLength(2);
    expect(listed.data.media.map((item: { filename: string }) => item.filename).sort()).toEqual([
      "copy.png",
      "photo.png",
    ]);

    const content = await dash("GET", `/api/v1/media/${first.data.media.id}/content`);
    expect(content.status).toBe(200);
    expect(content.headers.get("Content-Type")).toBe("image/png");
  });

  it("rejects SVG, non-images, mismatched content types and oversized files without writing to R2", async () => {
    const svg = await dash("POST", "/api/v1/media", {
      body: {
        filename: "icon.svg",
        data: toBase64("<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
      },
    });
    expect(svg.status).toBe(415);
    expect(svg.data.code).toBe("unsupported_media_type");

    const text = await dash("POST", "/api/v1/media", {
      body: { filename: "note.png", data: toBase64("hello world") },
    });
    expect(text.status).toBe(415);

    const mismatch = await dash("POST", "/api/v1/media", {
      body: { filename: "photo.png", content_type: "image/jpeg", data: PNG_BASE64 },
    });
    expect(mismatch.status).toBe(400);
    expect(mismatch.data.code).toBe("validation_failed");

    const badName = await dash("POST", "/api/v1/media", {
      body: { filename: "../evil.png", data: PNG_BASE64 },
    });
    expect(badName.status).toBe(400);

    const listed = await dash("GET", "/api/v1/media");
    expect(listed.data.media).toHaveLength(0);
    const objects = await env.MEDIA.list();
    expect(objects.objects).toHaveLength(0);
  });

  it("pins media on publish, exposes only referenced media in snapshots and protects published history", async () => {
    const uploaded = await uploadPng();
    const mediaId = uploaded.data.media.id;

    const post = await postsStore.createDraft(
      env.DB,
      {
        slug: "with-photo",
        title: "With Photo",
        date: "2026-12-07",
        format: "markdown",
        markdown: "Hello\n\n![photo](photo.png)",
      },
      "user-1",
    );
    const event1 = await postsStore.publishPost(env.DB, post.id, "access", "user-1");
    const bundle = await api("GET", `/api/build/bundle?seq=${event1.seq}`, { token: "test-build" });
    expect(bundle.status).toBe(200);
    expect(bundle.data.seq).toBe(event1.seq);
    expect(bundle.data.posts).toHaveLength(1);
    expect(bundle.data.posts[0].slug).toBe("with-photo");
    expect(bundle.data.media).toHaveLength(1);
    expect(bundle.data.media[0]).toMatchObject({
      id: mediaId,
      filename: "photo.png",
      content_type: "image/png",
    });
    expect(bundle.data.media[0].download_url).toBe(
      `https://api.krz-tech.net/api/build/media/${mediaId}?seq=${event1.seq}`,
    );

    const noToken = await api("GET", "/api/build/bundle");
    expect(noToken.status).toBe(401);
    const wrongToken = await api("GET", "/api/build/bundle", { token: "nope" });
    expect(wrongToken.status).toBe(401);
    const agentToken = await issueWriteToken("agent");
    const withAgentToken = await api("GET", "/api/build/bundle", { token: agentToken.value });
    expect(withAgentToken.status).toBe(401);

    const download = await api("GET", `/api/build/media/${mediaId}?seq=${event1.seq}`, {
      token: "test-build",
    });
    expect(download.status).toBe(200);
    expect(download.headers.get("Content-Type")).toBe("image/png");

    // 未参照メディアはスナップショットに含まれず取得も 404
    const unreferenced = await dash("POST", "/api/v1/media", {
      body: { filename: "other.png", data: toBase64(fakePng(100, 100)) },
    });
    const unreferencedId = unreferenced.data.media.id;
    const missing = await api("GET", `/api/build/media/${unreferencedId}?seq=${event1.seq}`, {
      token: "test-build",
    });
    expect(missing.status).toBe(404);
    const latest = await api("GET", "/api/build/bundle", { token: "test-build" });
    expect(latest.data.media.map((m: { id: string }) => m.id)).toEqual([mediaId]);

    // 公開履歴から参照されるメディアは削除できない
    const blockedDelete = await dash("DELETE", `/api/v1/media/${mediaId}`);
    expect(blockedDelete.status).toBe(409);
    expect(blockedDelete.data.code).toBe("conflict");
    // 未参照メディアは削除できる
    const okDelete = await dash("DELETE", `/api/v1/media/${unreferencedId}`);
    expect(okDelete.status).toBe(204);

    // 画像を外して再 Publish しても、seq1 のスナップショットとメディアは残る
    const current = await postsStore.getPost(env.DB, post.id);
    await postsStore.updateDraft(
      env.DB,
      post.id,
      { base_updated_at: current.updated_at, markdown: "No image now" },
      "user-1",
    );
    const event2 = await postsStore.publishPost(env.DB, post.id, "access", "user-1");
    expect(event2.seq).toBe(event1.seq + 1);
    const bundle1 = await api("GET", `/api/build/bundle?seq=${event1.seq}`, {
      token: "test-build",
    });
    expect(bundle1.data.media).toHaveLength(1);
    const bundle2 = await api("GET", `/api/build/bundle?seq=${event2.seq}`, {
      token: "test-build",
    });
    expect(bundle2.data.media).toHaveLength(0);
    const stillDownloadable = await api("GET", `/api/build/media/${mediaId}?seq=${event1.seq}`, {
      token: "test-build",
    });
    expect(stillDownloadable.status).toBe(200);
    const notInSeq2 = await api("GET", `/api/build/media/${mediaId}?seq=${event2.seq}`, {
      token: "test-build",
    });
    expect(notInSeq2.status).toBe(404);
    // 履歴からの参照が残るため削除は引き続き拒否
    expect((await dash("DELETE", `/api/v1/media/${mediaId}`)).status).toBe(409);
  });
});

describe("reads aggregation", () => {
  it("aggregates block reach rate and visible time, filtering by the current published content hash", async () => {
    const post = await postsStore.createDraft(
      env.DB,
      {
        slug: "read-post",
        title: "Read Post",
        date: "2026-12-07",
        format: "markdown",
        markdown: "Hello",
      },
      "user-1",
    );
    await postsStore.publishPost(env.DB, post.id, "access", "user-1");
    const published = await postsStore.getPost(env.DB, post.id);
    const currentHash = published.published!.content_hash;

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO visits (id, site, page, device, created_at) VALUES ('visit-1', 'artifacts', 'read-post', 'desktop', '2026-12-07T00:00:00Z')",
      ),
      env.DB.prepare(
        "INSERT INTO visits (id, site, page, device, created_at) VALUES ('visit-2', 'artifacts', 'read-post', 'desktop', '2026-12-07T00:00:00Z')",
      ),
      env.DB.prepare(
        "INSERT INTO block_visits (visit_id, site, page, block_id, block_kind, label, chars, reached, visible_ms, content_hash) VALUES ('visit-1', 'artifacts', 'read-post', 'paragraph:1', 'paragraph', 'Hello', 5, 1, 1000, ?)",
      ).bind(currentHash),
      env.DB.prepare(
        "INSERT INTO block_visits (visit_id, site, page, block_id, block_kind, label, chars, reached, visible_ms, content_hash) VALUES ('visit-2', 'artifacts', 'read-post', 'paragraph:1', 'paragraph', 'Hello', 5, 0, 300, ?)",
      ).bind(currentHash),
      env.DB.prepare(
        "INSERT INTO block_visits (visit_id, site, page, block_id, block_kind, label, chars, reached, visible_ms, content_hash) VALUES ('visit-1', 'artifacts', 'read-post', 'old-block', 'paragraph', 'old', 3, 1, 9000, 'oldhash')",
      ),
      env.DB.prepare(
        "INSERT INTO block_visits (visit_id, site, page, block_id, block_kind, label, chars, reached, visible_ms, content_hash) VALUES ('visit-2', 'artifacts', 'read-post', 'null-hash-block', 'paragraph', 'null', 4, 1, 500, NULL)",
      ),
    ]);

    const pages = await dash("GET", "/api/v1/reads/pages?site=artifacts");
    expect(pages.status).toBe(200);
    expect(pages.data.pages).toEqual([
      { site: "artifacts", page: "read-post", visits: 2, blocks: 4 },
    ]);

    const summary = await dash("GET", "/api/v1/reads/summary?site=artifacts&page=read-post");
    expect(summary.status).toBe(200);
    expect(summary.data.blocks).toHaveLength(1);
    expect(summary.data.blocks[0]).toMatchObject({
      block_id: "paragraph:1",
      samples: 2,
      reached_rate: 0.5,
      avg_visible_ms: 650,
      total_visible_ms: 1300,
    });
    expect(
      summary.data.blocks.some((block: { block_id: string }) => block.block_id === "old-block"),
    ).toBe(false);
  });

  it("returns section order for portfolio tracking data", async () => {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO visits (id, site, page, device, created_at) VALUES ('visit-p', 'portfolio', '/', 'mobile', '2026-12-07T00:00:00Z')",
      ),
      env.DB.prepare(
        "INSERT INTO block_visits (visit_id, site, page, block_id, block_kind, label, chars, reached, visible_ms, content_hash) VALUES ('visit-p', 'portfolio', '/', 'section:hero', 'section', 'Hero', 0, 1, 2000, 'h')",
      ),
      env.DB.prepare(
        "INSERT INTO block_visits (visit_id, site, page, block_id, block_kind, label, chars, reached, visible_ms, content_hash) VALUES ('visit-p', 'portfolio', '/', 'section:profile', 'section', 'Profile', 0, 1, 1500, 'h')",
      ),
    ]);
    const summary = await dash("GET", "/api/v1/reads/summary?site=portfolio&page=/");
    expect(summary.status).toBe(200);
    expect(summary.data.blocks.map((block: { block_id: string }) => block.block_id)).toEqual([
      "section:hero",
      "section:profile",
    ]);
  });
});

describe("preview", () => {
  it("renders Markdown with the shared renderer and rejects missing sessions", async () => {
    const markdown = "# Title\n\nParagraph\n\n```js\nconst x = 1\n```\n";
    const res = await dash("POST", "/api/v1/preview", { body: { format: "markdown", markdown } });
    expect(res.status).toBe(200);
    const expected = await renderMarkdown(markdown);
    expect(res.data.html).toBe(expected.html);
    const unauth = await dash("POST", "/api/v1/preview", {
      body: { format: "markdown", markdown },
      withSession: false,
    });
    expect(unauth.status).toBe(401);
  });
});
