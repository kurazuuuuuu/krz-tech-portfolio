import { connect } from "cloudflare:sockets";
import type { Logger } from "@krz/observability";
import { serializeError } from "@krz/observability";
import type { Env } from "./env";
import { nowIso } from "./util";

// Cloudflare Workers の fetch() から api.github.com への TLS ハンドシェイクが
// 525 になる環境があるため、その場合だけ cloudflare:sockets の TLS 接続で HTTP/1.1 を直接送る。
async function dispatchViaSocket(
  owner: string,
  repo: string,
  token: string,
  seq: number,
): Promise<number> {
  const body = JSON.stringify({ ref: "main", inputs: { seq: String(seq) } });
  const requestPath = `/repos/${owner}/${repo}/actions/workflows/deploy.yml/dispatches`;
  const socket = connect(
    { hostname: "api.github.com", port: 443 },
    { secureTransport: "on", allowHalfOpen: true },
  );
  await socket.opened;
  const encoder = new TextEncoder();
  const payload = encoder.encode(body);
  const request = [
    `POST ${requestPath} HTTP/1.1`,
    "Host: api.github.com",
    `Authorization: Bearer ${token}`,
    "Accept: application/vnd.github+json",
    "Content-Type: application/json",
    `Content-Length: ${payload.length}`,
    "User-Agent: krz-tech-cms",
    "Connection: close",
    "",
    "",
  ].join("\r\n");
  const writer = socket.writable.getWriter();
  const combined = new Uint8Array(encoder.encode(request).length + payload.length);
  combined.set(encoder.encode(request), 0);
  combined.set(payload, encoder.encode(request).length);
  await writer.write(combined);
  const reader = socket.readable.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (!buffer.includes("\r\n")) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (chunk.value) buffer += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
    await writer.close().catch(() => {});
    await socket.close().catch(() => {});
  }
  const match = /^HTTP\/1\.[01] (\d{3})/.exec(buffer);
  return match ? Number(match[1]) : 0;
}

export async function dispatchDeploy(env: Env, seq: number, logger: Logger): Promise<void> {
  if (!env.DEPLOY_WORKFLOW_TOKEN || !env.GITHUB_REPO) return;
  const [owner, repo] = env.GITHUB_REPO.split("/");
  if (!owner || !repo) return;
  try {
    const body = JSON.stringify({ ref: "main", inputs: { seq: String(seq) } });
    const url = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/deploy.yml/dispatches`;
    let response: Response | null = null;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.DEPLOY_WORKFLOW_TOKEN}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "krz-tech-cms",
        },
        body,
      });
      if (response.status === 525) response = null;
    } catch {
      response = null;
    }
    if (!response) {
      const status = await dispatchViaSocket(owner, repo, env.DEPLOY_WORKFLOW_TOKEN, seq);
      if (status < 200 || status >= 300) {
        throw new Error(`GitHub Actions dispatch failed with ${status}`);
      }
      return;
    }
    if (!response.ok) throw new Error(`GitHub Actions dispatch failed with ${response.status}`);
  } catch (error) {
    logger.warn("build", "deploy dispatch failed", {
      seq,
      status: "failure",
      attempt: 1,
      error: serializeError(error),
    });
    await env.DB.prepare(
      "UPDATE publish_events SET build_status = 'failure', build_url = ?, updated_at = ? WHERE seq = ?",
    )
      .bind(String(error instanceof Error ? error.message : error).slice(0, 200), nowIso(), seq)
      .run();
  }
}
