import { AppError, conflict, notFound, slugTaken } from "@krz/observability";
import { readHtmlMetadata } from "@krz/renderer";
import { isCalendarDate, nextTimestamp, nowIso, sha256Hex, todayIn } from "../util";

export type PostKind = "md" | "html";
export type RevisionFormat = "markdown" | "html";

export interface RevisionRow {
  id: string;
  post_id: string;
  slug: string;
  title: string;
  date: string;
  updated: string;
  description: string | null;
  author: string | null;
  tags: string;
  format: RevisionFormat;
  markdown: string | null;
  html: string | null;
  pinned: number;
  thumbnail: string | null;
  content_hash: string;
  editor_subject: string | null;
  created_at: string;
}

export interface Revision {
  id: string;
  post_id: string;
  slug: string;
  title: string;
  date: string;
  updated: string;
  description: string | null;
  author: "ai" | "human" | null;
  tags: string[];
  format: RevisionFormat;
  markdown: string | null;
  html: string | null;
  pinned: boolean;
  thumbnail: string | null;
  content_hash: string;
  editor_subject: string | null;
  created_at: string;
}

export interface PostRow {
  id: string;
  kind: PostKind;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface PostSummary {
  id: string;
  kind: PostKind;
  created_at: string;
  updated_at: string;
  published: boolean;
  published_slug: string | null;
  title: string;
  slug: string;
  date: string;
  updated: string;
  format: RevisionFormat;
  pinned: boolean;
}

export interface PostDetail {
  id: string;
  kind: PostKind;
  created_at: string;
  updated_at: string;
  draft: Revision;
  published: Revision | null;
  published_at: string | null;
}

export interface DraftFields {
  slug: string;
  title: string;
  date: string;
  updated?: string;
  description?: string | null;
  author?: "ai" | "human" | null;
  tags?: string[];
  format?: RevisionFormat;
  markdown?: string | null;
  html?: string | null;
  pinned?: boolean;
  thumbnail?: string | null;
}

export interface PublishEvent {
  seq: number;
  post_id: string | null;
  revision_id: string | null;
  action: "publish" | "rollback" | "delete";
  actor_type: string;
  actor_id: string;
  build_status: "pending" | "running" | "success" | "failure" | "cancelled";
  attempt: number;
  build_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface SnapshotPost extends Revision {
  published_seq: number;
}

export interface SnapshotMedia {
  id: string;
  filename: string;
  content_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  download_url: string;
}

export interface Snapshot {
  seq: number;
  posts: SnapshotPost[];
  media: SnapshotMedia[];
  redirects: { from: string; to: string }[];
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function fieldError(field: string, code: string, detail: string): never {
  throw new AppError("validation_failed", "入力内容を確認してください。", {
    extensions: { errors: [{ pointer: `#/${field}`, code, detail }] },
  });
}

export function assertSlug(raw: string): string {
  const slug = raw.normalize("NFC");
  if (slug.length === 0) fieldError("slug", "too_small", "スラッグを入力してください。");
  if (
    CONTROL_CHARS.test(slug) ||
    slug.includes("/") ||
    slug.includes("\\") ||
    slug.includes("..")
  ) {
    fieldError("slug", "invalid_format", "スラッグにスラッシュや .. を含めることはできません。");
  }
  if (!SLUG_PATTERN.test(slug)) {
    fieldError(
      "slug",
      "invalid_format",
      "スラッグは英小文字・数字・ハイフンだけで指定してください。",
    );
  }
  if (slug.length > 120) fieldError("slug", "too_big", "スラッグは 120 文字以内にしてください。");
  return slug;
}

export function assertDatePair(date: string, updated: string) {
  if (!isCalendarDate(date))
    fieldError("date", "invalid_calendar_date", "公開日を YYYY-MM-DD の有効な日付にしてください。");
  if (!isCalendarDate(updated))
    fieldError(
      "updated",
      "invalid_calendar_date",
      "更新日を YYYY-MM-DD の有効な日付にしてください。",
    );
  if (updated < date)
    fieldError("updated", "invalid_calendar_date", "更新日は公開日以降の日付にしてください。");
}

export function parseRevision(row: RevisionRow): Revision {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags || "[]");
    if (Array.isArray(parsed)) tags = parsed.map(String);
  } catch {
    tags = [];
  }
  return {
    ...row,
    author: row.author === "ai" || row.author === "human" ? row.author : null,
    tags,
    pinned: Boolean(row.pinned),
  };
}

export function extractMediaFilenames(content: string | null | undefined): string[] {
  if (!content) return [];
  const names = new Set<string>();
  const add = (raw: string) => {
    if (!raw) return;
    const cleaned = raw.split(/[?#]/)[0];
    const base = cleaned.split("/").pop();
    if (!base) return;
    try {
      names.add(decodeURIComponent(base));
    } catch {
      names.add(base);
    }
  };
  for (const match of content.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) add(match[1]);
  for (const match of content.matchAll(/<img\b[^>]*\bsrc\s*=\s*"([^"]+)"/gi)) add(match[1]);
  for (const match of content.matchAll(/<img\b[^>]*\bsrc\s*=\s*'([^']+)'/gi)) add(match[1]);
  return [...names];
}

async function contentHash(content: string) {
  return (await sha256Hex(content)).slice(0, 16);
}

function escapeMeta(value: string) {
  return value.replace(
    /[&<>"]/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!,
  );
}

function setHeadMeta(
  html: string,
  tags: {
    title?: string;
    description?: string;
    keywords?: string;
    author?: string;
    image?: string;
  },
) {
  let out = html;
  if (tags.title !== undefined) {
    if (/<title[^>]*>[\s\S]*?<\/title>/i.test(out)) {
      out = out.replace(
        /<title[^>]*>[\s\S]*?<\/title>/i,
        `<title>${escapeMeta(tags.title)}</title>`,
      );
    } else if (/<head[^>]*>/i.test(out)) {
      out = out.replace(/<head[^>]*>/i, (m) => `${m}<title>${escapeMeta(tags.title!)}</title>`);
    } else {
      out = `<title>${escapeMeta(tags.title)}</title>${out}`;
    }
  }
  const upsertMeta = (attr: "name" | "property", key: string, content: string) => {
    const re = new RegExp(`<meta\\b(?=[^>]*${attr}\\s*=\\s*["']${key}["'])[^>]*>`, "i");
    const tag = `<meta ${attr}="${key}" content="${escapeMeta(content)}" />`;
    if (re.test(out)) out = out.replace(re, tag);
    else if (/<\/head>/i.test(out)) out = out.replace(/<\/head>/i, (m) => `${tag}\n${m}`);
    else out = `${tag}\n${out}`;
  };
  if (tags.description !== undefined) upsertMeta("name", "description", tags.description);
  if (tags.keywords !== undefined) upsertMeta("name", "keywords", tags.keywords);
  if (tags.author !== undefined) upsertMeta("name", "artifacts-author", tags.author);
  if (tags.image !== undefined) upsertMeta("property", "og:image", tags.image);
  return out;
}

interface MergedInput extends DraftFields {
  slug: string;
  title: string;
  date: string;
  updated: string;
  format: RevisionFormat;
  markdown: string | null;
  html: string | null;
  tags: string[];
  author: "ai" | "human" | null;
  pinned: boolean;
  description: string | null;
  thumbnail: string | null;
}

function normalizeFields(input: DraftFields, previous?: Revision): MergedInput {
  const slug = assertSlug(input.slug ?? previous?.slug ?? "");
  const format: RevisionFormat = input.format ?? previous?.format ?? "markdown";
  if (format !== "markdown" && format !== "html") {
    fieldError("format", "invalid_value", "形式は markdown か html を指定してください。");
  }
  const markdown = format === "markdown" ? (input.markdown ?? previous?.markdown ?? "") : null;
  let html = format === "html" ? (input.html ?? previous?.html ?? "") : null;
  let title = (input.title ?? previous?.title ?? "").trim();
  let description =
    input.description !== undefined ? input.description : (previous?.description ?? null);
  let tags = input.tags !== undefined ? input.tags : (previous?.tags ?? []);
  let author = input.author !== undefined ? input.author : (previous?.author ?? null);
  let pinned = input.pinned !== undefined ? input.pinned : (previous?.pinned ?? false);
  const thumbnail = input.thumbnail !== undefined ? input.thumbnail : (previous?.thumbnail ?? null);

  if (format === "html" && html) {
    const extracted = readHtmlMetadata(html);
    if (!title && extracted.title) title = extracted.title;
    if (description === null && extracted.excerpt) description = extracted.excerpt;
    if (input.tags === undefined && previous === undefined) tags = extracted.tags;
    if (author === null && extracted.author) author = extracted.author;
    if (input.pinned === undefined && previous === undefined) pinned = extracted.pinned;
    html = setHeadMeta(html, {
      title,
      ...(description !== null ? { description } : {}),
      keywords: tags.join(", "),
      ...(author ? { author } : {}),
      ...(thumbnail ? { image: thumbnail } : {}),
    });
  }

  if (!title) fieldError("title", "too_small", "タイトルを入力してください。");

  const date = input.date ?? previous?.date ?? "";
  let updated: string;
  if (input.updated !== undefined) {
    updated = input.updated;
  } else if (previous) {
    const bodyChanged =
      (format === "markdown" && markdown !== previous.markdown) ||
      (format === "html" && html !== previous.html);
    if (bodyChanged) {
      const today = todayIn("Asia/Tokyo");
      updated = today < date ? date : today;
    } else {
      updated = previous.updated;
    }
  } else {
    updated = date;
  }
  assertDatePair(date, updated);

  return {
    slug,
    title,
    date,
    updated,
    format,
    markdown,
    html,
    description,
    tags,
    author,
    pinned,
    thumbnail,
  };
}

function revisionInsert(
  db: D1Database,
  postId: string,
  fields: MergedInput,
  actor: string,
  createdAt: string,
  hash: string,
  guardUpdatedAt?: string,
) {
  const id = crypto.randomUUID();
  const row: RevisionRow = {
    id,
    post_id: postId,
    slug: fields.slug,
    title: fields.title,
    date: fields.date,
    updated: fields.updated,
    description: fields.description,
    author: fields.author,
    tags: JSON.stringify(fields.tags),
    format: fields.format,
    markdown: fields.markdown,
    html: fields.html,
    pinned: fields.pinned ? 1 : 0,
    thumbnail: fields.thumbnail,
    content_hash: hash,
    editor_subject: actor,
    created_at: createdAt,
  };
  const values = [
    row.id,
    row.post_id,
    row.slug,
    row.title,
    row.date,
    row.updated,
    row.description,
    row.author,
    row.tags,
    row.format,
    row.markdown,
    row.html,
    row.pinned,
    row.thumbnail,
    row.content_hash,
    row.editor_subject,
    row.created_at,
  ];
  const columns =
    "id, post_id, slug, title, date, updated, description, author, tags, format, markdown, html, pinned, thumbnail, content_hash, editor_subject, created_at";
  const placeholders = values.map(() => "?").join(", ");
  const statement = guardUpdatedAt
    ? db
        .prepare(
          `INSERT INTO revisions (${columns})
           SELECT ${placeholders}
           WHERE (SELECT updated_at FROM posts WHERE id = ? AND deleted_at IS NULL) = ?
             AND NOT EXISTS (SELECT 1 FROM revisions WHERE post_id = ? AND created_at = ?)`,
        )
        .bind(...values, postId, guardUpdatedAt, postId, row.created_at)
    : db.prepare(`INSERT INTO revisions (${columns}) VALUES (${placeholders})`).bind(...values);
  return { statement, row };
}

async function assertSlugAvailable(db: D1Database, slug: string, postId?: string) {
  const row = await db
    .prepare(
      `SELECT p.post_id FROM published p JOIN revisions r ON r.id = p.revision_id
       WHERE r.slug = ? AND p.post_id != ? LIMIT 1`,
    )
    .bind(slug, postId ?? "")
    .first<{ post_id: string }>();
  if (row)
    throw slugTaken("同じスラッグの記事がすでに公開されています。別のスラッグを指定してください。");
}

export async function latestRevisionRow(
  db: D1Database,
  postId: string,
): Promise<RevisionRow | null> {
  return db
    .prepare("SELECT * FROM revisions WHERE post_id = ? ORDER BY rowid DESC LIMIT 1")
    .bind(postId)
    .first<RevisionRow>();
}

async function ensurePost(db: D1Database, postId: string): Promise<PostRow> {
  const post = await db
    .prepare("SELECT * FROM posts WHERE id = ? AND deleted_at IS NULL")
    .bind(postId)
    .first<PostRow>();
  if (!post) throw notFound("指定された記事が見つかりません。一覧から選び直してください。");
  return post;
}

export async function getPost(db: D1Database, postId: string): Promise<PostDetail> {
  const post = await ensurePost(db, postId);
  const draftRow = await latestRevisionRow(db, postId);
  if (!draftRow) throw notFound("記事のリビジョンが見つかりません。");
  const publishedRow = await db
    .prepare(
      `SELECT r.*, p.published_at FROM published p JOIN revisions r ON r.id = p.revision_id WHERE p.post_id = ?`,
    )
    .bind(postId)
    .first<RevisionRow & { published_at: string }>();
  return {
    id: post.id,
    kind: post.kind,
    created_at: post.created_at,
    updated_at: post.updated_at,
    draft: parseRevision(draftRow),
    published: publishedRow ? parseRevision(publishedRow) : null,
    published_at: publishedRow?.published_at ?? null,
  };
}

export async function listPosts(
  db: D1Database,
  options: { cursor?: string; limit?: number } = {},
): Promise<{ posts: PostSummary[]; next_cursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  let cursorValue: { updated_at: string; id: string } | null = null;
  if (options.cursor) {
    try {
      const decoded = JSON.parse(atob(options.cursor.replace(/-/g, "+").replace(/_/g, "/")));
      if (typeof decoded.updated_at === "string" && typeof decoded.id === "string")
        cursorValue = decoded;
    } catch {
      // 不正なカーソルは先頭から
    }
  }
  const rows = cursorValue
    ? await db
        .prepare(
          `SELECT * FROM posts WHERE deleted_at IS NULL AND (updated_at < ? OR (updated_at = ? AND id < ?))
           ORDER BY updated_at DESC, id DESC LIMIT ?`,
        )
        .bind(cursorValue.updated_at, cursorValue.updated_at, cursorValue.id, limit + 1)
        .all<PostRow>()
    : await db
        .prepare(
          "SELECT * FROM posts WHERE deleted_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT ?",
        )
        .bind(limit + 1)
        .all<PostRow>();
  const page = rows.results.slice(0, limit);
  const posts: PostSummary[] = [];
  for (const post of page) {
    const draftRow = await latestRevisionRow(db, post.id);
    if (!draftRow) continue;
    const draft = parseRevision(draftRow);
    const published_row = await db
      .prepare(
        `SELECT r.slug FROM published p JOIN revisions r ON r.id = p.revision_id WHERE p.post_id = ?`,
      )
      .bind(post.id)
      .first<{ slug: string }>();
    posts.push({
      id: post.id,
      kind: post.kind,
      created_at: post.created_at,
      updated_at: post.updated_at,
      published: Boolean(published_row),
      published_slug: published_row?.slug ?? null,
      title: draft.title,
      slug: draft.slug,
      date: draft.date,
      updated: draft.updated,
      format: draft.format,
      pinned: draft.pinned,
    });
  }
  const last = page.at(-1);
  const next_cursor =
    rows.results.length > limit && last
      ? btoa(JSON.stringify({ updated_at: last.updated_at, id: last.id }))
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=+$/, "")
      : null;
  return { posts, next_cursor };
}

export async function createDraft(
  db: D1Database,
  input: DraftFields,
  actor: string,
): Promise<PostDetail> {
  const fields = normalizeFields(input);
  await assertSlugAvailable(db, fields.slug);
  const id = crypto.randomUUID();
  const createdAt = nowIso();
  const kind: PostKind = fields.format === "html" ? "html" : "md";
  const hash = await contentHash(
    (fields.format === "markdown" ? fields.markdown : fields.html) ?? "",
  );
  const { statement: revisionStatement } = revisionInsert(db, id, fields, actor, createdAt, hash);
  await db.batch([
    db
      .prepare("INSERT INTO posts (id, kind, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .bind(id, kind, createdAt, createdAt),
    revisionStatement,
  ]);
  return getPost(db, id);
}

export async function updateDraft(
  db: D1Database,
  postId: string,
  input: Partial<DraftFields> & { base_updated_at: string },
  actor: string,
): Promise<PostDetail> {
  const post = await ensurePost(db, postId);
  if (post.updated_at !== input.base_updated_at) {
    const current = await getPost(db, postId);
    throw conflict(
      "別の更新が先に入っています。最新の内容を確認してから保存してください。",
      current,
    );
  }
  const previousRow = await latestRevisionRow(db, postId);
  if (!previousRow) throw notFound("記事のリビジョンが見つかりません。");
  const previous = parseRevision(previousRow);
  const fields = normalizeFields(
    {
      ...input,
      slug: input.slug ?? previous.slug,
      title: input.title ?? previous.title,
      date: input.date ?? previous.date,
    },
    previous,
  );
  await assertSlugAvailable(db, fields.slug, postId);
  const createdAt = nextTimestamp(post.updated_at);
  const hash = await contentHash(
    (fields.format === "markdown" ? fields.markdown : fields.html) ?? "",
  );
  const { statement: revisionStatement } = revisionInsert(
    db,
    postId,
    fields,
    actor,
    createdAt,
    hash,
    createdAt,
  );
  const results = await db.batch([
    db
      .prepare(
        "UPDATE posts SET updated_at = ? WHERE id = ? AND deleted_at IS NULL AND updated_at = ?",
      )
      .bind(createdAt, postId, post.updated_at),
    revisionStatement,
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) === 0) {
    const current = await getPost(db, postId);
    throw conflict(
      "別の更新が先に入っています。最新の内容を確認してから保存してください。",
      current,
    );
  }
  return getPost(db, postId);
}

async function flattenRedirect(db: D1Database, fromSlug: string, toSlug: string) {
  const rows = await db
    .prepare("SELECT from_slug, to_slug FROM redirects")
    .all<{ from_slug: string; to_slug: string }>();
  const map = new Map(rows.results.map((r) => [r.from_slug, r.to_slug]));
  map.set(fromSlug, toSlug);
  let cursor = toSlug;
  for (let i = 0; i < 100; i++) {
    const next = map.get(cursor);
    if (!next) return;
    if (next === fromSlug) {
      fieldError(
        "slug",
        "invalid_value",
        "リダイレクトが循環するため、このスラッグには変更できません。",
      );
    }
    cursor = next;
  }
}

async function referencedMedia(db: D1Database, content: string | null) {
  const names = extractMediaFilenames(content);
  if (!names.length) return [];
  const placeholders = names.map(() => "?").join(",");
  const rows = await db
    .prepare(`SELECT id FROM media WHERE filename IN (${placeholders})`)
    .bind(...names)
    .all<{ id: string }>();
  return rows.results.map((r) => r.id);
}

interface EventInput {
  postId: string;
  revisionId: string | null;
  action: "publish" | "rollback" | "delete";
  actorType: string;
  actorId: string;
}

async function appendPublishTrigger(
  db: D1Database,
  postId: string,
  revisionId: string,
  newSlug: string,
  statements: D1PreparedStatement[],
) {
  const oldRow = await db
    .prepare(
      `SELECT r.id, r.slug FROM published p JOIN revisions r ON r.id = p.revision_id WHERE p.post_id = ?`,
    )
    .bind(postId)
    .first<{ id: string; slug: string }>();
  if (oldRow && oldRow.slug !== newSlug) {
    await flattenRedirect(db, oldRow.slug, newSlug);
    statements.push(
      db.prepare("DELETE FROM redirects WHERE from_slug = ?").bind(newSlug),
      db.prepare("UPDATE redirects SET to_slug = ? WHERE to_slug = ?").bind(newSlug, oldRow.slug),
      db
        .prepare(
          "INSERT OR REPLACE INTO redirects (from_slug, to_slug, created_at) VALUES (?, ?, ?)",
        )
        .bind(oldRow.slug, newSlug, nowIso()),
    );
  } else {
    statements.push(db.prepare("DELETE FROM redirects WHERE from_slug = ?").bind(newSlug));
  }
  // 公開するリビジョンのメディア参照を固定する
  const revision = await db
    .prepare("SELECT markdown, html, thumbnail FROM revisions WHERE id = ?")
    .bind(revisionId)
    .first<{ markdown: string | null; html: string | null; thumbnail: string | null }>();
  const content = revision?.markdown ?? revision?.html ?? null;
  const names = extractMediaFilenames(content);
  if (revision?.thumbnail) {
    const base = revision.thumbnail.split(/[?#]/)[0].split("/").pop();
    if (base) names.push(base);
  }
  const mediaIds = names.length
    ? (
        await db
          .prepare(`SELECT id FROM media WHERE filename IN (${names.map(() => "?").join(",")})`)
          .bind(...names)
          .all<{ id: string }>()
      ).results.map((row) => row.id)
    : [];
  for (const mediaId of mediaIds) {
    statements.push(
      db
        .prepare("INSERT OR IGNORE INTO revision_media (revision_id, media_id) VALUES (?, ?)")
        .bind(revisionId, mediaId),
    );
  }
}

export async function publishPost(
  db: D1Database,
  postId: string,
  actorType: string,
  actorId: string,
): Promise<PublishEvent> {
  const post = await ensurePost(db, postId);
  const draftRow = await latestRevisionRow(db, postId);
  if (!draftRow) throw notFound("記事のリビジョンが見つかりません。");
  const draft = parseRevision(draftRow);
  await assertSlugAvailable(db, draft.slug, postId);
  const now = nowIso();
  const statements: D1PreparedStatement[] = [];
  await appendPublishTrigger(db, postId, draftRow.id, draft.slug, statements);
  const eventStatement = db
    .prepare(
      `INSERT INTO publish_events (post_id, revision_id, action, actor_type, actor_id, build_status, attempt, created_at, updated_at)
       VALUES (?, ?, 'publish', ?, ?, 'pending', 1, ?, ?)`,
    )
    .bind(postId, draftRow.id, actorType, actorId, now, now);
  statements.push(
    eventStatement,
    db
      .prepare(
        `INSERT INTO published (post_id, revision_id, published_at) VALUES (?, ?, ?)
         ON CONFLICT(post_id) DO UPDATE SET revision_id = excluded.revision_id, published_at = excluded.published_at`,
      )
      .bind(postId, draftRow.id, now),
  );
  const eventIndex = statements.length - 2;
  const results = await db.batch(statements);
  const seq = Number(results[eventIndex]?.meta?.last_row_id ?? 0);
  return getBuildEvent(db, seq);
}

export async function rollbackPost(
  db: D1Database,
  postId: string,
  revisionId: string,
  actorType: string,
  actorId: string,
): Promise<PublishEvent> {
  await ensurePost(db, postId);
  const targetRow = await db
    .prepare("SELECT * FROM revisions WHERE id = ? AND post_id = ?")
    .bind(revisionId, postId)
    .first<RevisionRow>();
  if (!targetRow) throw notFound("指定されたリビジョンが見つかりません。");
  const target = parseRevision(targetRow);
  await assertSlugAvailable(db, target.slug, postId);
  const now = nowIso();
  const statements: D1PreparedStatement[] = [];
  await appendPublishTrigger(db, postId, targetRow.id, target.slug, statements);
  const eventStatement = db
    .prepare(
      `INSERT INTO publish_events (post_id, revision_id, action, actor_type, actor_id, build_status, attempt, created_at, updated_at)
       VALUES (?, ?, 'rollback', ?, ?, 'pending', 1, ?, ?)`,
    )
    .bind(postId, targetRow.id, actorType, actorId, now, now);
  statements.push(
    eventStatement,
    db
      .prepare(
        `INSERT INTO published (post_id, revision_id, published_at) VALUES (?, ?, ?)
         ON CONFLICT(post_id) DO UPDATE SET revision_id = excluded.revision_id, published_at = excluded.published_at`,
      )
      .bind(postId, targetRow.id, now),
  );
  const eventIndex = statements.length - 2;
  const results = await db.batch(statements);
  const seq = Number(results[eventIndex]?.meta?.last_row_id ?? 0);
  return getBuildEvent(db, seq);
}

export async function deletePost(
  db: D1Database,
  postId: string,
  actorType: string,
  actorId: string,
): Promise<{ deleted: boolean; unpublished: boolean; event: PublishEvent | null }> {
  const post = await ensurePost(db, postId);
  const publishedRow = await db
    .prepare("SELECT revision_id FROM published WHERE post_id = ?")
    .bind(postId)
    .first<{ revision_id: string }>();
  if (publishedRow) {
    const now = nowIso();
    const eventStatement = db
      .prepare(
        `INSERT INTO publish_events (post_id, revision_id, action, actor_type, actor_id, build_status, attempt, created_at, updated_at)
         VALUES (?, ?, 'delete', ?, ?, 'pending', 1, ?, ?)`,
      )
      .bind(postId, publishedRow.revision_id, actorType, actorId, now, now);
    const results = await db.batch([
      eventStatement,
      db.prepare("DELETE FROM published WHERE post_id = ?").bind(postId),
      db
        .prepare("UPDATE posts SET deleted_at = ?, updated_at = ? WHERE id = ?")
        .bind(now, now, postId),
    ]);
    const seq = Number(results[0]?.meta?.last_row_id ?? 0);
    return { deleted: true, unpublished: true, event: await getBuildEvent(db, seq) };
  }
  await db.batch([
    db
      .prepare(
        "DELETE FROM revision_media WHERE revision_id IN (SELECT id FROM revisions WHERE post_id = ?)",
      )
      .bind(postId),
    db.prepare("DELETE FROM revisions WHERE post_id = ?").bind(postId),
    db.prepare("DELETE FROM posts WHERE id = ?").bind(post.id),
  ]);
  return { deleted: true, unpublished: false, event: null };
}

export async function getBuildEvent(db: D1Database, seq: number): Promise<PublishEvent> {
  const row = await db
    .prepare("SELECT * FROM publish_events WHERE seq = ?")
    .bind(seq)
    .first<PublishEvent>();
  if (!row) throw notFound("指定された公開イベントが見つかりません。");
  return row;
}

export async function listBuildEvents(db: D1Database, limit = 50): Promise<PublishEvent[]> {
  const rows = await db
    .prepare("SELECT * FROM publish_events ORDER BY seq DESC LIMIT ?")
    .bind(Math.min(Math.max(limit, 1), 100))
    .all<PublishEvent>();
  return rows.results;
}

export async function retryBuild(
  db: D1Database,
  seq: number,
  actorType: string,
  actorId: string,
): Promise<PublishEvent> {
  const event = await getBuildEvent(db, seq);
  if (event.build_status !== "failure" && event.build_status !== "cancelled") {
    throw conflict("失敗またはキャンセルされたビルドだけ再実行できます。", event);
  }
  const now = nowIso();
  await db
    .prepare(
      "UPDATE publish_events SET build_status = 'pending', attempt = attempt + 1, build_url = NULL, updated_at = ? WHERE seq = ?",
    )
    .bind(now, seq)
    .run();
  return getBuildEvent(db, seq);
}

export async function reportBuildStatus(
  db: D1Database,
  seq: number,
  status: "running" | "success" | "failure" | "cancelled",
  buildUrl?: string | null,
): Promise<PublishEvent> {
  await getBuildEvent(db, seq);
  const now = nowIso();
  await db
    .prepare(
      "UPDATE publish_events SET build_status = ?, build_url = COALESCE(?, build_url), updated_at = ? WHERE seq = ?",
    )
    .bind(status, buildUrl ?? null, now, seq)
    .run();
  return getBuildEvent(db, seq);
}

export function latestEventSeq(db: D1Database): Promise<number> {
  return db
    .prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM publish_events")
    .first<{ seq: number }>()
    .then((row) => row?.seq ?? 0);
}

export async function resolveSnapshot(
  db: D1Database,
  apiOrigin: string,
  requestedSeq?: number,
): Promise<Snapshot> {
  const maxSeq = await latestEventSeq(db);
  let seq: number;
  if (requestedSeq === undefined) {
    seq = maxSeq;
  } else {
    const exists = await db
      .prepare("SELECT 1 AS ok FROM publish_events WHERE seq = ?")
      .bind(requestedSeq)
      .first();
    if (!exists && requestedSeq !== 0)
      throw notFound("指定された公開番号のスナップショットが見つかりません。");
    seq = requestedSeq;
  }
  const events =
    seq === 0
      ? { results: [] as { seq: number; post_id: string; revision_id: string; action: string }[] }
      : await db
          .prepare(
            "SELECT seq, post_id, revision_id, action FROM publish_events WHERE seq <= ? ORDER BY seq ASC",
          )
          .bind(seq)
          .all<{ seq: number; post_id: string; revision_id: string; action: string }>();
  const folded = new Map<string, { revisionId: string; seq: number }>();
  for (const event of events.results) {
    if (!event.post_id) continue;
    if (event.action === "delete") {
      folded.delete(event.post_id);
    } else if (event.revision_id) {
      folded.set(event.post_id, { revisionId: event.revision_id, seq: event.seq });
    }
  }
  const posts: SnapshotPost[] = [];
  const mediaIds = new Set<string>();
  for (const [postId, entry] of folded) {
    const row = await db
      .prepare("SELECT * FROM revisions WHERE id = ? AND post_id = ?")
      .bind(entry.revisionId, postId)
      .first<RevisionRow>();
    if (!row) continue;
    posts.push({ ...parseRevision(row), published_seq: entry.seq });
    const refs = await db
      .prepare("SELECT media_id FROM revision_media WHERE revision_id = ?")
      .bind(entry.revisionId)
      .all<{ media_id: string }>();
    for (const ref of refs.results) mediaIds.add(ref.media_id);
  }
  const media: SnapshotMedia[] = [];
  for (const mediaId of mediaIds) {
    const row = await db.prepare("SELECT * FROM media WHERE id = ?").bind(mediaId).first<{
      id: string;
      filename: string;
      content_type: string;
      bytes: number;
      width: number | null;
      height: number | null;
      sha256: string;
    }>();
    if (!row) continue;
    media.push({
      id: row.id,
      filename: row.filename,
      content_type: row.content_type,
      bytes: row.bytes,
      width: row.width,
      height: row.height,
      sha256: row.sha256,
      download_url: `${apiOrigin}/api/build/media/${row.id}?seq=${seq}`,
    });
  }
  const publishedSlugs = new Set(posts.map((p) => p.slug));
  const allRedirects = await db
    .prepare("SELECT from_slug, to_slug FROM redirects")
    .all<{ from_slug: string; to_slug: string }>();
  const redirectMap = new Map(allRedirects.results.map((r) => [r.from_slug, r.to_slug]));
  const redirects: { from: string; to: string }[] = [];
  for (const { from_slug } of allRedirects.results) {
    if (publishedSlugs.has(from_slug)) continue;
    let target = from_slug;
    let ok = true;
    for (let i = 0; i < 100; i++) {
      const next = redirectMap.get(target);
      if (!next) {
        ok = false;
        break;
      }
      target = next;
      if (publishedSlugs.has(target)) break;
    }
    if (ok && target !== from_slug && publishedSlugs.has(target)) {
      redirects.push({ from: from_slug, to: target });
    }
  }
  return { seq, posts, media, redirects };
}

export async function isMediaInSnapshot(
  db: D1Database,
  seq: number | undefined,
  mediaId: string,
  apiOrigin: string,
): Promise<boolean> {
  const snapshot = await resolveSnapshot(db, apiOrigin, seq);
  return snapshot.media.some((m) => m.id === mediaId);
}
