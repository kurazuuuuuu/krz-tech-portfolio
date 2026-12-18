import { z } from "zod";
import { Hono } from "hono";
import {
  AppError,
  PROBLEMS,
  createLogger,
  problemResponse,
  newRequestId,
  serializeError,
  validationError,
  zodIssues,
} from "@krz/observability";

export interface Env {
  DB: D1Database;
  INGEST_RATE_LIMIT?: string;
  INGEST_RATE_WINDOW?: string;
  RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

type Site = "artifacts" | "portfolio";

const ALLOWED_ORIGINS: Record<string, Site> = {
  "https://artifacts.krz-tech.net": "artifacts",
  "https://krz-tech.net": "portfolio",
};

const MAX_BODY_BYTES = 64 * 1024;
const MAX_BLOCKS = 200;

const BlockSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[^\u0000-\u001f\u007f"'<>\\]+$/),
  kind: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9_-]+$/),
  label: z.string().max(120).optional(),
  chars: z.number().int().min(0).max(1_000_000),
  reached: z.boolean(),
  visible_ms: z.number().int().min(0).max(86_400_000),
  content_hash: z
    .string()
    .max(64)
    .regex(/^[a-z0-9]*$/)
    .optional(),
});

const PayloadSchema = z.object({
  visit: z
    .string()
    .min(8)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/),
  site: z.enum(["artifacts", "portfolio"]),
  page: z
    .string()
    .min(1)
    .max(120)
    .regex(/^(\/|[a-z0-9][a-z0-9-]*)$/),
  device: z.enum(["mobile", "tablet", "desktop"]),
  blocks: z.array(BlockSchema).min(1).max(MAX_BLOCKS),
});

type Vars = {
  requestId: string;
  logger: ReturnType<typeof createLogger>;
  origin: string | null;
  site: Site | null;
};

export const app = new Hono<{ Bindings: Env; Variables: Vars }>();

