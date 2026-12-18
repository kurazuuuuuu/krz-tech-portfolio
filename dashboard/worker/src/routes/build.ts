import { createRoute, z } from "@hono/zod-openapi";
import { AppError, notFound, unauthenticated } from "@krz/observability";
import type { AppEnv } from "../env";
import { createApp, errors, jsonBody, ok } from "../openapi";
import { BuildStatusInput } from "../schemas";
import * as postsStore from "../store/posts";
import * as mediaStore from "../store/media";
import { safeEqual } from "../util";

export const buildRoutes = createApp();

async function requireBuildToken(
  c: { env: AppEnv["Bindings"]; req: { header: (name: string) => string | undefined } },
  expected: string | undefined,
  label: string,
) {
  const header = c.req.header("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!expected || !token || !(await safeEqual(token, expected))) {
    throw unauthenticated(`${label} が正しくありません。シークレットの設定を確認してください。`);
  }
}

function parseSeq(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === "" || raw === "latest") return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new AppError("validation_failed", "入力内容を確認してください。", {
      extensions: {
        errors: [
          {
            pointer: "#/seq",
            code: "invalid_format",
            detail: "公開番号は 0 以上の整数で指定してください。",
          },
        ],
      },
    });
  }
  return Number(raw);
}

const SnapshotSchema = z.object({
  seq: z.number().int(),
  posts: z.array(z.record(z.string(), z.unknown())),
  media: z.array(z.record(z.string(), z.unknown())),
  redirects: z.array(z.object({ from: z.string(), to: z.string() })),
});

buildRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/build/bundle",
    tags: ["build"],
    summary: "指定した公開番号の公開スナップショットを取得する",
    request: {
      query: z.object({ seq: z.string().max(20).optional() }),
    },
    responses: { 200: ok(SnapshotSchema), ...errors },
  }),
  async (c) => {
    await requireBuildToken(c, c.env.BUILD_TOKEN, "ビルド用トークン");
    const seq = parseSeq(c.req.valid("query").seq);
    const snapshot = await postsStore.resolveSnapshot(c.env.DB, c.env.API_ORIGIN, seq);
    return c.json(snapshot as never, 200);
  },
);

buildRoutes.openapi(
  createRoute({
    method: "get",
    path: "/api/build/media/{id}",
    tags: ["build"],
    summary: "スナップショットに含まれるメディアを取得する",
    request: {
      params: z.object({ id: z.string() }),
      query: z.object({ seq: z.string().max(20).optional() }),
    },
    responses: { 200: { description: "画像バイト列" }, ...errors },
  }),
  async (c) => {
    await requireBuildToken(c, c.env.BUILD_TOKEN, "ビルド用トークン");
    const seq = parseSeq(c.req.valid("query").seq);
    const id = c.req.param("id");
    const snapshot = await postsStore.resolveSnapshot(c.env.DB, c.env.API_ORIGIN, seq);
    const included = snapshot.media.some((media) => media.id === id);
    if (!included) throw notFound("指定したスナップショットに含まれるメディアが見つかりません。");
    const row = await mediaStore.getMedia(c.env.DB, id);
    const object = await mediaStore.readMediaObject(c.env.MEDIA, row);
    const headers = new Headers();
    headers.set("Content-Type", row.content_type);
    headers.set("Cache-Control", "no-store");
    headers.set("ETag", `"${row.sha256}"`);
    return new Response(object.body, { status: 200, headers });
  },
);

buildRoutes.openapi(
  createRoute({
    method: "post",
    path: "/api/build/events/{seq}/status",
    tags: ["build"],
    summary: "ビルド状態を報告する",
    request: { params: z.object({ seq: z.string() }), body: jsonBody(BuildStatusInput) },
    responses: { 200: ok(z.object({ event: z.record(z.string(), z.unknown()) })), ...errors },
  }),
  async (c) => {
    await requireBuildToken(c, c.env.BUILD_CALLBACK_TOKEN, "ビルド状態報告用トークン");
    const seq = parseSeq(c.req.param("seq"));
    if (seq === undefined) {
      throw new AppError("validation_failed", "入力内容を確認してください。", {
        extensions: {
          errors: [
            {
              pointer: "#/seq",
              code: "invalid_format",
              detail: "公開番号は整数で指定してください。",
            },
          ],
        },
      });
    }
    const input = c.req.valid("json");
    const event = await postsStore.reportBuildStatus(
      c.env.DB,
      seq,
      input.status,
      input.build_url ?? null,
    );
    c.get("logger").info("build", "build status updated", {
      seq: event.seq,
      status: event.build_status,
      attempt: event.attempt,
    });
    return c.json({ event: event as unknown as Record<string, unknown> }, 200);
  },
);
