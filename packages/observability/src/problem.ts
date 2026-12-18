export type ProblemCode =
  | "bad_request"
  | "validation_failed"
  | "unauthenticated"
  | "session_required"
  | "forbidden"
  | "not_found"
  | "method_not_allowed"
  | "conflict"
  | "slug_taken"
  | "payload_too_large"
  | "unsupported_media_type"
  | "rate_limited"
  | "dependency_unavailable"
  | "internal_error";

export const PROBLEM_BASE = "https://dashboard.krz-tech.net/problems/";

export interface ProblemDefinition {
  slug: string;
  title: string;
  status: number;
}

export const PROBLEMS: Record<ProblemCode, ProblemDefinition> = {
  bad_request: { slug: "bad-request", title: "リクエストが不正です", status: 400 },
  validation_failed: { slug: "validation-failed", title: "入力内容に誤りがあります", status: 400 },
  unauthenticated: { slug: "unauthenticated", title: "認証が必要です", status: 401 },
  session_required: {
    slug: "session-required",
    title: "パスキーセッションが必要です",
    status: 401,
  },
  forbidden: { slug: "forbidden", title: "アクセスが許可されていません", status: 403 },
  not_found: { slug: "not-found", title: "見つかりません", status: 404 },
  method_not_allowed: {
    slug: "method-not-allowed",
    title: "このメソッドは許可されていません",
    status: 405,
  },
  conflict: { slug: "conflict", title: "競合しています", status: 409 },
  slug_taken: { slug: "slug-taken", title: "このスラッグはすでに使われています", status: 409 },
  payload_too_large: { slug: "payload-too-large", title: "本文が大きすぎます", status: 413 },
  unsupported_media_type: {
    slug: "unsupported-media-type",
    title: "この形式は扱えません",
    status: 415,
  },
  rate_limited: { slug: "rate-limited", title: "リクエストが多すぎます", status: 429 },
  dependency_unavailable: {
    slug: "dependency-unavailable",
    title: "依存サービスが利用できません",
    status: 503,
  },
  internal_error: { slug: "internal-error", title: "内部エラーが発生しました", status: 500 },
};

export interface ValidationIssue {
  pointer: string;
  code: string;
  detail: string;
}

export interface ProblemExtensions {
  errors?: ValidationIssue[];
  current?: unknown;
  [key: string]: unknown;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: ProblemCode;
  requestId: string;
  errors?: ValidationIssue[];
  current?: unknown;
}

export class AppError extends Error {
  readonly code: ProblemCode;
  readonly detail: string;
  readonly headers: Record<string, string>;
  readonly extensions: ProblemExtensions;

  constructor(
    code: ProblemCode,
    detail: string,
    options: {
      headers?: Record<string, string>;
      extensions?: ProblemExtensions;
      cause?: unknown;
    } = {},
  ) {
    super(detail, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.detail = detail;
    this.headers = options.headers ?? {};
    this.extensions = options.extensions ?? {};
  }
}

export const notFound = (detail = "対象が見つかりません。URL を確認してください。") =>
  new AppError("not_found", detail);
export const badRequest = (detail = "リクエストの内容を確認してください。") =>
  new AppError("bad_request", detail);
export const unauthenticated = (detail = "認証情報を付けて再試行してください。") =>
  new AppError("unauthenticated", detail);
export const sessionRequired = (detail = "パスキーでログインしてから再試行してください。") =>
  new AppError("session_required", detail);
export const forbidden = (detail = "この操作を行う権限がありません。") =>
  new AppError("forbidden", detail);
export const conflict = (detail: string, current?: unknown) =>
  new AppError("conflict", detail, { extensions: current === undefined ? {} : { current } });
export const slugTaken = (detail = "別のスラッグを指定してください。") =>
  new AppError("slug_taken", detail);
export const invalidInput = (detail = "入力内容を確認してください。") =>
  new AppError("bad_request", detail);

export function buildProblem(error: AppError, instance: string, requestId: string): ProblemDetails {
  const definition = PROBLEMS[error.code];
  return {
    type: `${PROBLEM_BASE}${definition.slug}`,
    title: definition.title,
    status: definition.status,
    detail: error.detail,
    instance,
    code: error.code,
    requestId,
    ...error.extensions,
  };
}

function instanceOf(request: Request): string {
  try {
    const url = new URL(request.url);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "/";
  }
}

export interface ProblemResponseMeta {
  requestId: string;
  instance?: string;
  headers?: Record<string, string>;
}

export function problemResponse(
  error: AppError,
  request: Request,
  meta: ProblemResponseMeta,
): Response {
  const definition = PROBLEMS[error.code];
  const problem = buildProblem(error, meta.instance ?? instanceOf(request), meta.requestId);
  const headers = new Headers(meta.headers);
  headers.set("Content-Type", "application/problem+json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Request-Id", meta.requestId);
  if (problem.status === 401 && !headers.has("WWW-Authenticate")) {
    headers.set("WWW-Authenticate", 'Bearer realm="krz-tech", error="invalid_token"');
  }
  for (const [name, value] of Object.entries(error.headers)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(JSON.stringify(problem), { status: definition.status, headers });
}