function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin || !Object.hasOwn(ALLOWED_ORIGINS, origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

app.use("*", async (c, next) => {
  const requestId = newRequestId();
  const origin = c.req.header("Origin") ?? null;
  const logger = createLogger({
    requestId,
    service: "krz-ingest",
    version: "1.0.0",
    env: "production",
  });
  c.set("requestId", requestId);
  c.set("logger", logger);
  c.set("origin", origin);
  const started = Date.now();
  await next();
  for (const [name, value] of Object.entries(corsHeaders(origin))) {
    if (!c.res.headers.has(name)) c.res.headers.set(name, value);
  }
  c.res.headers.set("X-Request-Id", requestId);
  c.res.headers.set("Cache-Control", "no-store");
  const status = c.res.status;
  const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
  if (status < 400) {
    logger.httpRequest(
      {
        method: c.req.method,
        path: c.req.path,
        status,
        durationMs: Date.now() - started,
      },
      "info",
    );
  }
});

app.onError((error, c) => {
  const requestId = c.get("requestId");
  const logger = c.get("logger");
  const origin = c.get("origin");
  let appError: AppError;
  if (error instanceof AppError) {
    appError = error;
  } else if (error instanceof z.ZodError) {
    appError = validationError(error);
  } else {
    appError = new AppError(
      "internal_error",
      "サーバーで問題が起きました。少しあとでもう一度試してください。",
    );
  }
  const definition = PROBLEMS[appError.code];
  if (definition.status >= 500) {
    logger.error("http_error", appError.detail, {
      error: serializeError(error),
      code: appError.code,
    });
  } else {
    logger.warn("http_error", appError.detail, { code: appError.code });
  }
  const response = problemResponse(appError, c.req.raw, {
    requestId,
    instance: new URL(c.req.url).origin + c.req.path,
    headers: corsHeaders(origin),
  });
  return response;
});

app.notFound((c) => {
  const requestId = c.get("requestId");
  const error = new AppError("not_found", "このエンドポイントはありません。");
  c.get("logger").warn("http_error", error.detail, { code: error.code });
  return problemResponse(error, c.req.raw, {
    requestId,
    instance: new URL(c.req.url).origin + c.req.path,
    headers: corsHeaders(c.get("origin")),
  });
});

function methodNotAllowed(c: typeof app extends never ? never : any) {
  const requestId = c.get("requestId") as string;
  const error = new AppError("method_not_allowed", "POST で送信してください。", {
    headers: { Allow: "POST, OPTIONS" },
  });
  c.get("logger").warn("http_error", error.detail, { code: error.code });
  return problemResponse(error, c.req.raw, {
    requestId,
    instance: new URL(c.req.url).origin + c.req.path,
    headers: corsHeaders(c.get("origin")),
  });
}

app.options("/api/read", (c) => {
  const origin = c.get("origin");
  if (!origin || !Object.hasOwn(ALLOWED_ORIGINS, origin)) {
    return problemResponse(
      new AppError("forbidden", "この Origin からの送信は許可されていません。"),
      c.req.raw,
      { requestId: c.get("requestId") },
    );
  }
  return new Response(null, { status: 204, headers: corsHeaders(origin) });
});

async function rateLimit(env: Env, rawKey: string, limit: number, windowSeconds: number) {
  const key = await ipHash(rawKey);
  if (env.RATE_LIMITER) {
    const result = await env.RATE_LIMITER.limit({ key });
    return { allowed: result.success, retryAfter: windowSeconds };
  }
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - (now % windowSeconds);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`,
  )
    .bind(key, windowStart)
    .first<{ count: number }>();
  return { allowed: (row?.count ?? 1) <= limit, retryAfter: windowSeconds };
}

async function ipHash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`ingest:${value}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

app.post("/api/read", async (c) => {
  const env = c.env;
  const origin = c.get("origin");
  if (!origin || !Object.hasOwn(ALLOWED_ORIGINS, origin)) {
    throw new AppError("forbidden", "この Origin からの送信は許可されていません。");
  }
  const expectedSite = ALLOWED_ORIGINS[origin];

  const limit = Number(env.INGEST_RATE_LIMIT ?? "60") || 60;
  const windowSeconds = Number(env.INGEST_RATE_WINDOW ?? "60") || 60;
  const limited = await rateLimit(
    env,
    c.req.header("CF-Connecting-IP") ?? "local",
    limit,
    windowSeconds,
  );
  if (!limited.allowed) {
    throw new AppError(
      "rate_limited",
      "送信回数が多すぎます。しばらく待ってから再試行してください。",
      { headers: { "Retry-After": String(limited.retryAfter) } },
    );
  }

  const contentLength = Number(c.req.header("Content-Length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) {
    throw new AppError("payload_too_large", "計測データが大きすぎます。");
  }
  const text = await c.req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    throw new AppError("payload_too_large", "計測データが大きすぎます。");
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AppError("bad_request", "本文が JSON として読めません。");
  }
  const parsed = PayloadSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("validation_failed", "入力内容を確認してください。", {
      extensions: { errors: zodIssues(parsed.error) },
    });
  }
  const payload = parsed.data;
  if (payload.site !== expectedSite) {
    throw new AppError("forbidden", "Origin と site の組み合わせが一致しません。");
  }

  const now = new Date().toISOString();
  const statements = [
    env.DB.prepare(
      "INSERT OR IGNORE INTO visits (id, site, page, device, created_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(payload.visit, payload.site, payload.page, payload.device, now),
    ...payload.blocks.map((block) =>
      env.DB.prepare(
        `INSERT INTO block_visits (visit_id, site, page, block_id, block_kind, label, chars, reached, visible_ms, content_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(visit_id, block_id) DO UPDATE SET
           reached = MAX(block_visits.reached, excluded.reached),
           visible_ms = MAX(block_visits.visible_ms, excluded.visible_ms),
           label = COALESCE(excluded.label, block_visits.label),
           chars = excluded.chars,
           block_kind = excluded.block_kind,
           content_hash = COALESCE(excluded.content_hash, block_visits.content_hash)`,
      ).bind(
        payload.visit,
        payload.site,
        payload.page,
        block.id,
        block.kind,
        block.label ?? null,
        block.chars,
        block.reached ? 1 : 0,
        block.visible_ms,
        block.content_hash ?? null,
      ),
    ),
  ];
  await env.DB.batch(statements);
  return new Response(null, { status: 204, headers: corsHeaders(origin) });
});

app.all("/api/read", (c) => methodNotAllowed(c));

export default {
  fetch: app.fetch,
};
