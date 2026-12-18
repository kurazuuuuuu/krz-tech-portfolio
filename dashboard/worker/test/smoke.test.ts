import { describe, expect, it } from "vitest";
import { API, DASHBOARD, api, dash, raw } from "./helpers";

describe("smoke", () => {
  it("rejects missing Access JWT on dashboard API", async () => {
    const res = await dash("GET", "/api/v1/posts", { accessJwt: null, withSession: false });
    expect(res.status).toBe(401);
    expect(res.contentType).toContain("application/problem+json");
    expect(res.data.code).toBe("unauthenticated");
  });

  it("rejects unknown host", async () => {
    const res = await raw("GET", "https://evil.example/api/v1/posts");
    expect(res.status).toBe(404);
    expect(res.data.code).toBe("not_found");
  });

  it("rejects api host without token", async () => {
    const res = await api("GET", "/api/v1/posts");
    expect(res.status).toBe(401);
  });

  it("dashboard works with access + session", async () => {
    const res = await dash("GET", "/api/v1/posts");
    expect(res.status).toBe(200);
    expect(res.data.posts).toEqual([]);
  });

  it("host constants", () => {
    expect(DASHBOARD).toContain("dashboard");
    expect(API).toContain("api");
  });
});
