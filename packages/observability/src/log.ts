export type LogLevel = "info" | "warn" | "error";

export interface BaseLogFields {
  timestamp: string;
  level: LogLevel;
  event: string;
  message: string;
  requestId: string;
  service: string;
  version: string;
  env: string;
  traceId?: string;
  spanId?: string;
  [key: string]: unknown;
}

export interface AuditFields {
  actorType: "access" | "api_token" | "system";
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  result: string;
}

export interface HttpRequestFields {
  method: string;
  path: string;
  status: number;
  durationMs: number;
}

export interface LoggerContext {
  requestId: string;
  service: string;
  version: string;
  env: string;
  traceId?: string;
  spanId?: string;
  now?: () => Date;
}

export interface LogSink {
  info: (record: Record<string, unknown>) => void;
  warn: (record: Record<string, unknown>) => void;
  error: (record: Record<string, unknown>) => void;
}

const defaultSink: LogSink = {
  info: (record) => console.info(record),
  warn: (record) => console.warn(record),
  error: (record) => console.error(record),
};

const MAX_ERROR_MESSAGE = 500;
const MAX_STACK = 4000;

const truncate = (value: string, limit: number) =>
  value.length > limit ? `${value.slice(0, limit)}…` : value;

export function serializeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: truncate(error.message ?? "", MAX_ERROR_MESSAGE),
      stack: error.stack ? truncate(error.stack, MAX_STACK) : undefined,
    };
  }
  return { name: "UnknownError", message: truncate(String(error), MAX_ERROR_MESSAGE) };
}

const ALLOWED_EVENTS = new Set(["http_request", "http_error", "audit", "build"]);

export function createLogger(context: LoggerContext, sink: LogSink = defaultSink) {
  const now = context.now ?? (() => new Date());
  const base = () => {
    const record: Record<string, unknown> = {
      timestamp: now().toISOString(),
      requestId: context.requestId,
      service: context.service,
      version: context.version,
      env: context.env,
    };
    if (context.traceId && context.traceId !== "00000000000000000000000000000000") {
      record.traceId = context.traceId;
    }
    if (context.spanId && context.spanId !== "0000000000000000") {
      record.spanId = context.spanId;
    }
    return record;
  };

  const write = (
    level: LogLevel,
    event: string,
    message: string,
    fields: Record<string, unknown>,
  ) => {
    const safeEvent = ALLOWED_EVENTS.has(event) ? event : "http_request";
    const record: Record<string, unknown> = {
      ...base(),
      level,
      event: safeEvent,
      message,
      ...allowedFields(event, fields),
    };
    sink[level](record);
  };

  return {
    info: (event: string, message: string, fields: Record<string, unknown> = {}) =>
      write("info", event, message, fields),
    warn: (event: string, message: string, fields: Record<string, unknown> = {}) =>
      write("warn", event, message, fields),
    error: (event: string, message: string, fields: Record<string, unknown> = {}) =>
      write("error", event, message, fields),
    audit: (fields: AuditFields) =>
      write("info", "audit", "management operation", fields as unknown as Record<string, unknown>),
    httpRequest: (fields: HttpRequestFields, level: LogLevel = "info") =>
      write(
        level,
        "http_request",
        "request completed",
        fields as unknown as Record<string, unknown>,
      ),
  };
}

// 許可リスト方式：イベントごとに決めたフィールド以外は落とす。
function allowedFields(event: string, fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (event === "audit") {
    for (const key of ["actorType", "actorId", "action", "targetType", "targetId", "result"]) {
      if (fields[key] !== undefined) out[key] = fields[key];
    }
    return out;
  }
  if (event === "build") {
    for (const key of ["seq", "status", "attempt", "error"]) {
      if (fields[key] !== undefined) out[key] = fields[key];
    }
    return out;
  }
  for (const key of ["method", "path", "status", "durationMs", "error", "code"]) {
    if (fields[key] !== undefined) out[key] = fields[key];
  }
  if (out.error && out.error instanceof Error) out.error = serializeError(out.error);
  return out;
}

export type Logger = ReturnType<typeof createLogger>;

export function newRequestId(): string {
  return crypto.randomUUID();
}

export const SENSITIVE_KEYS = [
  "authorization",
  "cookie",
  "set-cookie",
  "cf-access-jwt-assertion",
  "email",
  "ip",
  "user-agent",
] as const;
