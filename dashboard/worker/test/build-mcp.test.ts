import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import * as postsStore from "../src/store/posts.ts";
import { API, api, dash, issueReadToken, issueWriteToken, setFetchHandler } from "./helpers.ts";

const DEPLOY_ENV = {
  DEPLOY_WORKFLOW_TOKEN: "deploy-token-sentinel",
  GITHUB_REPO: "kurazuuuuuu/krz-tech-portfolio",
};

async function createAndPublish(slug = "build-post") {
  const post = await postsStore.createDraft(
    env.DB,
    { slug, title: "Build Post", date: "2026-12-07", format: "markdown", markdown: "Hello" },
    "user-1",
  );
  const event = await postsStore.publishPost(env.DB, post.id, "access", "user-1");
  return { post, event };
}

describe("audit logs", () => {
  it("emits audit logs for REST and MCP publish operations", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const created = await dash("POST", "/api/v1/posts", {
        body: { slug: "audit-rest", title: "Audit", date: "2026-12-07", markdown: "Hi" },
      });
      const published = await dash("POST", `/api/v1/posts/${created.data.id}/publish`);
      expect(published.status).toBe(202);
      const restAudit = info.mock.calls
        .map(([record]) => record as Record<string, unknown>)
        .find((record) => record.event === "audit" && record.action === "post.publish");
      expect(restAudit).toMatchObject({
        level: "info",
        actorType: "access",
        actorId: "user-1",
        targetType: "post",
        targetId: created.data.id,
        result: "success",
      });

      const token = await issueWriteToken("audit-mcp");
      const mcpCreated = await api("POST", "/mcp", {
        token: token.value,
        body: {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "create_draft",
            arguments: {
              title: "MCP Audit",
              slug: "audit-mcp-post",
              date: "2026-12-08",
              format: "markdown",
              markdown: "x",
            },
          },
        },
      });
      const postId = mcpCreated.data.result.structuredContent.id;
      const mcpPublished = await api("POST", "/mcp", {
        token: token.value,
        body: {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "publish_post", arguments: { id: postId } },
        },
      });
      expect(mcpPublished.data.result.isError).toBe(false);
      const mcpAudit = info.mock.calls
        .map(([record]) => record as Record<string, unknown>)
        .find(
          (record) =>
            record.event === "audit" &&
            record.action === "post.publish" &&
            record.actorId === "audit-mcp",
        );
      expect(mcpAudit).toMatchObject({
        actorType: "api_token",
        actorId: "audit-mcp",
        targetType: "post",
        targetId: postId,
        result: "success",
      });
    } finally {
      info.mockRestore();
    }
  });
});

describe("deploy dispatch and build status", () => {
  it("dispatches deploy.yml with the publish seq and keeps the token out of responses", async () => {
    const created = await dash("POST", "/api/v1/posts", {
      body: { slug: "dispatch-post", title: "Dispatch", date: "2026-12-07", markdown: "Hi" },
    });
    const calls: { url: string; init?: RequestInit }[] = [];
    setFetchHandler(async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, init });
      return new Response(JSON.stringify({ ok: true }), { status: 201 });
    });
    const published = await dash("POST", `/api/v1/posts/${created.data.id}/publish`, {
      env: DEPLOY_ENV,
    });
    expect(published.status).toBe(202);
    expect(published.data.event.seq).toBe(1);
    expect(published.data.event.build_status).toBe("pending");
    expect(published.text).not.toContain("deploy-token-sentinel");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      "https://api.github.com/repos/kurazuuuuuu/krz-tech-portfolio/actions/workflows/deploy.yml/dispatches",
    );
    expect(calls[0].init?.method).toBe("POST");
    const headers = new Headers(calls[0].init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer deploy-token-sentinel");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ ref: "main", inputs: { seq: "1" } });
  });

  it("marks the build failed when workflow dispatch fails", async () => {
    const created = await dash("POST", "/api/v1/posts", {
      body: { slug: "dispatch-fail", title: "Dispatch Fail", date: "2026-12-07", markdown: "Hi" },
    });
    setFetchHandler(() => new Response("nope", { status: 500 }));
    const published = await dash("POST", `/api/v1/posts/${created.data.id}/publish`, {
      env: DEPLOY_ENV,
    });
    expect(published.status).toBe(202);
    expect(published.data.event.build_status).toBe("failure");
  });

  it("accepts build status callbacks only with BUILD_CALLBACK_TOKEN", async () => {
    const { event } = await createAndPublish("callback-post");
    const running = await api("POST", `/api/build/events/${event.seq}/status`, {
      token: "test-callback",
      body: { status: "running" },
    });
    expect(running.status).toBe(200);
    expect(running.data.event.build_status).toBe("running");

    const success = await api("POST", `/api/build/events/${event.seq}/status`, {
      token: "test-callback",
      body: { status: "success", build_url: "https://github.com/example/run/1" },
    });
    expect(success.status).toBe(200);
    expect(success.data.event).toMatchObject({
      build_status: "success",
      build_url: "https://github.com/example/run/1",
      attempt: 1,
    });

    const wrongToken = await api("POST", `/api/build/events/${event.seq}/status`, {
      token: "test-build",
      body: { status: "success" },
    });
    expect(wrongToken.status).toBe(401);
    const noToken = await api("POST", `/api/build/events/${event.seq}/status`, {
      body: { status: "success" },
    });
    expect(noToken.status).toBe(401);
    const bundleWithCallback = await api("GET", "/api/build/bundle", { token: "test-callback" });
    expect(bundleWithCallback.status).toBe(401);
  });

  it("lists builds and retries only failed or cancelled events with attempt increment", async () => {
    const { event } = await createAndPublish("retry-post");
    const retryPending = await dash("POST", `/api/v1/builds/${event.seq}/retry`);
    expect(retryPending.status).toBe(409);
    await api("POST", `/api/build/events/${event.seq}/status`, {
      token: "test-callback",
      body: { status: "failure" },
    });
    const retried = await dash("POST", `/api/v1/builds/${event.seq}/retry`);
    expect(retried.status).toBe(202);
    expect(retried.data.event).toMatchObject({ attempt: 2, build_status: "pending" });
    const builds = await dash("GET", "/api/v1/builds");
    expect(builds.status).toBe(200);
    expect(builds.data.events[0].seq).toBe(event.seq);
  });
});

