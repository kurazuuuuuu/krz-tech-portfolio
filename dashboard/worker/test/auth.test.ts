import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { signJwt } from "./helpers.ts";
import { createSessionCookie, dash, raw, API, DASHBOARD } from "./helpers.ts";

function headersWith(jwt: string, extra: Record<string, string> = {}) {
  return { "Cf-Access-Jwt-Assertion": jwt, ...extra };
}

describe("Cloudflare Access JWT verification", () => {
  it("rejects expired, badly signed, wrong-audience and wrong-issuer tokens", async () => {
    const cases = [
      await signJwt("user-1", { expOffset: -10 }),
      await signJwt("user-1", { badSignature: true }),
      await signJwt("user-1", { aud: "other-aud" }),
      await signJwt("user-1", { iss: "https://other.cloudflareaccess.com" }),
      await signJwt("user-1", { kid: "unknown-kid" }),
    ];
    for (const jwt of cases) {
      const res = await dash("GET", "/api/v1/posts", { accessJwt: jwt, withSession: false });
      expect(res.status).toBe(401);
      expect(res.data.code).toBe("unauthenticated");
      expect(res.contentType).toContain("application/problem+json");
      expect(res.headers.get("WWW-Authenticate")).toBeTruthy();
    }
  });

  it("accepts a valid token and derives the actor subject from it", async () => {
    const res = await dash("GET", "/api/auth/state", { sub: "alice" });
    expect(res.status).toBe(200);
    expect(res.data.registered).toBe(false);
  });
});

