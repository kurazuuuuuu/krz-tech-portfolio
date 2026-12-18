import createClient from "openapi-fetch";
import type { paths } from "./schema.ts";

export type { paths, components, operations } from "./schema.ts";

export interface ApiClientOptions {
  baseUrl: string;
  token?: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
}

export function createApiClient(options: ApiClientOptions) {
  return createClient<paths>({
    baseUrl: options.baseUrl,
    headers: options.token
      ? { ...options.headers, Authorization: `Bearer ${options.token}` }
      : options.headers,
    fetch: options.fetch,
  });
}

export type ApiClient = ReturnType<typeof createApiClient>;
