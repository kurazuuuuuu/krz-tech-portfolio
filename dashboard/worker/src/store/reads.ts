export interface ReadPageSummary {
  site: string;
  page: string;
  visits: number;
  blocks: number;
}

export interface ReadBlockSummary {
  site: string;
  page: string;
  block_id: string;
  block_kind: string;
  label: string | null;
  chars: number;
  content_hash: string | null;
  samples: number;
  reached_rate: number;
  avg_visible_ms: number;
  total_visible_ms: number;
}

export async function listReadPages(db: D1Database, site?: string): Promise<ReadPageSummary[]> {
  const rows = site
    ? await db
        .prepare(
          `SELECT site, page, COUNT(DISTINCT visit_id) AS visits, COUNT(*) AS blocks
           FROM block_visits WHERE site = ? GROUP BY site, page ORDER BY site, page`,
        )
        .bind(site)
        .all<ReadPageSummary>()
    : await db
        .prepare(
          `SELECT site, page, COUNT(DISTINCT visit_id) AS visits, COUNT(*) AS blocks
           FROM block_visits GROUP BY site, page ORDER BY site, page`,
        )
        .all<ReadPageSummary>();
  return rows.results;
}

export async function readSummary(
  db: D1Database,
  options: { site?: string; page?: string } = {},
): Promise<ReadBlockSummary[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (options.site) {
    where.push("site = ?");
    binds.push(options.site);
  }
  if (options.page) {
    where.push("page = ?");
    binds.push(options.page);
  }
  // 公開中の記事がある場合、現在の公開リビジョンの content_hash と一致する計測だけを集計する
  if (options.site === "artifacts" && options.page) {
    const published = await db
      .prepare(
        `SELECT r.content_hash FROM published p
         JOIN revisions r ON r.id = p.revision_id
         JOIN posts po ON po.id = p.post_id
         WHERE r.slug = ? AND po.deleted_at IS NULL LIMIT 1`,
      )
      .bind(options.page)
      .first<{ content_hash: string }>();
    if (published) {
      where.push("content_hash = ?");
      binds.push(published.content_hash);
    }
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const rows = await db
    .prepare(
      `SELECT site, page, block_id, MAX(block_kind) AS block_kind, MAX(label) AS label, MAX(chars) AS chars,
              MAX(content_hash) AS content_hash, COUNT(*) AS samples,
              AVG(CASE WHEN reached != 0 THEN 1.0 ELSE 0.0 END) AS reached_rate,
              AVG(visible_ms) AS avg_visible_ms, SUM(visible_ms) AS total_visible_ms,
              MIN(rowid) AS ord
       FROM block_visits ${clause}
       GROUP BY site, page, block_id
       ORDER BY site, page, ord`,
    )
    .bind(...binds)
    .all<ReadBlockSummary & { ord: number }>();
  return rows.results.map(({ ord: _ord, ...rest }) => rest);
}
