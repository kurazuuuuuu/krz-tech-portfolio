import { z } from "zod";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { tracing } from "cloudflare:workers";
import {
  AppError,
  PROBLEMS,
  createLogger,
  forbidden,
  notFound,
  problemResponse,
  serializeError,
  unauthenticated,
  validationError,
  newRequestId,
} from "@krz/observability";
import type { AppEnv } from "./env";
import { authRoutes } from "./auth";
import { buildRoutes } from "./routes/build";
import { contentRoutes } from "./routes/content";
import { authenticateToken } from "./store/tokens";
import { handleMcp } from "./mcp";
import { SAFE_METHODS } from "./middleware-helpers";
import { verifyAccessJwt } from "./access";
import { findSession } from "./auth";
import { createApp } from "./openapi";

const openApiConfig = {
  openapi: "3.1.0",
  info: { title: "krz-tech-cms", version: "1.0.0" },
};

export const app = createApp();

function traceFields(): { traceId?: string; spanId?: string } {
  try {
    const span = tracing.getActiveSpan?.();
    const context = span?.spanContext?.();
    if (!context) return {};
    const result: { traceId?: string; spanId?: string } = {};
    if (typeof context.traceId === "string" && !/^0+$/.test(context.traceId))
      result.traceId = context.traceId;
    if (typeof context.spanId === "string" && !/^0+$/.test(context.spanId))
      result.spanId = context.spanId;
    return result;
  } catch {
    return {};
  }
}

function handleError(error: unknown, c: Context<AppEnv>): Response {
  const requestId = c.get("requestId");
  const logger = c.get("logger");
  let appError: AppError;
  if (error instanceof AppError) {
    appError = error;
  } else if (error instanceof z.ZodError) {
    appError = validationError(error);
  } else if (error instanceof HTTPException) {
    const headers: Record<string, string> = {};
    if (error.status === 405) headers.Allow = "GET, POST, PUT, DELETE";
    if (error.status === 401) appError = unauthenticated();
    else if (error.status === 403) appError = forbidden();
    else if (error.status === 404) appError = notFound();
    else if (error.status === 405)
      appError = new AppError("method_not_allowed", "このメソッドは許可されていません。", {
        headers,
      });
    else if (error.status === 413)
      appError = new AppError("payload_too_large", "本文が大きすぎます。");
    else if (error.status === 429)
      appError = new AppError("rate_limited", "リクエストが多すぎます。");
    else if (error.status < 500)
      appError = new AppError("bad_request", "リクエストの内容を確認してください。");
    else
      appError = new AppError(
        "internal_error",
        "サーバーで問題が起きました。少しあとでもう一度試してください。",
      );
  } else {
    appError = new AppError(
      "internal_error",
      "サーバーで問題が起きました。少しあとでもう一度試してください。",
    );
  }
  const status = PROBLEMS[appError.code].status;
  c.set("errorLogged", true);
  if (status >= 500) {
    logger.error("http_error", appError.detail, {
      error: serializeError(error),
      code: appError.code,
    });
  } else {
    logger.warn("http_error", appError.detail, { code: appError.code });
  }
  return problemResponse(appError, c.req.raw, { requestId });
}

