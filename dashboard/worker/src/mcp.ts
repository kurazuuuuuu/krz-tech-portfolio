import { z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { AppError, serializeError } from "@krz/observability";
import type { AppEnv, Env } from "./env";
import { DraftCreate, DraftUpdate } from "./schemas";
import * as postsStore from "./store/posts";
import { dispatchDeploy } from "./deploy";

type Json = Record<string, unknown>;
type Scope = "read" | "write";

interface Tool {
  name: string;
  write?: boolean;
  description: string;
  input: z.ZodType;
  run: (env: Env, args: unknown, actor: string, scope: Scope) => Promise<unknown>;
}

const WithId = z.object({ id: z.string().min(1) });

const tools: Tool[] = [
  {
    name: "list_posts",
    description: "記事の一覧を取得する。下書きと公開状態の概要を含む。",
    input: z.object({
      cursor: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    run: (env, args) => postsStore.listPosts(env.DB, args as { cursor?: string; limit?: number }),
  },
  {
    name: "get_post",
    description: "記事を下書きリビジョン・公開リビジョン付きで取得する。",
    input: WithId,
    run: (env, args) => postsStore.getPost(env.DB, (args as { id: string }).id),
  },
  {
    name: "create_draft",
    write: true,
    description:
      "記事の下書きを作成する。format は markdown か html。slug は英小文字・数字・ハイフン。",
    input: DraftCreate,
    run: (env, args, actor) =>
      postsStore.createDraft(env.DB, args as postsStore.DraftFields, actor),
  },
  {
    name: "update_draft",
    write: true,
    description:
      "記事の下書きを保存する。楽観ロックのため get_post で得た updated_at を base_updated_at に渡す。",
    input: DraftUpdate.extend({ id: z.string().min(1) }),
    run: (env, args, actor) => {
      const { id, ...rest } = args as { id: string } & Parameters<typeof postsStore.updateDraft>[2];
      return postsStore.updateDraft(env.DB, id, rest, actor);
    },
  },
  {
    name: "delete_draft",
    write: true,
    description:
      "下書きを削除する。公開済みの記事は非公開になり、公開スナップショットから除かれる。",
    input: WithId,
    run: async (env, args, actor) => {
      const id = (args as { id: string }).id;
      const result = await postsStore.deletePost(env.DB, id, "api_token", actor);
      if (result.event) await dispatchDeploy(env, result.event.seq, nullLogger());
      return result;
    },
  },
  {
    name: "publish_post",
    write: true,
    description: "記事の現在の下書きリビジョンを公開する。公開後にデプロイが起動する。",
    input: WithId,
    run: async (env, args, actor) => {
      const id = (args as { id: string }).id;
      const event = await postsStore.publishPost(env.DB, id, "api_token", actor);
      await dispatchDeploy(env, event.seq, nullLogger());
      return { event: await postsStore.getBuildEvent(env.DB, event.seq) };
    },
  },
];

function nullLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    audit: () => {},
    httpRequest: () => {},
  } as unknown as Parameters<typeof dispatchDeploy>[2];
}

const describe = (tool: Tool) => {
  const { $schema: _schema, ...inputSchema } = z.toJSONSchema(tool.input, {
    io: "input",
    unrepresentable: "any",
  }) as Json;
  return { name: tool.name, description: tool.description, inputSchema };
};

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

const rpcResult = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: unknown, code: number, message: string) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

function errorText(error: unknown) {
  if (error instanceof AppError) {
    if (error.code === "validation_failed") {
      const errors = (error.extensions.errors ?? []) as { pointer: string; detail: string }[];
      return errors.length
        ? errors.map((e) => `${e.pointer}: ${e.detail}`).join(" / ")
        : error.detail;
    }
    return error.detail;
  }
  if (error instanceof z.ZodError) {
    return error.issues
      .map((issue) => `${issue.path.join(".") || "入力"}: ${issue.message}`)
      .join(" / ");
  }
  return serializeError(error).message as string;
}

export async function handleMcp(c: Context<AppEnv>): Promise<Response> {
  if (c.req.method !== "POST") {
    throw new AppError("method_not_allowed", "MCP は POST で呼び出してください。", {
      headers: { Allow: "POST" },
    });
  }
  const actor = c.get("actor");
  if (!actor || actor.type !== "api_token") {
    throw new AppError("unauthenticated", "API トークンを付けて再試行してください。");
  }
  const scope: Scope = actor.scope ?? "read";
  let message: Json;
  try {
    message = (await c.req.json()) as Json;
  } catch {
    return c.json(rpcError(null, -32700, "JSON を読めませんでした。"), 400);
  }
  const id = message.id ?? null;
  const method = message.method;
  const params = (message.params ?? {}) as Json;

  if (
    method === "notifications/initialized" ||
    (typeof method === "string" && method.startsWith("notifications/"))
  ) {
    return new Response(null, { status: 202 });
  }
  if (method === "initialize") {
    return c.json(
      rpcResult(id, {
        protocolVersion: SUPPORTED_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "krz-tech-cms", version: "1.0.0" },
      }),
      200,
    );
  }
  if (method === "ping") return c.json(rpcResult(id, {}), 200);
  if (method === "tools/list") {
    const visible = tools.filter((tool) => !tool.write || scope === "write").map(describe);
    return c.json(rpcResult(id, { tools: visible }), 200);
  }
  if (method === "tools/call") {
    const name = params.name;
    const tool = tools.find((entry) => entry.name === name);
    if (!tool)
      return c.json(
        rpcResult(id, {
          content: [{ type: "text", text: "そのツールはありません。" }],
          isError: true,
        }),
        200,
      );
    if (tool.write && scope !== "write") {
      return c.json(
        rpcResult(id, {
          content: [
            {
              type: "text",
              text: "このトークンは読み取り専用のため、書き込みツールは使えません。",
            },
          ],
          isError: true,
        }),
        200,
      );
    }
    const parsed = tool.input.safeParse(params.arguments ?? {});
    if (!parsed.success) {
      return c.json(
        rpcResult(id, {
          content: [{ type: "text", text: "入力が正しくない: " + errorText(parsed.error) }],
          isError: true,
        }),
        200,
      );
    }
    try {
      const result = await tool.run(c.env, parsed.data, actor.id, scope);
      if (tool.write) {
        const data = parsed.data as { id?: string };
        const created = result as { id?: string } | null;
        const actions: Record<string, string> = {
          create_draft: "post.create",
          update_draft: "post.update",
          delete_draft: "post.delete",
          publish_post: "post.publish",
        };
        c.get("logger").audit({
          actorType: "api_token",
          actorId: actor.id,
          action: actions[tool.name] ?? tool.name,
          targetType: "post",
          targetId: data.id ?? created?.id ?? "",
          result: "success",
        });
      }
      return c.json(
        rpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
          isError: false,
        }),
        200,
      );
    } catch (error) {
      if (error instanceof AppError && error.code === "conflict") {
        return c.json(
          rpcResult(id, {
            content: [
              {
                type: "text",
                text: `${error.detail} 最新の内容: ${JSON.stringify(error.extensions.current)}`,
              },
            ],
            isError: true,
          }),
          200,
        );
      }
      c.get("logger").warn("http_error", "mcp tool failed", {
        code: error instanceof AppError ? error.code : "internal_error",
      });
      return c.json(
        rpcResult(id, { content: [{ type: "text", text: errorText(error) }], isError: true }),
        200,
      );
    }
  }
  return c.json(rpcError(id, -32601, "このメソッドはありません。"), 200);
}
