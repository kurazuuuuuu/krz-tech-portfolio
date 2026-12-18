import type { ZodError } from "zod";
import { AppError, type ValidationIssue } from "./problem";

const FIELD_LABELS: Record<string, string> = {
  title: "タイトル",
  slug: "スラッグ",
  date: "公開日",
  updated: "更新日",
  format: "形式",
  markdown: "本文",
  html: "本文",
  description: "説明",
  tags: "タグ",
  author: "書き手",
  base_updated_at: "更新日時",
  revision_id: "リビジョン",
  name: "名前",
  scope: "スコープ",
  site: "サイト種別",
  page: "ページ",
  device: "端末種別",
  blocks: "ブロック",
  visit_id: "訪問 ID",
};

const labelOf = (path: PropertyKey[]) => {
  const last = path.at(-1);
  if (last === undefined) return "リクエスト";
  return FIELD_LABELS[String(last)] ?? String(last);
};

export function toPointer(path: PropertyKey[]): string {
  if (path.length === 0) return "#";
  return `#/${path
    .map((segment) => String(segment).replaceAll("~", "~0").replaceAll("/", "~1"))
    .join("/")}`;
}

function detailFor(issue: { code: string; path: PropertyKey[] }): string {
  const label = labelOf(issue.path);
  switch (issue.code) {
    case "too_small":
      return `${label} が短すぎます。`;
    case "too_big":
      return `${label} が長すぎます。`;
    case "invalid_type":
      return `${label} を正しい形式で入力してください。`;
    case "invalid_format":
    case "invalid_value":
      return `${label} の形式が正しくありません。`;
    case "invalid_calendar_date":
      return `${label} を YYYY-MM-DD の有効な日付にしてください。`;
    case "custom":
      return `${label} の内容を確認してください。`;
    default:
      return `${label} を確認してください。`;
  }
}

export function fieldError(field: string, code: string, detail: string): never {
  throw new AppError("validation_failed", "入力内容を確認してください。", {
    extensions: { errors: [{ pointer: `#/${field}`, code, detail }] },
  });
}

export function zodIssues(error: ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    pointer: toPointer(issue.path as PropertyKey[]),
    code: issue.code,
    detail: detailFor({ code: issue.code, path: issue.path as PropertyKey[] }),
  }));
}

export function validationError(error: ZodError): AppError {
  return new AppError("validation_failed", "入力内容を確認してください。", {
    extensions: { errors: zodIssues(error) },
  });
}

export function bodyValidationError(issues: ValidationIssue[]): AppError {
  return new AppError("validation_failed", "入力内容を確認してください。", {
    extensions: { errors: issues },
  });
}