describe("MCP", () => {
  async function mcp(
    token: string,
    method: string,
    params?: unknown,
    envOverrides?: Record<string, unknown>,
  ) {
    return api("POST", "/mcp", {
      token,
      body: { jsonrpc: "2.0", id: 1, method, params },
      env: envOverrides,
    });
  }

  it("filters write tools from read tokens and returns only the 6 required tools", async () => {
    const readToken = await issueReadToken("mcp-read");
    const writeToken = await issueWriteToken("mcp-write");
    const readList = await mcp(readToken.value, "tools/list");
    expect(readList.status).toBe(200);
    const readNames = readList.data.result.tools.map((tool: { name: string }) => tool.name).sort();
    expect(readNames).toEqual(["get_post", "list_posts"]);
    const writeList = await mcp(writeToken.value, "tools/list");
    const writeNames = writeList.data.result.tools
      .map((tool: { name: string }) => tool.name)
      .sort();
    expect(writeNames).toEqual([
      "create_draft",
      "delete_draft",
      "get_post",
      "list_posts",
      "publish_post",
      "update_draft",
    ]);
  });

  it("rejects write tools for read tokens and runs the full draft flow with write tokens", async () => {
    const readToken = await issueReadToken("mcp-read-2");
    const writeToken = await issueWriteToken("mcp-write-2");
    const denied = await mcp(readToken.value, "tools/call", {
      name: "create_draft",
      arguments: { title: "T", slug: "t", date: "2026-12-07", format: "markdown", markdown: "x" },
    });
    expect(denied.status).toBe(200);
    expect(denied.data.result.isError).toBe(true);

    const invalid = await mcp(writeToken.value, "tools/call", {
      name: "create_draft",
      arguments: { title: "", slug: "bad slug", date: "2026-12-07", format: "markdown" },
    });
    expect(invalid.data.result.isError).toBe(true);
    expect(invalid.data.result.content[0].text).toContain("入力が正しくない");

    const created = await mcp(writeToken.value, "tools/call", {
      name: "create_draft",
      arguments: {
        title: "MCP Post",
        slug: "mcp-post",
        date: "2026-12-07",
        format: "markdown",
        markdown: "Draft body",
      },
    });
    expect(created.data.result.isError).toBe(false);
    const post = created.data.result.structuredContent;
    expect(post.draft.title).toBe("MCP Post");

    const updated = await mcp(writeToken.value, "tools/call", {
      name: "update_draft",
      arguments: {
        id: post.id,
        base_updated_at: post.updated_at,
        markdown: "Updated body",
      },
    });
    expect(updated.data.result.isError).toBe(false);
    expect(updated.data.result.structuredContent.draft.markdown).toBe("Updated body");

    const listed = await mcp(readToken.value, "tools/call", { name: "list_posts", arguments: {} });
    expect(listed.data.result.isError).toBe(false);
    expect(listed.data.result.structuredContent.posts).toHaveLength(1);

    setFetchHandler(() => new Response(JSON.stringify({ ok: true }), { status: 201 }));
    const published = await mcp(
      writeToken.value,
      "tools/call",
      { name: "publish_post", arguments: { id: post.id } },
      DEPLOY_ENV,
    );
    expect(published.data.result.isError).toBe(false);
    expect(published.data.result.structuredContent.event.action).toBe("publish");
    expect(published.data.result.structuredContent.event.seq).toBe(1);

    const deletedDraft = await mcp(writeToken.value, "tools/call", {
      name: "delete_draft",
      arguments: { id: post.id },
    });
    expect(deletedDraft.data.result.isError).toBe(false);
    expect(deletedDraft.data.result.structuredContent.unpublished).toBe(true);
  });

  it("answers initialize, ping and unknown methods", async () => {
    const token = await issueReadToken("mcp-misc");
    const init = await mcp(token.value, "initialize", {});
    expect(init.status).toBe(200);
    expect(init.data.result.serverInfo.name).toBe("krz-tech-cms");
    const ping = await mcp(token.value, "ping");
    expect(ping.status).toBe(200);
    const unknown = await mcp(token.value, "unknown/method");
    expect(unknown.data.error.code).toBe(-32601);
  });
});

void API;
void vi;
