// Cloudflare Access JWT の検証。JWKS はキャッシュし、未知の kid では再取得する。
import { AppError } from "@krz/observability";
import { fromBase64url } from "./util";

interface AccessJwtPayload {
  sub?: string;
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  iat?: number;
}

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
}

const JWKS_TTL_MS = 5 * 60_000;
const jwksCache = new Map<string, { fetchedAt: number; keys: Map<string, JwkKey> }>();

function unauthorized(
  detail = "Access の認証情報を確認できません。ログインし直してください。",
): never {
  throw new AppError("unauthenticated", detail);
}

function decodeJsonPart<T>(part: string): T {
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64url(part))) as T;
  } catch {
    return unauthorized();
  }
}

async function fetchJwks(teamDomain: string): Promise<Map<string, JwkKey>> {
  const base = teamDomain.replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetch(`${base}/cdn-cgi/access/certs`);
  } catch {
    throw new AppError(
      "dependency_unavailable",
      "Access の公開鍵を取得できませんでした。少しあとで再試行してください。",
    );
  }
  if (!response.ok) {
    throw new AppError(
      "dependency_unavailable",
      "Access の公開鍵を取得できませんでした。少しあとで再試行してください。",
    );
  }
  const body = (await response.json()) as { keys?: JwkKey[] };
  const keys = new Map<string, JwkKey>();
  for (const key of body.keys ?? []) {
    if (key.kid) keys.set(key.kid, key);
  }
  jwksCache.set(base, { fetchedAt: Date.now(), keys });
  return keys;
}

async function findKey(teamDomain: string, kid: string): Promise<JwkKey> {
  const base = teamDomain.replace(/\/+$/, "");
  const cached = jwksCache.get(base);
  if (cached && Date.now() - cached.fetchedAt < JWKS_TTL_MS && cached.keys.has(kid)) {
    return cached.keys.get(kid)!;
  }
  const keys = await fetchJwks(base);
  const key = keys.get(kid);
  if (!key) unauthorized("Access の署名鍵が見つかりません。ログインし直してください。");
  return key;
}

export function clearJwksCache() {
  jwksCache.clear();
}

export async function verifyAccessJwt(
  token: string,
  env: { ACCESS_TEAM_DOMAIN: string; ACCESS_AUD: string },
): Promise<{ sub: string }> {
  if (!token) unauthorized();
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) unauthorized();
  const parts = token.split(".");
  if (parts.length !== 3) unauthorized();
  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeJsonPart<{ alg?: string; kid?: string }>(headerPart);
  if (header.alg !== "RS256" || !header.kid) unauthorized();
  const payload = decodeJsonPart<AccessJwtPayload>(payloadPart);

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= now)
    unauthorized("Access の認証情報の有効期限が切れています。");
  if (typeof payload.nbf === "number" && payload.nbf > now + 60) unauthorized();
  const expectedIssuer = env.ACCESS_TEAM_DOMAIN.replace(/\/+$/, "");
  if (!payload.iss || payload.iss.replace(/\/+$/, "") !== expectedIssuer) unauthorized();
  const aud = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (!aud.includes(env.ACCESS_AUD)) unauthorized();
  if (typeof payload.sub !== "string" || !payload.sub) unauthorized();

  const jwk = await findKey(env.ACCESS_TEAM_DOMAIN, header.kid);
  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    unauthorized();
  }
  const signingInput = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  let signature: Uint8Array;
  try {
    signature = fromBase64url(signaturePart);
  } catch {
    unauthorized();
  }
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, signature, signingInput);
  if (!valid) unauthorized("Access の署名を確認できませんでした。");
  return { sub: payload.sub };
}
