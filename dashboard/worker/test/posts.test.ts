import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { AppError } from "@krz/observability";
import * as store from "../src/store/posts.ts";
import { todayIn } from "../src/util.ts";
import { api, dash, issueReadToken, issueWriteToken } from "./helpers.ts";

const BASE = {
  slug: "first-post",
  title: "First Post",
  date: "2026-12-07",
  format: "markdown" as const,
};

async function create(overrides: Record<string, unknown> = {}) {
  return store.createDraft(env.DB, { ...BASE, ...overrides } as store.DraftFields, "user-1");
}

async function expectAppError(promise: Promise<unknown>, code: string): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return error as AppError;
  }
  throw new Error(`expected AppError ${code}`);
}

describe("posts store", () => {
  it("keeps revisions immutable and publishing only switches the published pointer", async () => {
    const post = await create({ markdown: "Body one" });
    const firstRevisionId = post.draft.id;
    const event1 = await store.publishPost(env.DB, post.id, "access", "user-1");
    expect(event1.seq).toBe(1);
    expect(event1.action).toBe("publish");
    expect(event1.build_status).toBe("pending");

    const before = await store.getPost(env.DB, post.id);
    const updated = await store.updateDraft(
      env.DB,
      post.id,
      { base_updated_at: before.updated_at, markdown: "Body two", title: "Second Title" },
      "user-1",
    );
    expect(updated.draft.id).not.toBe(firstRevisionId);
    expect(updated.published?.id).toBe(firstRevisionId);
    expect(updated.published?.title).toBe("First Post");

    const revisions = await env.DB.prepare("SELECT * FROM revisions WHERE id = ?")
      .bind(firstRevisionId)
      .first<{
        title: string;
        markdown: string;
      }>();
    expect(revisions).toMatchObject({ title: "First Post", markdown: "Body one" });

    const latestBeforePublish = await store.resolveSnapshot(env.DB, "https://api.krz-tech.net");
    expect(latestBeforePublish.seq).toBe(1);
    expect(latestBeforePublish.posts[0].title).toBe("First Post");

    const event2 = await store.publishPost(env.DB, post.id, "api_token", "agent");
    expect(event2.seq).toBe(2);
    expect(event2.actor_type).toBe("api_token");
    expect(event2.actor_id).toBe("agent");

    const snapshot1 = await store.resolveSnapshot(env.DB, "https://api.krz-tech.net", 1);
    const snapshot2 = await store.resolveSnapshot(env.DB, "https://api.krz-tech.net", 2);
    expect(snapshot1.posts[0].title).toBe("First Post");
    expect(snapshot2.posts[0].title).toBe("Second Title");
  });

  it("rejects stale draft updates with 409 conflict and returns current state", async () => {
    const post = await create({ markdown: "Body" });
    const saved = await store.updateDraft(
      env.DB,
      post.id,
      { base_updated_at: post.updated_at, markdown: "New body" },
      "user-1",
    );
    const error = await expectAppError(
      store.updateDraft(
        env.DB,
        post.id,
        { base_updated_at: post.updated_at, markdown: "Stale" },
        "user-1",
      ),
      "conflict",
    );
    expect(error.extensions.current).toMatchObject({ id: post.id, updated_at: saved.updated_at });
    expect((error.extensions.current as { draft: { markdown: string } }).draft.markdown).toBe(
      "New body",
    );
  });

  it("allows only one of two concurrent draft updates with the same base_updated_at", async () => {
    const post = await create({ markdown: "base" });
    const results = await Promise.allSettled([
      store.updateDraft(
        env.DB,
        post.id,
        { base_updated_at: post.updated_at, markdown: "first" },
        "user-1",
      ),
      store.updateDraft(
        env.DB,
        post.id,
        { base_updated_at: post.updated_at, markdown: "second" },
        "user-1",
      ),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(AppError);
    expect(((rejected[0] as PromiseRejectedResult).reason as AppError).code).toBe("conflict");
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM revisions WHERE post_id = ?")
      .bind(post.id)
      .first<{ n: number }>();
    expect(count?.n).toBe(2);
  });

  it("validates slugs and refuses published slug collisions", async () => {
    for (const slug of ["../secret", "Bad Slug", "a/b", "bad\\slug", "tab\tchar"]) {
      const error = await expectAppError(create({ slug }), "validation_failed");
      expect((error.extensions.errors ?? [])[0]).toMatchObject({ pointer: "#/slug" });
    }
    const post = await create({ slug: "dup-slug" });
    await store.publishPost(env.DB, post.id, "access", "user-1");
    const error = await expectAppError(create({ slug: "dup-slug" }), "slug_taken");
    expect(error.code).toBe("slug_taken");
  });

  it("validates date pairs, auto-updates updated in Asia/Tokyo and allows future dates", async () => {
    const invalid = await expectAppError(
      create({ date: "2026-12-08", updated: "2026-12-07" }),
      "validation_failed",
    );
    expect((invalid.extensions.errors ?? [])[0]).toMatchObject({ pointer: "#/updated" });
    const badDate = await expectAppError(
      create({ slug: "bad-date", date: "2026-02-30" }),
      "validation_failed",
    );
    expect((badDate.extensions.errors ?? [])[0]).toMatchObject({ pointer: "#/date" });

    const post = await create({ slug: "date-auto", date: "2026-12-07", markdown: "before" });
    expect(post.draft.updated).toBe("2026-12-07");
    const edited = await store.updateDraft(
      env.DB,
      post.id,
      { base_updated_at: post.updated_at, markdown: "after" },
      "user-1",
    );
    expect(edited.draft.updated).toBe(todayIn("Asia/Tokyo"));

    const future = await create({ slug: "future-post", date: "2099-01-01" });
    expect(future.draft.date).toBe("2099-01-01");
    expect(future.draft.updated).toBe("2099-01-01");
  });

  it("syncs HTML article metadata both ways", async () => {
    const html =
      '<!doctype html><html><head><title>Old Title</title><meta name="description" content="Old desc"><meta name="artifacts-author" content="ai"><meta name="keywords" content="a, b"></head><body><main><p>hi</p></main></body></html>';
    const post = await create({ slug: "html-post", format: "html", html, title: "New Title" });
    expect(post.kind).toBe("html");
    expect(post.draft.title).toBe("New Title");
    expect(post.draft.description).toBe("Old desc");
    expect(post.draft.tags).toEqual(["a", "b"]);
    expect(post.draft.author).toBe("ai");
    expect(post.draft.html).toContain("<title>New Title</title>");
    expect(post.draft.html).toContain('name="artifacts-author" content="ai"');
    const edited = await store.updateDraft(
      env.DB,
      post.id,
      { base_updated_at: post.updated_at, description: "New desc", title: "Changed" },
      "user-1",
    );
    expect(edited.draft.html).toContain('name="description" content="New desc"');
    expect(edited.draft.html).toContain("<title>Changed</title>");
  });

  it("flattens redirects and prevents cycles when slugs change", async () => {
    const post = await create({ slug: "old-slug" });
    await store.publishPost(env.DB, post.id, "access", "user-1");
    let current = await store.getPost(env.DB, post.id);
    current = await store.updateDraft(
      env.DB,
      post.id,
      { base_updated_at: current.updated_at, slug: "mid-slug" },
      "user-1",
    );
    expect(current.published?.slug).toBe("old-slug");
    expect(current.draft.slug).toBe("mid-slug");
    await store.publishPost(env.DB, post.id, "access", "user-1");
    current = await store.getPost(env.DB, post.id);
    current = await store.updateDraft(
      env.DB,
      post.id,
      { base_updated_at: current.updated_at, slug: "new-slug" },
      "user-1",
    );
    await store.publishPost(env.DB, post.id, "access", "user-1");
    const snapshot = await store.resolveSnapshot(env.DB, "https://api.krz-tech.net");
    expect(snapshot.redirects).toEqual(
      expect.arrayContaining([
        { from: "old-slug", to: "new-slug" },
        { from: "mid-slug", to: "new-slug" },
      ]),
    );
    expect(snapshot.redirects).toHaveLength(2);

    current = await store.getPost(env.DB, post.id);
    await store.updateDraft(
      env.DB,
      post.id,
      { base_updated_at: current.updated_at, slug: "old-slug" },
      "user-1",
    );
    await expectAppError(
      store.publishPost(env.DB, post.id, "access", "user-1"),
      "validation_failed",
    );
  });

  it("removes redirects when a slug is reused by a new published post", async () => {
    const first = await create({ slug: "reuse-slug" });
    await store.publishPost(env.DB, first.id, "access", "user-1");
    const moved = await store.updateDraft(
      env.DB,
      first.id,
      { base_updated_at: first.updated_at, slug: "moved-slug" },
      "user-1",
    );
    expect(moved.draft.slug).toBe("moved-slug");
    await store.publishPost(env.DB, first.id, "access", "user-1");

    const second = await create({ slug: "reuse-slug", title: "Reused" });
    await store.publishPost(env.DB, second.id, "access", "user-1");
    const snapshot = await store.resolveSnapshot(env.DB, "https://api.krz-tech.net");
    expect(snapshot.posts.find((post) => post.slug === "reuse-slug")?.title).toBe("Reused");
    expect(snapshot.redirects.some((redirect) => redirect.from === "reuse-slug")).toBe(false);
  });

  it("handles delete/unpublish, draft deletion and rollback with historical snapshots", async () => {
    const post = await create({ slug: "lifecycle", markdown: "v1" });
    const event1 = await store.publishPost(env.DB, post.id, "access", "user-1");
    const rev1 = post.draft.id;
    let current = await store.updateDraft(
      env.DB,
      post.id,
      { base_updated_at: post.updated_at, markdown: "v2" },
      "user-1",
    );
    current = await store.updateDraft(
      env.DB,
      post.id,
      { base_updated_at: current.updated_at, markdown: "v3" },
      "user-1",
    );
    const event2 = await store.publishPost(env.DB, post.id, "access", "user-1");
    expect(event2.seq).toBe(2);

    const rollback = await store.rollbackPost(env.DB, post.id, rev1, "access", "user-1");
    expect(rollback.action).toBe("rollback");
    expect((await store.getPost(env.DB, post.id)).published?.markdown).toBe("v1");
    const snapshot2 = await store.resolveSnapshot(env.DB, "https://api.krz-tech.net", 2);
    expect(snapshot2.posts[0].markdown).toBe("v3");

    const deleted = await store.deletePost(env.DB, post.id, "access", "user-1");
    expect(deleted.unpublished).toBe(true);
    expect(deleted.event?.action).toBe("delete");
    const snapshot4 = await store.resolveSnapshot(env.DB, "https://api.krz-tech.net", 4);
    expect(snapshot4.posts).toHaveLength(0);
    const snapshot3 = await store.resolveSnapshot(env.DB, "https://api.krz-tech.net", 3);
    expect(snapshot3.posts).toHaveLength(1);

    const draftOnly = await create({ slug: "draft-only" });
    const draftDeleted = await store.deletePost(env.DB, draftOnly.id, "access", "user-1");
    expect(draftDeleted.unpublished).toBe(false);
    expect(draftDeleted.event).toBeNull();
    await expectAppError(store.getPost(env.DB, draftOnly.id), "not_found");
    expect(event1.seq).toBe(1);
  });

  it("paginates posts with a cursor", async () => {
    for (const [index, slug] of ["post-a", "post-b", "post-c"].entries()) {
      await create({ slug, title: `Post ${index}` });
    }
    const first = await store.listPosts(env.DB, { limit: 2 });
    expect(first.posts).toHaveLength(2);
    expect(first.next_cursor).toBeTruthy();
    const second = await store.listPosts(env.DB, { limit: 2, cursor: first.next_cursor! });
    expect(second.posts).toHaveLength(1);
    expect(second.next_cursor).toBeNull();
    const ids = new Set([...first.posts.map((p) => p.id), ...second.posts.map((p) => p.id)]);
    expect(ids.size).toBe(3);
  });
});

describe("REST contract", () => {
  it("supports create (201 + Location), draft update, conflict 409 and pagination", async () => {
    const created = await dash("POST", "/api/v1/posts", {
      body: { ...BASE, slug: "rest-post", markdown: "hello" },
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("Location")).toBe(`/api/v1/posts/${created.data.id}`);
    const post = created.data;
    const updated = await dash("PUT", `/api/v1/posts/${post.id}/draft`, {
      body: { base_updated_at: post.updated_at, markdown: "updated" },
    });
    expect(updated.status).toBe(200);
    const stale = await dash("PUT", `/api/v1/posts/${post.id}/draft`, {
      body: { base_updated_at: post.updated_at, markdown: "stale" },
    });
    expect(stale.status).toBe(409);
    expect(stale.data.code).toBe("conflict");
    expect(stale.data.current.draft.markdown).toBe("updated");

    const list = await dash("GET", "/api/v1/posts?limit=1");
    expect(list.status).toBe(200);
    expect(list.data.posts).toHaveLength(1);
  });

  it("enforces API token scopes and revocation on the api host", async () => {
    const writeToken = await issueWriteToken("writer");
    const readToken = await issueReadToken("reader");
    const created = await dash("POST", "/api/v1/posts", {
      body: { ...BASE, slug: "agent-post", markdown: "x" },
    });
    // api host requires a bearer token; session cookies are ignored
    const noToken = await dash("GET", "/api/v1/posts", { withSession: true });
    expect(noToken.status).toBe(200); // dashboard host works with session
    const cookieOnly = await api("GET", "/api/v1/posts", {
      headers: { Cookie: "__Host-krz_session=whatever" },
    });
    expect(cookieOnly.status).toBe(401);

    const createdAgent = await api("POST", "/api/v1/posts", {
      token: writeToken.value,
      body: { ...BASE, slug: "agent-created", markdown: "y" },
    });
    expect(createdAgent.status).toBe(201);
    const viaRead = await api("POST", "/api/v1/posts", {
      token: readToken.value,
      body: { ...BASE, slug: "read-denied", markdown: "y" },
    });
    expect(viaRead.status).toBe(403);
    const readList = await api("GET", "/api/v1/posts", { token: readToken.value });
    expect(readList.status).toBe(200);

    // token list never exposes plaintext or hashes
    const tokens = await dash("GET", "/api/v1/tokens");
    expect(tokens.status).toBe(200);
    expect(tokens.text).not.toContain(writeToken.value);
    expect(tokens.text).not.toContain("token_hash");

    await dash("DELETE", `/api/v1/tokens/${writeToken.id}`);
    const afterRevoke = await api("GET", "/api/v1/posts", { token: writeToken.value });
    expect(afterRevoke.status).toBe(401);
    expect(created.status).toBe(201);
  });
});
