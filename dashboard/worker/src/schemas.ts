import { z } from "@hono/zod-openapi";

export const RevisionInput = z.object({
  title: z.string().min(1).max(200),
  slug: z.string().min(1).max(160),
  date: z.string().min(1).max(20),
  updated: z.string().min(1).max(20).optional(),
  description: z.string().max(1000).nullable().optional(),
  author: z.enum(["ai", "human"]).nullable().optional(),
  tags: z.array(z.string().min(1).max(60)).max(30).optional(),
  format: z.enum(["markdown", "html"]).optional(),
  markdown: z.string().max(500_000).nullable().optional(),
  html: z.string().max(1_000_000).nullable().optional(),
  pinned: z.boolean().optional(),
  thumbnail: z.string().max(300).nullable().optional(),
});

export const DraftCreate = RevisionInput;
export const DraftUpdate = RevisionInput.partial().extend({
  base_updated_at: z.string().min(1).describe("楽観ロック用の更新日時"),
});

export const RollbackInput = z.object({ revision_id: z.string().min(1) });

export const MediaUpload = z.object({
  filename: z.string().min(1).max(200),
  content_type: z.string().max(80).optional(),
  data: z.string().min(1).max(8_000_000),
});

export const TokenCreate = z.object({
  name: z.string().min(1).max(100),
  scope: z.enum(["read", "write"]),
});

export const BuildStatusInput = z.object({
  status: z.enum(["running", "success", "failure", "cancelled"]),
  build_url: z.string().max(500).nullable().optional(),
});

export const PreviewInput = z.object({
  format: z.enum(["markdown", "html"]),
  markdown: z.string().max(500_000).nullable().optional(),
  html: z.string().max(1_000_000).nullable().optional(),
});

export const RegisterOptionsInput = z.object({
  setup_token: z.string().max(200).optional(),
});

export const RegisterVerifyInput = RegisterOptionsInput.extend({
  challenge_id: z.string().min(1),
  response: z.record(z.string(), z.unknown()),
  name: z.string().max(100).optional(),
});

export const LoginVerifyInput = z.object({
  challenge_id: z.string().min(1),
  response: z.record(z.string(), z.unknown()),
});

export const RevisionSchema = z
  .object({
    id: z.string(),
    post_id: z.string(),
    slug: z.string(),
    title: z.string(),
    date: z.string(),
    updated: z.string(),
    description: z.string().nullable(),
    author: z.enum(["ai", "human"]).nullable(),
    tags: z.array(z.string()),
    format: z.enum(["markdown", "html"]),
    markdown: z.string().nullable(),
    html: z.string().nullable(),
    pinned: z.boolean(),
    thumbnail: z.string().nullable(),
    content_hash: z.string(),
    editor_subject: z.string().nullable(),
    created_at: z.string(),
  })
  .openapi("Revision");

export const PostDetailSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["md", "html"]),
    created_at: z.string(),
    updated_at: z.string(),
    draft: RevisionSchema,
    published: RevisionSchema.nullable(),
    published_at: z.string().nullable(),
  })
  .openapi("PostDetail");

export const PostSummarySchema = z
  .object({
    id: z.string(),
    kind: z.enum(["md", "html"]),
    created_at: z.string(),
    updated_at: z.string(),
    published: z.boolean(),
    published_slug: z.string().nullable(),
    title: z.string(),
    slug: z.string(),
    date: z.string(),
    updated: z.string(),
    format: z.enum(["markdown", "html"]),
    pinned: z.boolean(),
  })
  .openapi("PostSummary");

export const PostListSchema = z.object({
  posts: z.array(PostSummarySchema),
  next_cursor: z.string().nullable(),
});

export const PublishEventSchema = z.object({
  seq: z.number().int(),
  post_id: z.string().nullable(),
  revision_id: z.string().nullable(),
  action: z.enum(["publish", "rollback", "delete"]),
  actor_type: z.string(),
  actor_id: z.string(),
  build_status: z.enum(["pending", "running", "success", "failure", "cancelled"]),
  attempt: z.number().int(),
  build_url: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const MediaMetaSchema = z.object({
  id: z.string(),
  filename: z.string(),
  content_type: z.string(),
  bytes: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  sha256: z.string(),
  created_at: z.string(),
  created_by: z.string(),
  url: z.string(),
});

export const TokenMetaSchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: z.enum(["read", "write"]),
  created_at: z.string(),
  last_used_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
});

export const AuthStateSchema = z.object({
  authenticated: z.boolean(),
  registered: z.boolean(),
});

export const ChallengeSchema = z.object({
  challenge_id: z.string(),
  options: z.record(z.string(), z.unknown()),
});

export const ReadSummarySchema = z.object({
  site: z.string(),
  page: z.string(),
  block_id: z.string(),
  block_kind: z.string(),
  label: z.string().nullable(),
  chars: z.number().int(),
  content_hash: z.string().nullable(),
  samples: z.number().int(),
  reached_rate: z.number(),
  avg_visible_ms: z.number(),
  total_visible_ms: z.number(),
});
