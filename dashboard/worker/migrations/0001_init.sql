-- krz-tech CMS / tracking schema (D1)

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('md', 'html')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS revisions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  updated TEXT NOT NULL,
  description TEXT,
  author TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  format TEXT NOT NULL CHECK (format IN ('markdown', 'html')),
  markdown TEXT,
  html TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  thumbnail TEXT,
  content_hash TEXT NOT NULL,
  editor_subject TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS revisions_post ON revisions(post_id);

CREATE TABLE IF NOT EXISTS published (
  post_id TEXT PRIMARY KEY REFERENCES posts(id),
  revision_id TEXT NOT NULL REFERENCES revisions(id),
  published_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publish_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id TEXT,
  revision_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('publish', 'rollback', 'delete')),
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  build_status TEXT NOT NULL DEFAULT 'pending',
  attempt INTEGER NOT NULL DEFAULT 1,
  build_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS revision_media (
  revision_id TEXT NOT NULL REFERENCES revisions(id),
  media_id TEXT NOT NULL REFERENCES media(id),
  PRIMARY KEY (revision_id, media_id)
);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS media_r2_key ON media(r2_key);

CREATE TABLE IF NOT EXISTS redirects (
  from_slug TEXT PRIMARY KEY,
  to_slug TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  passkey_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK (scope IN ('read', 'write')),
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS visits (
  id TEXT PRIMARY KEY,
  site TEXT NOT NULL,
  page TEXT NOT NULL,
  device TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS block_visits (
  visit_id TEXT NOT NULL REFERENCES visits(id),
  site TEXT NOT NULL,
  page TEXT NOT NULL,
  block_id TEXT NOT NULL,
  block_kind TEXT NOT NULL,
  label TEXT,
  chars INTEGER NOT NULL DEFAULT 0,
  reached INTEGER NOT NULL DEFAULT 0,
  visible_ms INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT,
  PRIMARY KEY (visit_id, block_id)
);

CREATE INDEX IF NOT EXISTS block_visits_page ON block_visits(site, page);
