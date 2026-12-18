import { AppError, notFound } from "@krz/observability";
import { nowIso, randomToken, sha256 } from "../util";

export interface ApiTokenRow {
  id: string;
  name: string;
  scope: "read" | "write";
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface ApiTokenMeta {
  id: string;
  name: string;
  scope: "read" | "write";
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

const TOKEN_PREFIX = "krz_";

export async function issueToken(
  db: D1Database,
  input: { name: string; scope: "read" | "write" },
): Promise<{ token: ApiTokenMeta; value: string }> {
  const id = crypto.randomUUID();
  const value = `${TOKEN_PREFIX}${randomToken(32)}`;
  const now = nowIso();
  await db
    .prepare(
      "INSERT INTO api_tokens (id, name, token_hash, scope, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id, input.name, await sha256(value), input.scope, now)
    .run();
  const row = await db
    .prepare("SELECT * FROM api_tokens WHERE id = ?")
    .bind(id)
    .first<ApiTokenRow>();
  return { token: toMeta(row!), value };
}

function toMeta(row: ApiTokenRow): ApiTokenMeta {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    revoked_at: row.revoked_at,
  };
}

export async function listTokens(db: D1Database): Promise<ApiTokenMeta[]> {
  const rows = await db
    .prepare("SELECT * FROM api_tokens ORDER BY created_at DESC")
    .all<ApiTokenRow>();
  return rows.results.map(toMeta);
}

export async function revokeToken(db: D1Database, id: string): Promise<ApiTokenMeta> {
  const row = await db
    .prepare("SELECT * FROM api_tokens WHERE id = ?")
    .bind(id)
    .first<ApiTokenRow>();
  if (!row) throw notFound("指定された API トークンが見つかりません。");
  if (!row.revoked_at) {
    await db.prepare("UPDATE api_tokens SET revoked_at = ? WHERE id = ?").bind(nowIso(), id).run();
  }
  return toMeta(
    (await db.prepare("SELECT * FROM api_tokens WHERE id = ?").bind(id).first<ApiTokenRow>())!,
  );
}

export interface TokenActor {
  id: string;
  name: string;
  scope: "read" | "write";
}

export async function authenticateToken(db: D1Database, value: string): Promise<TokenActor | null> {
  if (!value.startsWith(TOKEN_PREFIX)) return null;
  const hash = await sha256(value);
  const row = await db
    .prepare("SELECT * FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL")
    .bind(hash)
    .first<ApiTokenRow>();
  if (!row) return null;
  const minuteAgo = new Date(Date.now() - 60_000).toISOString();
  await db
    .prepare(
      "UPDATE api_tokens SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)",
    )
    .bind(nowIso(), row.id, minuteAgo)
    .run();
  return { id: row.id, name: row.name, scope: row.scope };
}