describe("two-layer authentication", () => {
  it("requires a passkey session even with a valid Access JWT", async () => {
    const res = await dash("GET", "/api/v1/posts", { withSession: false });
    expect(res.status).toBe(401);
    expect(res.data.code).toBe("session_required");
    expect(res.data.type).toBe("https://dashboard.krz-tech.net/problems/session-required");
  });

  it("rejects a session bound to another subject", async () => {
    const res = await dash("GET", "/api/v1/posts", { sub: "alice", sessionSub: "bob" });
    expect(res.status).toBe(401);
    expect(res.data.code).toBe("session_required");
  });

  it("rejects expired sessions", async () => {
    const cookie = await createSessionCookie(env.DB, "user-1", "2000-01-01T00:00:00.000Z");
    const res = await dash("GET", "/api/v1/posts", {
      withSession: false,
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(401);
    expect(res.data.code).toBe("session_required");
  });

  it("accepts a matching Access subject and session", async () => {
    const res = await dash("GET", "/api/v1/posts");
    expect(res.status).toBe(200);
  });
});

describe("Origin and host protections", () => {
  it("rejects state-changing requests from a foreign Origin", async () => {
    const res = await dash("POST", "/api/v1/posts", {
      origin: "https://evil.example",
      body: { slug: "origin-test", title: "x", date: "2026-12-07" },
    });
    expect(res.status).toBe(403);
    expect(res.data.code).toBe("forbidden");
    const list = await dash("GET", "/api/v1/posts");
    expect(list.data.posts).toEqual([]);
  });

  it("rejects auth API requests without Origin", async () => {
    const res = await dash("POST", "/api/auth/login/options", { origin: null, body: {} });
    expect(res.status).toBe(403);
  });

  it("rejects workers.dev and unknown hosts", async () => {
    for (const url of [
      "https://krz-dashboard.workers.dev/api/v1/posts",
      "https://preview-123.krz-dashboard.workers.dev/api/v1/posts",
      "https://evil.example/api/v1/posts",
    ]) {
      const res = await raw("GET", url);
      expect(res.status).toBe(404);
      expect(res.data.code).toBe("not_found");
    }
  });

  it("keeps MCP and build APIs off the dashboard host and dashboard-only APIs off the api host", async () => {
    const mcp = await dash("POST", "/mcp", { body: {} });
    expect(mcp.status).toBe(404);
    const build = await dash("GET", "/api/build/bundle");
    expect(build.status).toBe(404);
    const authOnApi = await raw("GET", `${API}/api/auth/state`, {
      headers: headersWith(await signJwt("user-1")),
    });
    expect(authOnApi.status).toBe(404);
    const tokensOnApi = await raw("GET", `${API}/api/v1/tokens`, {
      headers: headersWith(await signJwt("user-1")),
    });
    expect(tokensOnApi.status).toBe(404);
    for (const token of ["test-build", "test-callback"]) {
      const res = await raw("GET", `${API}/api/v1/posts`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(401);
    }
  });

  it("adds security headers to dashboard responses", async () => {
    const res = await dash("GET", "/api/v1/posts");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
  });
});

describe("setup token, passkeys and sessions", () => {
  it("requires the setup token for the first passkey registration", async () => {
    const missing = await dash("POST", "/api/auth/register/options", {
      body: {},
      withSession: false,
    });
    expect(missing.status).toBe(401);
    const wrong = await dash("POST", "/api/auth/register/options", {
      body: { setup_token: "nope" },
      withSession: false,
    });
    expect(wrong.status).toBe(401);
    const ok = await dash("POST", "/api/auth/register/options", {
      body: { setup_token: "test-setup" },
      withSession: false,
    });
    expect(ok.status).toBe(200);
    expect(ok.data.challenge_id).toBeTruthy();
    expect(ok.data.options.rp.id).toBe("dashboard.krz-tech.net");
  });

  it("consumes challenges once and rejects reused challenges", async () => {
    const options = await dash("POST", "/api/auth/register/options", {
      body: { setup_token: "test-setup" },
      withSession: false,
    });
    const challengeId = options.data.challenge_id;
    const first = await dash("POST", "/api/auth/register/verify", {
      body: { setup_token: "test-setup", challenge_id: challengeId, response: {} },
      withSession: false,
    });
    expect(first.status).toBe(401);
    const second = await dash("POST", "/api/auth/register/verify", {
      body: { setup_token: "test-setup", challenge_id: challengeId, response: {} },
      withSession: false,
    });
    expect(second.status).toBe(401);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM passkeys").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("rotates the setup token only with a session and invalidates the previous token", async () => {
    const noSession = await dash("POST", "/api/auth/setup-token/rotate", { withSession: false });
    expect(noSession.status).toBe(401);
    const rotated = await dash("POST", "/api/auth/setup-token/rotate");
    expect(rotated.status).toBe(200);
    expect(rotated.data.setup_token).toBeTruthy();
    // 登録済みパスキーがある状態で、セッションなし・旧トークンでは登録できない
    await env.DB.prepare(
      "INSERT INTO passkeys (id, public_key, counter, transports, name, created_at) VALUES ('pk-1', 'x', 0, '[]', 'test', '2026-01-01')",
    ).run();
    const withOld = await dash("POST", "/api/auth/register/options", {
      body: { setup_token: "test-setup" },
      withSession: false,
    });
    expect(withOld.status).toBe(401);
    const withNew = await dash("POST", "/api/auth/register/options", {
      body: { setup_token: rotated.data.setup_token },
      withSession: false,
    });
    expect(withNew.status).toBe(200);
    // 初回登録後は環境変数のセットアップトークンが自動的に無効になる
    await env.DB.prepare("DELETE FROM settings WHERE key = 'setup_token_hash'").run();
    const envTokenAfterRegistration = await dash("POST", "/api/auth/register/options", {
      body: { setup_token: "test-setup" },
      withSession: false,
    });
    expect(envTokenAfterRegistration.status).toBe(401);
  });

  it("invalidates sessions on logout and revoke-all", async () => {
    const cookie = await createSessionCookie(env.DB, "user-1");
    const jwt = await signJwt("user-1");
    const logout = await raw("POST", `${DASHBOARD}/api/auth/logout`, {
      headers: { "Cf-Access-Jwt-Assertion": jwt, Cookie: cookie, Origin: DASHBOARD },
    });
    expect(logout.status).toBe(204);
    const afterLogout = await dash("GET", "/api/v1/posts", {
      withSession: false,
      headers: { Cookie: cookie },
    });
    expect(afterLogout.status).toBe(401);
    expect(afterLogout.data.code).toBe("session_required");

    const cookie2 = await createSessionCookie(env.DB, "user-1");
    const revoke = await dash("POST", "/api/auth/sessions/revoke-all", {
      withSession: false,
      headers: { Cookie: cookie2 },
    });
    expect(revoke.status).toBe(204);
    const afterRevoke = await dash("GET", "/api/v1/posts", {
      withSession: false,
      headers: { Cookie: cookie2 },
    });
    expect(afterRevoke.status).toBe(401);
  });
});

void API;
