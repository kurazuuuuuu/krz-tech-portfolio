import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import type { Env } from "../src/index.ts";

const ORIGIN = "https://artifacts.krz-tech.net";
const PORTFOLIO_ORIGIN = "https://krz-tech.net";

const ctx = {
  waitUntil() {},
  passThroughOnException() {},
  props: {},
} as unknown as ExecutionContext;

function payload(overrides: Record<string, unknown> = {}) {
  return {
    visit: "visit-abcdef12",
    site: "artifacts",
    page: "first-post",
    device: "desktop",
    blocks: [
      {
        id: "paragraph:1",
        kind: "paragraph",
        label: "Hello",
        chars: 5,
        reached: true,
        visible_ms: 1200,
        content_hash: "abc123",
      },
    ],
    ...overrides,
  };
}

async function post(
  body: unknown,
  headers: Record<string, string> = {},
  envOverrides: Partial<Env> = {},
  method = "POST",
) {
  const request = new Request("https://ingest.krz-tech.net/api/read", {
    method,
    headers: {
      Origin: ORIGIN,
      "Content-Type": "text/plain",
      ...headers,
    },
    body:
      method === "OPTIONS" || body === undefined
        ? undefined
        : typeof body === "string"
          ? body
          : JSON.stringify(body),
  });
  const response = await worker.fetch(request, { ...env, ...envOverrides } as Env, ctx);
  const text = await response.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { status: response.status, data, text, headers: response.headers };
}

