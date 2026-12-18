import { createRoute, z } from "@hono/zod-openapi";
import { AppError, forbidden } from "@krz/observability";
import { renderMarkdownHtml } from "@krz/renderer";
import type { Context } from "hono";
import type { AppEnv } from "../env";
import { createApp, errors, jsonBody, ok } from "../openapi";
import {
  DraftCreate,
  DraftUpdate,
  MediaMetaSchema,
  MediaUpload,
  PostDetailSchema,
  PostListSchema,
  PreviewInput,
  PublishEventSchema,
  RollbackInput,
  TokenCreate,
  TokenMetaSchema,
} from "../schemas";
import * as postsStore from "../store/posts";
import * as mediaStore from "../store/media";
import * as tokenStore from "../store/tokens";
import * as readsStore from "../store/reads";
import { dispatchDeploy } from "../deploy";

function actorOf(c: Context<AppEnv>) {
  const actor = c.get("actor");
  if (!actor) throw new AppError("unauthenticated", "認証情報を付けて再試行してください。");
  return actor;
}

function audit(
  c: Context<AppEnv>,
  actor: { type: string; id: string },
  action: string,
  targetType: string,
  targetId: string,
) {
  c.get("logger").audit({
    actorType: actor.type === "api_token" ? "api_token" : "access",
    actorId: actor.id,
    action,
    targetType,
    targetId,
    result: "success",
  });
}

export const contentRoutes = createApp();

contentRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/v1/posts",
    tags: ["posts"],
    summary: "記事の一覧",
    request: {
      query: z.object({
        cursor: z.string().max(500).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }),
    },
    responses: { 200: ok(PostListSchema), ...errors },
  }),
  async (c) => {
    const query = c.req.valid("query");
    return c.json(await postsStore.listPosts(c.env.DB, query), 200);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "post",
    path: "/api/v1/posts",
    tags: ["posts"],
    summary: "下書きを作成する",
    request: { body: jsonBody(DraftCreate) },
    responses: { 201: ok(PostDetailSchema), ...errors },
  }),
  async (c) => {
    const actor = actorOf(c);
    const post = await postsStore.createDraft(c.env.DB, c.req.valid("json"), actor.id);
    c.header("Location", `/api/v1/posts/${post.id}`);
    return c.json(post, 201);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/v1/posts/{id}",
    tags: ["posts"],
    summary: "記事を取得する",
    request: { params: z.object({ id: z.string() }) },
    responses: { 200: ok(PostDetailSchema), ...errors },
  }),
  async (c) => c.json(await postsStore.getPost(c.env.DB, c.req.param("id")), 200),
);

contentRoutes.openapi(
  createRoute({
    method: "put",
    path: "/api/v1/posts/{id}/draft",
    tags: ["posts"],
    summary: "下書きを保存する",
    request: { params: z.object({ id: z.string() }), body: jsonBody(DraftUpdate) },
    responses: { 200: ok(PostDetailSchema), ...errors },
  }),
  async (c) => {
    const actor = actorOf(c);
    const post = await postsStore.updateDraft(
      c.env.DB,
      c.req.param("id"),
      c.req.valid("json"),
      actor.id,
    );
    return c.json(post, 200);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/v1/posts/{id}/revisions",
    tags: ["posts"],
    summary: "記事のリビジョン履歴",
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: ok(
        z.object({
          revisions: z.array(
            z.object({
              id: z.string(),
              slug: z.string(),
              title: z.string(),
              updated: z.string(),
              created_at: z.string(),
              editor_subject: z.string().nullable(),
            }),
          ),
        }),
      ),
      ...errors,
    },
  }),
  async (c) => {
    const rows = await c.env.DB.prepare(
      "SELECT id, slug, title, updated, created_at, editor_subject FROM revisions WHERE post_id = ? ORDER BY rowid DESC LIMIT 100",
    )
      .bind(c.req.param("id"))
      .all();
    return c.json({ revisions: rows.results as never[] }, 200);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "delete",
    path: "/api/v1/posts/{id}",
    tags: ["posts"],
    summary: "下書きを削除する、または公開記事を非公開にする",
    request: { params: z.object({ id: z.string() }) },
    responses: {
      202: ok(z.object({ event: PublishEventSchema })),
      204: { description: "削除しました" },
      ...errors,
    },
  }),
  async (c) => {
    const actor = actorOf(c);
    const result = await postsStore.deletePost(
      c.env.DB,
      c.req.param("id"),
      actor.type === "api_token" ? "api_token" : "access",
      actor.id,
    );
    if (result.event) {
      audit(c, actor, "post.delete", "post", c.req.param("id"));
      await dispatchDeploy(c.env, result.event.seq, c.get("logger"));
      const event = await postsStore.getBuildEvent(c.env.DB, result.event.seq);
      return c.json({ event }, 202);
    }
    return c.body(null, 204);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "post",
    path: "/api/v1/posts/{id}/publish",
    tags: ["posts"],
    summary: "記事を公開する",
    request: { params: z.object({ id: z.string() }) },
    responses: { 202: ok(z.object({ event: PublishEventSchema })), ...errors },
  }),
  async (c) => {
    const actor = actorOf(c);
    const event = await postsStore.publishPost(
      c.env.DB,
      c.req.param("id"),
      actor.type === "api_token" ? "api_token" : "access",
      actor.id,
    );
    audit(c, actor, "post.publish", "post", c.req.param("id"));
    await dispatchDeploy(c.env, event.seq, c.get("logger"));
    return c.json({ event: await postsStore.getBuildEvent(c.env.DB, event.seq) }, 202);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "post",
    path: "/api/v1/posts/{id}/rollback",
    tags: ["posts"],
    summary: "過去のリビジョンへロールバックする",
    request: { params: z.object({ id: z.string() }), body: jsonBody(RollbackInput) },
    responses: { 202: ok(z.object({ event: PublishEventSchema })), ...errors },
  }),
  async (c) => {
    const actor = actorOf(c);
    const input = c.req.valid("json");
    const event = await postsStore.rollbackPost(
      c.env.DB,
      c.req.param("id"),
      input.revision_id,
      actor.type === "api_token" ? "api_token" : "access",
      actor.id,
    );
    audit(c, actor, "post.rollback", "post", c.req.param("id"));
    await dispatchDeploy(c.env, event.seq, c.get("logger"));
    return c.json({ event: await postsStore.getBuildEvent(c.env.DB, event.seq) }, 202);
  },
);

