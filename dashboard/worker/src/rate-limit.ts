import { AppError } from "@krz/observability";
import { sha256Hex } from "./util";
import type { Env } from "./env";

export interface RateLimitResult {
  allowed: boolean;
  retryAfter: number;
}

export async function checkRateLimit(
  env: Env,
  rawKey: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const key = await sha256Hex(`rate:${rawKey}`);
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

export async function enforceRateLimit(
  env: Env,
  rawKey: string,
  overrideLimit?: string,
  overrideWindow?: string,
): Promise<void> {
  const limit = Number(overrideLimit ?? env.AUTH_RATE_LIMIT ?? "30") || 30;
  const windowSeconds = Number(overrideWindow ?? env.AUTH_RATE_WINDOW ?? "60") || 60;
  const result = await checkRateLimit(env, rawKey, limit, windowSeconds);
  if (!result.allowed) {
    throw new AppError(
      "rate_limited",
      "試行回数が多すぎます。しばらく待ってから再試行してください。",
      {
        headers: { "Retry-After": String(result.retryAfter) },
      },
    );
  }
}
