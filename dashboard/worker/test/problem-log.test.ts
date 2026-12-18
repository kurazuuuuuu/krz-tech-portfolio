import { describe, expect, it, vi } from "vitest";
import { dash } from "./helpers.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("Problem Details and structured logs", () => {
  it("returns RFC 9457 Problem Details for unauthenticated requests", async () => {
    const res = await dash("GET", "/api/v1/posts", { accessJwt: null, withSession: false });
    expect(res.status).toBe(401);
    expect(res.contentType).toContain("application/problem+json");
    expect(res.data).toMatchObject({
      type: "https://dashboard.krz-tech.net/problems/unauthenticated",
      title: "認証が必要です",
      status: 401,
      code: "unauthenticated",
      instance: "https://dashboard.krz-tech.net/api/v1/posts",
    });
    expect(res.headers.get("WWW-Authenticate")).toBeTruthy();
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Request-Id")).toMatch(UUID);
    expect(res.data.requestId).toBe(res.headers.get("X-Request-Id"));
  });

  it("keeps type, title and code stable across 404s and strips the query from instance", async () => {
    const first = await dash("GET", "/api/v1/posts/missing-one?secret=abc");
    const second = await dash("GET", "/api/v1/posts/missing-two");
    expect(first.status).toBe(404);
    expect(first.data.code).toBe("not_found");
    expect(first.data.instance).toBe("https://dashboard.krz-tech.net/api/v1/posts/missing-one");
    expect(first.data.instance).not.toContain("secret");
    expect(first.data.detail).toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
    expect({ type: first.data.type, title: first.data.title, code: first.data.code }).toEqual({
      type: second.data.type,
      title: second.data.title,
      code: second.data.code,
    });
    expect(first.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns validation_failed with JSON pointers and does not echo input values", async () => {
    const sentinel = "SENTINEL_INPUT_VALUE";
    const res = await dash("POST", "/api/v1/posts", {
      body: {
        title: sentinel.repeat(20),
        slug: "ok-slug",
        date: "2026-12-07",
        format: "markdown",
      },
    });
    expect(res.status).toBe(400);
    expect(res.data.code).toBe("validation_failed");
    expect(res.data.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ pointer: "#/title", code: "too_big" })]),
    );
    expect(res.data.errors[0].detail).toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
    expect(res.text).not.toContain(sentinel);
  });

  it("returns 405 with an Allow header", async () => {
    const res = await dash("DELETE", "/api/v1/posts");
    expect(res.status).toBe(405);
    expect(res.data.code).toBe("method_not_allowed");
    expect(res.headers.get("Allow")).toBe("GET, POST");
  });

  it("returns 429 with Retry-After when auth attempts exceed the limit", async () => {
    const headers = { "CF-Connecting-IP": "203.0.113.55" };
    const env = { AUTH_RATE_LIMIT: "1", AUTH_RATE_WINDOW: "60" };
    const first = await dash("POST", "/api/auth/login/options", { body: {}, headers, env });
    expect(first.status).toBe(200);
    const second = await dash("POST", "/api/auth/login/options", { body: {}, headers, env });
    expect(second.status).toBe(429);
    expect(second.data.code).toBe("rate_limited");
    expect(second.headers.get("Retry-After")).toBe("60");
  });

  it("ignores client supplied X-Request-Id and matches the logged requestId", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const res = await dash("GET", "/api/v1/posts", { headers: { "X-Request-Id": "fixed" } });
      expect(res.status).toBe(200);
      const header = res.headers.get("X-Request-Id");
      expect(header).not.toBe("fixed");
      expect(header).toMatch(UUID);
      const records = info.mock.calls.map(([arg]) => arg as Record<string, unknown>);
      const record = records.find(
        (entry) => entry?.event === "http_request" && entry?.path === "/api/v1/posts",
      );
      expect(record).toBeTruthy();
      expect(record!.requestId).toBe(header);
      expect(record!.level).toBe("info");
      expect(record!.service).toBe("krz-tech-dashboard");
      expect(JSON.stringify(record)).not.toContain("fixed");
    } finally {
      info.mockRestore();
    }
  });

  it("logs 4xx as warn and never error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await dash("GET", "/api/v1/posts/missing", {
        headers: { "X-Query-Secret": "q" },
      });
      expect(res.status).toBe(404);
      expect(warn).toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      const record = warn.mock.calls.at(-1)![0] as Record<string, unknown>;
      expect(record.level).toBe("warn");
      expect(record.event).toBe("http_error");
      expect(record.code).toBe("not_found");
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it("logs unexpected 5xx once at error level with stack and without secrets", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const jwtSentinel = "header.payload.jwt-sentinel-value";
    try {
      const res = await dash("GET", "/api/v1/posts", {
        withSession: false,
        headers: {
          Authorization: "Bearer sentinel-secret",
          Cookie: "__Host-krz_session=sentinel-cookie",
          "Cf-Access-Jwt-Assertion": jwtSentinel,
        },
        env: { DB: undefined as unknown as D1Database },
      });
      expect(res.status).toBe(500);
      expect(res.data.code).toBe("internal_error");
      expect(res.data.status).toBe(500);
      expect(res.data.requestId).toBe(res.headers.get("X-Request-Id"));
      expect(res.data.detail).toBe(
        "サーバーで問題が起きました。少しあとでもう一度試してください。",
      );
      expect(res.text).not.toMatch(/TypeError|stack|DB/);
      expect(error).toHaveBeenCalledTimes(1);
      const record = error.mock.calls[0]![0] as Record<string, unknown>;
      expect(record.level).toBe("error");
      expect(record.requestId).toBe(res.data.requestId);
      expect((record.error as { stack?: string }).stack).toContain("TypeError");
      const allLogs = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
      expect(allLogs).not.toContain("sentinel-secret");
      expect(allLogs).not.toContain("sentinel-cookie");
      expect(allLogs).not.toContain(jwtSentinel);
      expect(JSON.stringify(res.data)).not.toContain("sentinel-secret");
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });
});