// ---------- media ----------

contentRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/v1/media",
    tags: ["media"],
    summary: "メディア一覧",
    responses: { 200: ok(z.object({ media: z.array(MediaMetaSchema) })), ...errors },
  }),
  async (c) => c.json({ media: await mediaStore.listMedia(c.env.DB) }, 200),
);

contentRoutes.openapi(
  createRoute({
    method: "post",
    path: "/api/v1/media",
    tags: ["media"],
    summary: "メディアをアップロードする",
    request: { body: jsonBody(MediaUpload) },
    responses: { 201: ok(z.object({ media: MediaMetaSchema })), ...errors },
  }),
  async (c) => {
    const actor = actorOf(c);
    const media = await mediaStore.uploadMedia(
      c.env.DB,
      c.env.MEDIA,
      c.req.valid("json"),
      actor.id,
    );
    audit(c, actor, "media.upload", "media", media.id);
    return c.json({ media }, 201);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/v1/media/{id}/content",
    tags: ["media"],
    summary: "メディアの内容を取得する（認証付き）",
    request: { params: z.object({ id: z.string() }) },
    responses: { 200: { description: "画像バイト列" }, ...errors },
  }),
  async (c) => {
    const row = await mediaStore.getMedia(c.env.DB, c.req.param("id"));
    const object = await mediaStore.readMediaObject(c.env.MEDIA, row);
    const headers = new Headers();
    headers.set("Content-Type", row.content_type);
    headers.set("Cache-Control", "private, no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(object.body, { status: 200, headers });
  },
);

contentRoutes.openapi(
  createRoute({
    method: "delete",
    path: "/api/v1/media/{id}",
    tags: ["media"],
    summary: "メディアを削除する",
    request: { params: z.object({ id: z.string() }) },
    responses: { ...errors, 204: { description: "削除しました" } },
  }),
  async (c) => {
    const actor = actorOf(c);
    await mediaStore.deleteMedia(c.env.DB, c.env.MEDIA, c.req.param("id"));
    audit(c, actor, "media.delete", "media", c.req.param("id"));
    return c.body(null, 204);
  },
);

// ---------- builds ----------

contentRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/v1/builds",
    tags: ["builds"],
    summary: "公開イベントとビルド状態の一覧",
    responses: { 200: ok(z.object({ events: z.array(PublishEventSchema) })), ...errors },
  }),
  async (c) => c.json({ events: await postsStore.listBuildEvents(c.env.DB) }, 200),
);