app.use("*", async (c, next) => {
  const requestId = newRequestId();
  const trace = traceFields();
  const logger = createLogger({
    requestId,
    service: "krz-tech-dashboard",
    version: "1.0.0",
    env: "production",
    ...trace,
  });
  c.set("requestId", requestId);
  c.set("logger", logger);
  const appOrigin = (c.env.APP_ORIGIN || "https://dashboard.krz-tech.net").replace(/\/+$/, "");
  const apiOrigin = (c.env.API_ORIGIN || "https://api.krz-tech.net").replace(/\/+$/, "");
  const hostname = new URL(c.req.url).hostname;
  const dashboardHost = new URL(appOrigin).hostname;
  const apiHost = new URL(apiOrigin).hostname;
  const started = Date.now();
  const method = c.req.method;
  const path = new URL(c.req.url).pathname;

  if (hostname !== dashboardHost && hostname !== apiHost) {
    c.set("host", "dashboard");
    const error = notFound("このホストでは管理 API を提供していません。");
    c.set("errorLogged", true);
    logger.warn("http_error", error.detail, { code: error.code });
    const response = problemResponse(error, c.req.raw, { requestId });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    c.res = response;
    return;
  }
  const host: "dashboard" | "api" = hostname === dashboardHost ? "dashboard" : "api";
  c.set("host", host);

  try {
    if (host === "dashboard") {
      if (!SAFE_METHODS.has(method) && c.req.header("Origin") !== appOrigin) {
        throw forbidden("ダッシュボード以外のオリジンからの変更リクエストは受け付けません。");
      }
      if (path.startsWith("/api/build/")) {
        throw notFound("ビルド用 API は api.krz-tech.net で提供しています。");
      }
      if (path === "/mcp" || path.startsWith("/mcp/")) {
        throw notFound("MCP は api.krz-tech.net で提供しています。");
      }
      if (path.startsWith("/api/")) {
        const jwt = c.req.header("Cf-Access-Jwt-Assertion") ?? "";
        const { sub } = await verifyAccessJwt(jwt, c.env);
        c.set("accessSubject", sub);
        if (!path.startsWith("/api/auth/")) {
          const session = await findSession(c);
          if (!session) {
            throw new AppError(
              "session_required",
              "パスキーでログインしてから再試行してください。",
            );
          }
          c.set("actor", { type: "access", id: session.subject });
        }
      }
    } else {
      if (
        path.startsWith("/api/auth/") ||
        path === "/api/v1/tokens" ||
        path.startsWith("/api/v1/tokens/") ||
        path === "/api/v1/preview" ||
        path.startsWith("/api/v1/reads/")
      ) {
        throw notFound("この API は dashboard.krz-tech.net で提供しています。");
      }
      if (path.startsWith("/api/build/")) {
        // ビルド用トークンは各ルートで検証する
      } else if (path.startsWith("/api/v1/") || path === "/mcp" || path.startsWith("/mcp/")) {
        const header = c.req.header("Authorization") ?? "";
        const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
        const actor = token ? await authenticateToken(c.env.DB, token) : null;
        if (!actor) throw unauthenticated("API トークンが正しくないか、失効しています。");
        if (actor.scope === "read" && !SAFE_METHODS.has(method) && path !== "/mcp") {
          throw forbidden("このトークンは読み取り専用です。");
        }
        c.set("actor", { type: "api_token", id: actor.name, scope: actor.scope });
      }
    }
    await next();
  } catch (error) {
    c.res = handleError(error, c);
  } finally {
    c.res.headers.set("X-Request-Id", requestId);
    if (host === "dashboard") {
      c.res.headers.set("Cache-Control", "no-store");
      c.res.headers.set("X-Content-Type-Options", "nosniff");
      c.res.headers.set("X-Frame-Options", "DENY");
      c.res.headers.set("Referrer-Policy", "no-referrer");
      c.res.headers.set("X-Robots-Tag", "noindex, nofollow");
      c.res.headers.set(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
    }
    const status = c.res.status;
    if (status < 400) {
      logger.httpRequest({ method, path, status, durationMs: Date.now() - started }, "info");
    } else if (!c.get("errorLogged")) {
      const level = status >= 500 ? "error" : "warn";
      logger.httpRequest({ method, path, status, durationMs: Date.now() - started }, level);
    }
  }
});

app.onError((error, c) => handleError(error, c));

const methodRoutes: { pattern: RegExp; allow: string }[] = [
  { pattern: /^\/api\/v1\/posts\/?$/, allow: "GET, POST" },
  { pattern: /^\/api\/v1\/posts\/[^/]+\/?$/, allow: "GET, DELETE" },
  { pattern: /^\/api\/v1\/posts\/[^/]+\/draft\/?$/, allow: "PUT" },
  { pattern: /^\/api\/v1\/posts\/[^/]+\/publish\/?$/, allow: "POST" },
  { pattern: /^\/api\/v1\/posts\/[^/]+\/rollback\/?$/, allow: "POST" },
  { pattern: /^\/api\/v1\/posts\/[^/]+\/revisions\/?$/, allow: "GET" },
  { pattern: /^\/api\/v1\/media\/?$/, allow: "GET, POST" },
  { pattern: /^\/api\/v1\/media\/[^/]+\/?$/, allow: "DELETE" },
  { pattern: /^\/api\/v1\/media\/[^/]+\/content\/?$/, allow: "GET" },
  { pattern: /^\/api\/v1\/builds\/?$/, allow: "GET" },
  { pattern: /^\/api\/v1\/builds\/[^/]+\/retry\/?$/, allow: "POST" },
  { pattern: /^\/api\/v1\/tokens\/?$/, allow: "GET, POST" },
  { pattern: /^\/api\/v1\/tokens\/[^/]+\/?$/, allow: "DELETE" },
  { pattern: /^\/api\/v1\/preview\/?$/, allow: "POST" },
  { pattern: /^\/api\/v1\/reads\/pages\/?$/, allow: "GET" },
  { pattern: /^\/api\/v1\/reads\/summary\/?$/, allow: "GET" },
  { pattern: /^\/api\/build\/bundle\/?$/, allow: "GET" },
  { pattern: /^\/api\/build\/media\/[^/]+\/?$/, allow: "GET" },
  { pattern: /^\/api\/build\/events\/[^/]+\/status\/?$/, allow: "POST" },
  { pattern: /^\/api\/auth\/[^/]+\/?$/, allow: "GET, POST" },
  { pattern: /^\/mcp\/?$/, allow: "POST" },
];

app.notFound((c) => {
  const requestId = c.get("requestId");
  const logger = c.get("logger");
  const path = new URL(c.req.url).pathname;
  const matched = methodRoutes.find((route) => route.pattern.test(path));
  const error = matched
    ? new AppError("method_not_allowed", "このメソッドは許可されていません。", {
        headers: { Allow: matched.allow },
      })
    : notFound("この API はありません。URL を確認してください。");
  c.set("errorLogged", true);
  logger.warn("http_error", error.detail, { code: error.code });
  return problemResponse(error, c.req.raw, { requestId });
});

app.route("/api/auth", authRoutes);
app.route("/", contentRoutes);
app.route("/", buildRoutes);
app.all("/mcp", (c) => handleMcp(c));

export const openApiDocument = () => app.getOpenAPI31Document(openApiConfig);

export default {
  fetch: app.fetch,
};
