import { env } from "cloudflare:test";
import { beforeEach, vi } from "vitest";
import worker from "../src/index";
import type { Env } from "../src/env";
import { base64url, nowIso, sha256 } from "../src/util";

export const DASHBOARD = "https://dashboard.krz-tech.net";
export const API = "https://api.krz-tech.net";
export const TEAM_DOMAIN = "https://krz-test.cloudflareaccess.com";
export const AUDIENCE = "test-aud";

const keyPair = (await crypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
)) as CryptoKeyPair;

const publicJwk = {
  ...(await crypto.subtle.exportKey("jwk", keyPair.publicKey)),
  kid: "test-kid",
  alg: "RS256",
  use: "sig",
};

type FetchHandler = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response> | Response | undefined;
let fetchHandler: FetchHandler | undefined;

export function setFetchHandler(handler: FetchHandler) {
  fetchHandler = handler;
}

beforeEach(() => {
  fetchHandler = undefined;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url === `${TEAM_DOMAIN}/cdn-cgi/access/certs`) {
      return Promise.resolve(
        new Response(JSON.stringify({ keys: [publicJwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    const handled = fetchHandler?.(input, init);
    if (handled !== undefined) return Promise.resolve(handled);
    return Promise.reject(new Error(`Unexpected fetch in test: ${url}`));
  });
});

export function testEnv(overrides: Partial<Env> = {}): Env {
  return { ...env, ...overrides } as Env;
}

export async function signJwt(
  sub: string,
  options: {
    expOffset?: number;
    nbfOffset?: number;
    iss?: string;
    aud?: string;
    kid?: string;
    badSignature?: boolean;
  } = {},
) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: options.kid ?? "test-kid" };
  const payload = {
    sub,
    iss: options.iss ?? TEAM_DOMAIN,
    aud: options.aud ?? AUDIENCE,
    iat: now - 10,
    nbf: now + (options.nbfOffset ?? 0),
    exp: now + (options.expOffset ?? 3600),
  };
  const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));
  const signingInput = `${encode(header)}.${encode(payload)}`;
  let signature = new Uint8Array(
    await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      keyPair.privateKey,
      new TextEncoder().encode(signingInput),
    ),
  );
  if (options.badSignature) {
    signature = signature.slice();
    signature[0] ^= 0xff;
  }
  return `${signingInput}.${base64url(signature)}`;
}

export async function createSessionCookie(
  db: D1Database,
  subject: string,
  expiresAt = "2999-01-01T00:00:00.000Z",
) {
  const token = `session-${crypto.randomUUID()}`;
  await db
    .prepare(
      "INSERT INTO sessions (token_hash, passkey_id, subject, created_at, expires_at) VALUES (?, 'passkey-1', ?, ?, ?)",
    )
    .bind(await sha256(token), subject, nowIso(), expiresAt)
    .run();
  return `__Host-krz_session=${token}`;
}

export interface CallOptions {
  body?: unknown;
  headers?: Record<string, string>;
  sub?: string;
  withSession?: boolean;
  sessionSub?: string;
  accessJwt?: string | null;
  env?: Partial<Env>;
  origin?: string | null;
}

export interface CallResult {
  status: number;
  data: any;
  text: string;
  headers: Headers;
  contentType: string | null;
}

const ctx = {
  waitUntil() {},
  passThroughOnException() {},
  props: {},
} as unknown as ExecutionContext;

async function send(
  method: string,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  envOverrides: Partial<Env> | undefined,
): Promise<CallResult> {
  const requestHeaders = new Headers(headers);
  let requestBody: BodyInit | undefined;
  if (body !== undefined) {
    if (body instanceof Uint8Array) {
      requestBody = body;
    } else if (typeof body === "string") {
      requestBody = body;
    } else {
      requestBody = JSON.stringify(body);
      if (!requestHeaders.has("Content-Type"))
        requestHeaders.set("Content-Type", "application/json");
    }
  }
  const request = new Request(url, { method, headers: requestHeaders, body: requestBody });
  const response = await worker.fetch(request, testEnv(envOverrides), ctx);
  const text = await response.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return {
    status: response.status,
    data,
    text,
    headers: response.headers,
    contentType: response.headers.get("Content-Type"),
  };
}

export async function dash(
  method: string,
  path: string,
  options: CallOptions = {},
): Promise<CallResult> {
  const sub = options.sub ?? "user-1";
  const headers: Record<string, string> = { ...options.headers };
  if (options.accessJwt !== null) {
    headers["Cf-Access-Jwt-Assertion"] = options.accessJwt ?? (await signJwt(sub));
  }
  if (options.withSession !== false) {
    const sessionSub = options.sessionSub ?? sub;
    headers.Cookie = await createSessionCookie(env.DB, sessionSub);
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(method) && options.origin !== null) {
    headers.Origin = options.origin ?? DASHBOARD;
  }
  return send(method, `${DASHBOARD}${path}`, headers, options.body, options.env);
}

export async function api(
  method: string,
  path: string,
  options: {
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
    env?: Partial<Env>;
  } = {},
): Promise<CallResult> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  return send(method, `${API}${path}`, headers, options.body, options.env);
}

export async function raw(
  method: string,
  url: string,
  options: { headers?: Record<string, string>; body?: unknown } = {},
): Promise<CallResult> {
  return send(method, url, options.headers ?? {}, options.body, undefined);
}

export async function issueWriteToken(name = "agent"): Promise<{ id: string; value: string }> {
  const created = await dash("POST", "/api/v1/tokens", { body: { name, scope: "write" } });
  if (created.status !== 201)
    throw new Error(`token issue failed: ${created.status} ${created.text}`);
  return { id: created.data.token.id, value: created.data.value };
}

export async function issueReadToken(name = "reader"): Promise<{ id: string; value: string }> {
  const created = await dash("POST", "/api/v1/tokens", { body: { name, scope: "read" } });
  if (created.status !== 201)
    throw new Error(`token issue failed: ${created.status} ${created.text}`);
  return { id: created.data.token.id, value: created.data.value };
}