contentRoutes.openapi(
  createRoute({
    method: "post",
    path: "/api/v1/builds/{seq}/retry",
    tags: ["builds"],
    summary: "失敗したビルドを再実行する",
    request: { params: z.object({ seq: z.string() }) },
    responses: { 202: ok(z.object({ event: PublishEventSchema })), ...errors },
  }),
  async (c) => {
    const actor = actorOf(c);
    const seq = Number(c.req.param("seq"));
    if (!Number.isInteger(seq) || seq < 1) {
      throw new AppError("validation_failed", "入力内容を確認してください。", {
        extensions: {
          errors: [
            {
              pointer: "#/seq",
              code: "invalid_format",
              detail: "公開番号は 1 以上の整数にしてください。",
            },
          ],
        },
      });
    }
    await postsStore.retryBuild(
      c.env.DB,
      seq,
      actor.type === "api_token" ? "api_token" : "access",
      actor.id,
    );
    audit(c, actor, "build.retry", "publish_event", String(seq));
    await dispatchDeploy(c.env, seq, c.get("logger"));
    return c.json({ event: await postsStore.getBuildEvent(c.env.DB, seq) }, 202);
  },
);

// ---------- preview / reads / tokens (dashboard only) ----------

contentRoutes.openapi(
  createRoute({
    method: "post",
    path: "/api/v1/preview",
    tags: ["preview"],
    summary: "本番と同じレンダラーでプレビューする",
    request: { body: jsonBody(PreviewInput) },
    responses: { 200: ok(z.object({ html: z.string() })), ...errors },
  }),
  async (c) => {
    const input = c.req.valid("json");
    if (input.format === "markdown") {
      const html = await renderMarkdownHtml(input.markdown ?? "");
      return c.json({ html }, 200);
    }
    return c.json({ html: input.html ?? "" }, 200);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/v1/reads/pages",
    tags: ["reads"],
    summary: "計測ページの一覧",
    request: { query: z.object({ site: z.enum(["artifacts", "portfolio"]).optional() }) },
    responses: {
      200: ok(
        z.object({
          pages: z.array(
            z.object({
              site: z.string(),
              page: z.string(),
              visits: z.number().int(),
              blocks: z.number().int(),
            }),
          ),
        }),
      ),
      ...errors,
    },
  }),
  async (c) => {
    const { site } = c.req.valid("query");
    return c.json({ pages: await readsStore.listReadPages(c.env.DB, site) }, 200);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/v1/reads/summary",
    tags: ["reads"],
    summary: "ブロック／セクションごとの集計",
    request: {
      query: z.object({
        site: z.enum(["artifacts", "portfolio"]).optional(),
        page: z.string().max(120).optional(),
      }),
    },
    responses: {
      200: ok(
        z.object({
          blocks: z.array(
            z.object({
              site: z.string(),
              page: z.string(),
              block_id: z.string(),
              block_kind: z.string(),
              label: z.string().nullable(),
              chars: z.number().int(),
              content_hash: z.string().nullable(),
              samples: z.number().int(),
              reached_rate: z.number(),
              avg_visible_ms: z.number(),
              total_visible_ms: z.number(),
            }),
          ),
        }),
      ),
      ...errors,
    },
  }),
  async (c) => {
    const query = c.req.valid("query");
    return c.json({ blocks: await readsStore.readSummary(c.env.DB, query) }, 200);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/v1/tokens",
    tags: ["tokens"],
    summary: "API トークン一覧",
    responses: { 200: ok(z.object({ tokens: z.array(TokenMetaSchema) })), ...errors },
  }),
  async (c) => c.json({ tokens: await tokenStore.listTokens(c.env.DB) }, 200),
);

contentRoutes.openapi(
  createRoute({
    method: "post",
    path: "/api/v1/tokens",
    tags: ["tokens"],
    summary: "API トークンを発行する（平文は一度だけ返る）",
    request: { body: jsonBody(TokenCreate) },
    responses: { 201: ok(z.object({ token: TokenMetaSchema, value: z.string() })), ...errors },
  }),
  async (c) => {
    const actor = actorOf(c);
    if (actor.type === "api_token") throw forbidden("API トークンからトークンは発行できません。");
    const issued = await tokenStore.issueToken(c.env.DB, c.req.valid("json"));
    audit(c, actor, "token.issue", "api_token", issued.token.id);
    return c.json(issued, 201);
  },
);

contentRoutes.openapi(
  createRoute({
    method: "delete",
    path: "/api/v1/tokens/{id}",
    tags: ["tokens"],
    summary: "API トークンを失効させる",
    request: { params: z.object({ id: z.string() }) },
    responses: { 200: ok(z.object({ token: TokenMetaSchema })), ...errors },
  }),
  async (c) => {
    const actor = actorOf(c);
    if (actor.type === "api_token") throw forbidden("API トークンからトークンは操作できません。");
    const token = await tokenStore.revokeToken(c.env.DB, c.req.param("id"));
    audit(c, actor, "token.revoke", "api_token", token.id);
    return c.json({ token }, 200);
  },
);

// 未使用の参照を避ける
