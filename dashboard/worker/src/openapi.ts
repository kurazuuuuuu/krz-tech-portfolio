import { OpenAPIHono, z } from "@hono/zod-openapi";
import { validationError } from "@krz/observability";
import type { AppEnv } from "./env";

export const createApp = () =>
  new OpenAPIHono<AppEnv>({
    defaultHook: (result) => {
      if (!result.success) throw validationError(result.error);
    },
  });

export const jsonBody = <T extends z.ZodType>(schema: T, required = true) => ({
  required,
  content: { "application/json": { schema } },
});

export const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  description,
  content: { "application/json": { schema } },
});

export const ProblemBody = z
  .object({
    type: z.string().openapi({ example: "https://dashboard.krz-tech.net/problems/not-found" }),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    instance: z.string(),
    code: z.string(),
    requestId: z.string(),
  })
  .openapi("Problem");

export const problemResponseDoc = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: ProblemBody } },
});

export const errors = {
  400: problemResponseDoc("入力が正しくない"),
  401: problemResponseDoc("認証されていない"),
  403: problemResponseDoc("権限がない"),
  404: problemResponseDoc("見つからない"),
  409: problemResponseDoc("競合している"),
  429: problemResponseDoc("回数制限"),
  500: problemResponseDoc("内部エラー"),
} as const;

export const noContent = { 204: { description: "完了" } } as const;