describe("ingest worker", () => {
  it("accepts allowed origins, returns 204 with CORS headers and stores no IP/UA/Cookie", async () => {
    const res = await post(payload(), {
      "CF-Connecting-IP": "203.0.113.9",
      "User-Agent": "SENTINEL-UA",
      Cookie: "session=SENTINEL-COOKIE",
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    expect(res.headers.get("Vary")).toBe("Origin");
    expect(res.headers.get("X-Request-Id")).toBeTruthy();

    const visits = await env.DB.prepare("SELECT * FROM visits").all<Record<string, unknown>>();
    expect(visits.results).toHaveLength(1);
    expect(visits.results[0]).toMatchObject({
      id: "visit-abcdef12",
      site: "artifacts",
      page: "first-post",
      device: "desktop",
    });
    const blocks = await env.DB.prepare("SELECT * FROM block_visits").all<
      Record<string, unknown>
    >();
    expect(blocks.results).toHaveLength(1);
    expect(blocks.results[0]).toMatchObject({
      visit_id: "visit-abcdef12",
      block_id: "paragraph:1",
      block_kind: "paragraph",
      chars: 5,
      reached: 1,
      visible_ms: 1200,
      content_hash: "abc123",
    });

    const columns = Object.keys(visits.results[0]);
    expect(columns).not.toEqual(expect.arrayContaining(["ip"]));
    expect(JSON.stringify(visits.results)).not.toContain("203.0.113.9");
    expect(JSON.stringify(visits.results)).not.toContain("SENTINEL");
    expect(JSON.stringify(blocks.results)).not.toContain("SENTINEL");
    const blockColumns = Object.keys(blocks.results[0]);
    expect(blockColumns).not.toEqual(expect.arrayContaining(["user_agent", "cookie", "ip"]));
  });

  it("accepts Unicode block IDs and labels from Japanese headings and HTML sections", async () => {
    const res = await post(
      payload({
        blocks: [
          {
            id: "heading:ベストバイ:1:e81bf0",
            kind: "heading",
            label: "ベストバイ",
            chars: 5,
            reached: true,
            visible_ms: 300,
            content_hash: "0123456789abcdef",
          },
          {
            id: "section:コンピュータ:0:ab12cd",
            kind: "section",
            label: "コンピュータ",
            chars: 0,
            reached: true,
            visible_ms: 200,
            content_hash: "0123456789abcdef",
          },
        ],
      }),
    );
    expect(res.status).toBe(204);
    const rows = await env.DB.prepare(
      "SELECT block_id, label FROM block_visits ORDER BY block_id",
    ).all<{
      block_id: string;
      label: string;
    }>();
    expect(rows.results.map((row) => row.block_id).sort()).toEqual([
      "heading:ベストバイ:1:e81bf0",
      "section:コンピュータ:0:ab12cd",
    ]);
  });

  it("is idempotent on visits and upserts blocks with reached OR and visible_ms max", async () => {
    await post(payload());
    const second = await post(
      payload({
        blocks: [
          {
            id: "paragraph:1",
            kind: "paragraph",
            label: "Hello",
            chars: 5,
            reached: false,
            visible_ms: 500,
            content_hash: "abc123",
          },
        ],
      }),
    );
    expect(second.status).toBe(204);
    const third = await post(
      payload({
        blocks: [
          {
            id: "paragraph:1",
            kind: "paragraph",
            chars: 5,
            reached: false,
            visible_ms: 1800,
            content_hash: "abc123",
          },
        ],
      }),
    );
    expect(third.status).toBe(204);
    const visits = await env.DB.prepare("SELECT COUNT(*) AS n FROM visits").first<{ n: number }>();
    expect(visits?.n).toBe(1);
    const row = await env.DB.prepare(
      "SELECT reached, visible_ms FROM block_visits WHERE block_id = 'paragraph:1'",
    ).first<{
      reached: number;
      visible_ms: number;
    }>();
    expect(row).toEqual({ reached: 1, visible_ms: 1800 });
  });

  it("accepts the portfolio origin and rejects mismatched site or disallowed origins", async () => {
    const portfolio = await post(
      payload({
        site: "portfolio",
        page: "/",
        blocks: [
          {
            id: "section:hero",
            kind: "section",
            label: "Hero",
            chars: 0,
            reached: true,
            visible_ms: 100,
          },
        ],
      }),
      { Origin: PORTFOLIO_ORIGIN },
    );
    expect(portfolio.status).toBe(204);
    expect(portfolio.headers.get("Access-Control-Allow-Origin")).toBe(PORTFOLIO_ORIGIN);

    const mismatch = await post(payload({ site: "portfolio" }), { Origin: ORIGIN });
    expect(mismatch.status).toBe(403);
    expect(mismatch.data.code).toBe("forbidden");
    expect(mismatch.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);

    const evil = await post(payload(), { Origin: "https://evil.example" });
    expect(evil.status).toBe(403);
    expect(evil.data.code).toBe("forbidden");
    expect(evil.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(evil.headers.get("X-Request-Id")).toBeTruthy();
    expect(evil.status).not.toBe(204);

    const noOrigin = await post(payload(), { Origin: "" });
    expect(noOrigin.status).toBe(403);

    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM visits").first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it("answers CORS preflight requests", async () => {
    const ok = await post(undefined, { "Access-Control-Request-Method": "POST" }, {}, "OPTIONS");
    expect(ok.status).toBe(204);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    expect(ok.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    const denied = await post(undefined, { Origin: "https://evil.example" }, {}, "OPTIONS");
    expect(denied.status).toBe(403);
  });

  it("validates body size, JSON syntax and payload shape with Problem Details", async () => {
    const huge = await post(`{"visit":"${"a".repeat(70 * 1024)}"}`);
    expect(huge.status).toBe(413);
    expect(huge.data.code).toBe("payload_too_large");
    expect(huge.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);

    const badJson = await post("{not json");
    expect(badJson.status).toBe(400);
    expect(badJson.data.code).toBe("bad_request");

    const invalid = await post(
      payload({
        blocks: [{ id: "bad id!", kind: "paragraph", chars: -1, reached: true, visible_ms: 1 }],
      }),
    );
    expect(invalid.status).toBe(400);
    expect(invalid.data.code).toBe("validation_failed");
    expect(invalid.data.errors[0].pointer).toMatch(/^#\/blocks/);

    const tooManyBlocks = await post(
      payload({
        blocks: Array.from({ length: 201 }, (_, index) => ({
          id: `p:${index}`,
          kind: "paragraph",
          chars: 1,
          reached: true,
          visible_ms: 1,
        })),
      }),
    );
    expect(tooManyBlocks.status).toBe(400);

    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM visits").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("rate limits with 429 and Retry-After before body validation", async () => {
    const headers = { "CF-Connecting-IP": "198.51.100.77" };
    const envOverrides = { INGEST_RATE_LIMIT: "1", INGEST_RATE_WINDOW: "60" };
    const first = await post("{not json", headers, envOverrides);
    expect(first.status).toBe(400);
    const second = await post(payload(), headers, envOverrides);
    expect(second.status).toBe(429);
    expect(second.data.code).toBe("rate_limited");
    expect(second.headers.get("Retry-After")).toBe("60");
  });

  it("returns 405 with Allow for unsupported methods", async () => {
    const res = await post(undefined, {}, {}, "GET");
    expect(res.status).toBe(405);
    expect(res.data.code).toBe("method_not_allowed");
    expect(res.headers.get("Allow")).toBe("POST, OPTIONS");
  });
});
