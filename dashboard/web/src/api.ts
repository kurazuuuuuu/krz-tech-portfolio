import { createApiClient } from "@krz/api";

export const client = createApiClient({ baseUrl: window.location.origin });

export function errorMessage(
  error: any,
  fallback = "操作に失敗しました。もう一度お試しください。",
): string {
  if (!error) return fallback;
  if (typeof error === "string") return error;
  if (error.code === "session_required")
    return "セッションの有効期限が切れました。もう一度ログインしてください。";
  if (error.code === "validation_failed" && Array.isArray(error.errors)) {
    return `入力内容に誤りがあります: ${error.errors.map((e: any) => e.detail).join(" / ")}`;
  }
  return error.detail ?? error.title ?? fallback;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "-";
  return value.slice(0, 10);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toISOString().slice(0, 10)} ${date.toISOString().slice(11, 16)}`;
}

export function today(): string {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now);
}

export interface MediaItem {
  id: string;
  filename: string;
  content_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  created_at: string;
  created_by: string;
  url: string;
}

export async function listMedia(): Promise<MediaItem[]> {
  const { data, error } = await client.GET("/api/v1/media");
  if (error) throw new Error(errorMessage(error));
  return ((data as any)?.media ?? []) as MediaItem[];
}

export async function previewContent(
  input: { format: "markdown" | "html"; markdown?: string | null; html?: string | null },
  media: MediaItem[] = [],
): Promise<string> {
  const { data, error } = await client.POST("/api/v1/preview", { body: input as any });
  if (error) throw new Error(errorMessage(error));
  let html = String((data as any)?.html ?? "");
  for (const item of media) {
    html = html
      .split(`src="${item.filename}"`)
      .join(`src="${item.url}"`)
      .split(`src='${item.filename}'`)
      .join(`src='${item.url}'`);
  }
  if (input.format === "markdown") {
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:system-ui,"Zen Maru Gothic",sans-serif;line-height:1.7;padding:12px;}pre{background:#1c1c22;color:#e6e6e6;padding:12px;border-radius:8px;overflow:auto}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}</style></head><body>${html}</body></html>`;
  }
  return html;
}

export async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("ファイルを読み込めませんでした。"));
    reader.readAsDataURL(file);
  });
}
