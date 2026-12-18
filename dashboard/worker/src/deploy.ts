import type { Logger } from "@krz/observability";
import { serializeError } from "@krz/observability";
import type { Env } from "./env";
import { nowIso } from "./util";

export async function dispatchDeploy(env: Env, seq: number, logger: Logger): Promise<void> {
  if (!env.DEPLOY_WORKFLOW_TOKEN || !env.GITHUB_REPO) return;
  const [owner, repo] = env.GITHUB_REPO.split("/");
  if (!owner || !repo) return;
  try {
    const response = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/workflows/deploy.yml/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.DEPLOY_WORKFLOW_TOKEN}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "krz-tech-cms",
        },
        body: JSON.stringify({ ref: "main", inputs: { seq: String(seq) } }),
      },
    );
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
