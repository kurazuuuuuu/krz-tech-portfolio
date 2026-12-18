import type { Logger } from "@krz/observability";

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  APP_ORIGIN: string;
  API_ORIGIN: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  DASH_SETUP_TOKEN?: string;
  BUILD_TOKEN?: string;
  BUILD_CALLBACK_TOKEN?: string;
  DEPLOY_WORKFLOW_TOKEN?: string;
  GITHUB_REPO?: string;
  AUTH_RATE_LIMIT?: string;
  AUTH_RATE_WINDOW?: string;
  RATE_LIMITER?: RateLimiterBinding;
  [key: string]: unknown;
}

export interface Actor {
  type: "access" | "api_token" | "build" | "build_callback";
  id: string;
  scope?: "read" | "write";
}

export interface Variables {
  requestId: string;
  logger: Logger;
  host: "dashboard" | "api";
  actor?: Actor;
  accessSubject?: string;
  errorLogged?: boolean;
}

export type AppEnv = { Bindings: Env; Variables: Variables };
