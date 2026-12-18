import { createRoute, z } from "@hono/zod-openapi";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { AppError, sessionRequired, unauthenticated } from "@krz/observability";
import type { AppEnv } from "./env";
import { createApp, errors, jsonBody, ok } from "./openapi";
import {
  AuthStateSchema,
  ChallengeSchema,
  LoginVerifyInput,
  RegisterOptionsInput,
  RegisterVerifyInput,
} from "./schemas";
import { enforceRateLimit } from "./rate-limit";
import {
  base64url,
  fromBase64url,
  nowIso,
  randomToken,
  safeEqual,
  sha256,
  sha256Hex,
} from "./util";

export const SESSION_COOKIE = "__Host-krz_session";
export const SESSION_DAYS = 7;
const CHALLENGE_MINUTES = 5;
// RP ID と想定オリジンは Host ヘッダから作らず固定する
export const RP_ID = "dashboard.krz-tech.net";
export const RP_ORIGIN = "https://dashboard.krz-tech.net";
const SETUP_TOKEN_KEY = "setup_token_hash";

const webauthn = () => import("@simplewebauthn/server");

interface PasskeyRow {
  id: string;
  public_key: string;
  counter: number;
  transports: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

interface SessionRow {
  token_hash: string;
  passkey_id: string;
  subject: string;
  created_at: string;
  expires_at: string;
}

export async function findSession(c: Context<AppEnv>): Promise<SessionRow | null> {
  const token = getCookie(c, SESSION_COOKIE);
  const subject = c.get("accessSubject");
  if (!token || !subject) return null;
  const row = await c.env.DB.prepare("SELECT * FROM sessions WHERE token_hash = ?")
    .bind(await sha256(token))
    .first<SessionRow>();
  if (!row) return null;
  if (row.expires_at <= nowIso()) return null;
  if (row.subject !== subject) return null;
  return row;
}

export async function requireSessionOrThrow(c: Context<AppEnv>): Promise<SessionRow> {
  const session = await findSession(c);
  if (!session) throw sessionRequired();
  return session;
}

export const requireAccess: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { verifyAccessJwt } = await import("./access.ts");
  const token = c.req.header("Cf-Access-Jwt-Assertion") ?? "";
  const { sub } = await verifyAccessJwt(token, c.env);
  c.set("accessSubject", sub);
  await next();
};

export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = await requireSessionOrThrow(c);
  c.set("actor", { type: "access", id: session.subject });
  await next();
};

async function passkeyCount(db: D1Database) {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM passkeys").first<{ n: number }>();
  return row?.n ?? 0;
}

async function setupTokenMatches(
  db: D1Database,
  env: AppEnv["Bindings"],
  input: unknown,
  allowEnvToken: boolean,
) {
  if (typeof input !== "string" || !input) return false;
  const override = await db
    .prepare("SELECT value FROM settings WHERE key = ?")
    .bind(SETUP_TOKEN_KEY)
    .first<{ value: string }>();
  if (override?.value) return safeEqual(await sha256Hex(input), override.value);
  if (!allowEnvToken) return false;
  if (!env.DASH_SETUP_TOKEN) return false;
  return safeEqual(input, env.DASH_SETUP_TOKEN);
}

async function assertCanRegister(c: Context<AppEnv>, setupToken: unknown) {
  const count = await passkeyCount(c.env.DB);
  if (count === 0) {
    if (!(await setupTokenMatches(c.env.DB, c.env, setupToken, true))) {
      throw unauthenticated("初回登録にはセットアップ用トークンが必要です。値を見直してください。");
    }
    return;
  }
  // 初回登録後は環境変数のセットアップトークンを自動的に無効化する。
  // 追加のパスキーはログイン中のセッション、または Settings で再発行したトークンだけで登録できる。
  const session = await findSession(c);
  if (session) return;
  if (await setupTokenMatches(c.env.DB, c.env, setupToken, false)) return;
  throw unauthenticated(
    "パスキーを追加するにはログインするか、再発行したセットアップ用トークンを指定してください。",
  );
}

async function saveChallenge(db: D1Database, challenge: string, purpose: "register" | "login") {
  const id = crypto.randomUUID();
  const expires = new Date(Date.now() + CHALLENGE_MINUTES * 60_000).toISOString();
  await db.batch([
    db.prepare("DELETE FROM challenges WHERE expires_at < ?").bind(nowIso()),
    db
      .prepare("INSERT INTO challenges (id, challenge, purpose, expires_at) VALUES (?, ?, ?, ?)")
      .bind(id, challenge, purpose, expires),
  ]);
  return id;
}

export async function takeChallenge(db: D1Database, id: unknown, purpose: "register" | "login") {
  if (typeof id !== "string") {
    throw new AppError("validation_failed", "入力内容を確認してください。", {
      extensions: {
        errors: [
          {
            pointer: "#/challenge_id",
            code: "invalid_type",
            detail: "チャレンジ ID を指定してください。",
          },
        ],
      },
    });
  }
  const row = await db
    .prepare("DELETE FROM challenges WHERE id = ? AND purpose = ? RETURNING challenge, expires_at")
    .bind(id, purpose)
    .first<{ challenge: string; expires_at: string }>();
  if (!row || row.expires_at <= nowIso()) {
    throw unauthenticated("チャレンジが無効か期限切れです。もう一度ログインをやり直してください。");
  }
  return row.challenge;
}

async function startSession(c: Context<AppEnv>, passkeyId: string, subject: string) {
  const token = randomToken(32);
  const now = nowIso();
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO sessions (token_hash, passkey_id, subject, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(await sha256(token), passkeyId, subject, now, expires.toISOString()),
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
  ]);
  setCookie(c, SESSION_COOKIE, token, {
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "Lax",
    maxAge: SESSION_DAYS * 86_400,
  });
}

function suggestPasskeyName(userAgent: string | undefined) {
  if (!userAgent) return "Passkey";
  if (/iPhone|iPad|iOS/i.test(userAgent)) return "iOS";
  if (/Android/i.test(userAgent)) return "Android";
  if (/Mac OS X/i.test(userAgent)) return "macOS";
  if (/Windows/i.test(userAgent)) return "Windows";
  return "Passkey";
}

export const authRoutes = createApp();

authRoutes.openapi(
  createRoute({
    method: "get",
    path: "/state",
    tags: ["auth"],
    summary: "ログイン状態とパスキー登録の有無",
    responses: { 200: ok(AuthStateSchema) },
  }),
  async (c) => {
    const [registered, session] = await Promise.all([passkeyCount(c.env.DB), findSession(c)]);
    return c.json({ authenticated: Boolean(session), registered: registered > 0 }, 200);
  },
);

authRoutes.openapi(
  createRoute({
    method: "post",
    path: "/register/options",
    tags: ["auth"],
    summary: "パスキー登録を始める",
    request: { body: jsonBody(RegisterOptionsInput) },
    responses: { 200: ok(ChallengeSchema), ...errors },
  }),
  async (c) => {
    await enforceRateLimit(c.env, `auth:register:${c.req.header("CF-Connecting-IP") ?? "local"}`);
    const input = c.req.valid("json");
    await assertCanRegister(c, input.setup_token);
    const { results } = await c.env.DB.prepare("SELECT id, transports FROM passkeys").all<{
      id: string;
      transports: string;
    }>();
    const { generateRegistrationOptions } = await webauthn();
    const options = await generateRegistrationOptions({
      rpName: "Krz-Tech Dashboard",
      rpID: RP_ID,
      userName: "krz-dashboard",
      userDisplayName: "Krz-Tech Dashboard",
      userID: new TextEncoder().encode("krz-owner"),
      attestationType: "none",
      excludeCredentials: results.map((passkey) => ({
        id: passkey.id,
        transports: JSON.parse(passkey.transports || "[]"),
      })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    const challengeId = await saveChallenge(c.env.DB, options.challenge, "register");
    return c.json(
      { challenge_id: challengeId, options: options as unknown as Record<string, unknown> },
      200,
    );
  },
);

authRoutes.openapi(
  createRoute({
    method: "post",
    path: "/register/verify",
    tags: ["auth"],
    summary: "パスキー登録を終える",
    request: { body: jsonBody(RegisterVerifyInput) },
    responses: {
      201: ok(z.object({ passkey: z.object({ id: z.string(), name: z.string() }) })),
      ...errors,
    },
  }),
  async (c) => {
    await enforceRateLimit(c.env, `auth:register:${c.req.header("CF-Connecting-IP") ?? "local"}`);
    const input = c.req.valid("json");
    await assertCanRegister(c, input.setup_token);
    const expectedChallenge = await takeChallenge(c.env.DB, input.challenge_id, "register");
    const name = input.name?.trim() || suggestPasskeyName(c.req.header("User-Agent"));
    const { verifyRegistrationResponse } = await webauthn();
    const verification = await verifyRegistrationResponse({
      response: input.response as unknown as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: RP_ORIGIN,
      expectedRPID: RP_ID,
      requireUserVerification: true,
    }).catch(() => {
      throw unauthenticated("パスキーを登録できませんでした。もう一度お試しください。");
    });
    if (!verification.verified) throw unauthenticated("パスキーを登録できませんでした。");
    const { credential } = verification.registrationInfo;
    const existingSession = await findSession(c);
    await c.env.DB.prepare(
      "INSERT INTO passkeys (id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
      .bind(
        credential.id,
        base64url(credential.publicKey),
        credential.counter,
        JSON.stringify(credential.transports ?? []),
        name,
        nowIso(),
      )
      .run();
    if (!existingSession) await startSession(c, credential.id, c.get("accessSubject")!);
    return c.json({ passkey: { id: credential.id, name } }, 201);
  },
);

authRoutes.openapi(
  createRoute({
    method: "post",
    path: "/login/options",
    tags: ["auth"],
    summary: "パスキーログインを始める",
    responses: { 200: ok(ChallengeSchema), ...errors },
  }),
  async (c) => {
    await enforceRateLimit(c.env, `auth:login:${c.req.header("CF-Connecting-IP") ?? "local"}`);
    const { generateAuthenticationOptions } = await webauthn();
    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      userVerification: "required",
    });
    const challengeId = await saveChallenge(c.env.DB, options.challenge, "login");
    return c.json(
      { challenge_id: challengeId, options: options as unknown as Record<string, unknown> },
      200,
    );
  },
);

authRoutes.openapi(
  createRoute({
    method: "post",
    path: "/login/verify",
    tags: ["auth"],
    summary: "パスキーログインを終える",
    request: { body: jsonBody(LoginVerifyInput) },
    responses: { 200: ok(z.object({ authenticated: z.literal(true) })), ...errors },
  }),
  async (c) => {
    await enforceRateLimit(c.env, `auth:login:${c.req.header("CF-Connecting-IP") ?? "local"}`);
    const input = c.req.valid("json");
    const expectedChallenge = await takeChallenge(c.env.DB, input.challenge_id, "login");
    const response = input.response as unknown as AuthenticationResponseJSON;
    if (typeof response?.id !== "string") {
      throw new AppError("validation_failed", "入力内容を確認してください。", {
        extensions: {
          errors: [
            {
              pointer: "#/response/id",
              code: "invalid_type",
              detail: "パスキーの ID がありません。",
            },
          ],
        },
      });
    }
    const passkey = await c.env.DB.prepare("SELECT * FROM passkeys WHERE id = ?")
      .bind(response.id)
      .first<PasskeyRow>();
    if (!passkey) throw unauthenticated("このパスキーは登録されていません。");
    const { verifyAuthenticationResponse } = await webauthn();
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: RP_ORIGIN,
      expectedRPID: RP_ID,
      credential: {
        id: passkey.id,
        publicKey: fromBase64url(passkey.public_key),
        counter: passkey.counter,
        transports: JSON.parse(passkey.transports || "[]"),
      },
      requireUserVerification: true,
    }).catch(() => {
      throw unauthenticated("ログインできませんでした。もう一度お試しください。");
    });
    if (!verification.verified) throw unauthenticated("ログインできませんでした。");
    await c.env.DB.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?")
      .bind(verification.authenticationInfo.newCounter, nowIso(), passkey.id)
      .run();
    await startSession(c, passkey.id, c.get("accessSubject")!);
    return c.json({ authenticated: true as const }, 200);
  },
);

authRoutes.openapi(
  createRoute({
    method: "post",
    path: "/logout",
    tags: ["auth"],
    summary: "ログアウトする",
    responses: { ...errors, 204: { description: "ログアウトしました" } },
  }),
  async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) {
      await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
        .bind(await sha256(token))
        .run();
    }
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
    return c.body(null, 204);
  },
);

authRoutes.openapi(
  createRoute({
    method: "post",
    path: "/sessions/revoke-all",
    tags: ["auth"],
    summary: "全セッションを失効させる",
    responses: { ...errors, 204: { description: "失効しました" } },
  }),
  async (c) => {
    const session = await requireSessionOrThrow(c);
    await c.env.DB.prepare("DELETE FROM sessions WHERE subject = ?").bind(session.subject).run();
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
    return c.body(null, 204);
  },
);

authRoutes.openapi(
  createRoute({
    method: "post",
    path: "/setup-token/rotate",
    tags: ["auth"],
    summary: "セットアップ用トークンを再発行する",
    responses: { 200: ok(z.object({ setup_token: z.string() })), ...errors },
  }),
  async (c) => {
    await requireSessionOrThrow(c);
    const value = `setup_${randomToken(24)}`;
    await c.env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
      .bind(SETUP_TOKEN_KEY, await sha256Hex(value))
      .run();
    return c.json({ setup_token: value }, 200);
  },
);

authRoutes.openapi(
  createRoute({
    method: "get",
    path: "/passkeys",
    tags: ["auth"],
    summary: "登録済みパスキーの一覧",
    responses: {
      200: ok(
        z.object({
          passkeys: z.array(
            z.object({
              id: z.string(),
              name: z.string(),
              created_at: z.string(),
              last_used_at: z.string().nullable(),
            }),
          ),
        }),
      ),
      ...errors,
    },
  }),
  async (c) => {
    await requireSessionOrThrow(c);
    const { results } = await c.env.DB.prepare(
      "SELECT id, name, created_at, last_used_at FROM passkeys ORDER BY created_at",
    ).all<{ id: string; name: string; created_at: string; last_used_at: string | null }>();
    return c.json({ passkeys: results }, 200);
  },
);

authRoutes.openapi(
  createRoute({
    method: "delete",
    path: "/passkeys/{id}",
    tags: ["auth"],
    summary: "パスキーを削除する",
    request: { params: z.object({ id: z.string() }) },
    responses: { ...errors, 204: { description: "削除しました" } },
  }),
  async (c) => {
    await requireSessionOrThrow(c);
    const id = c.req.param("id");
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM passkeys WHERE id = ?").bind(id),
      c.env.DB.prepare("DELETE FROM sessions WHERE passkey_id = ?").bind(id),
    ]);
    return c.body(null, 204);
  },
);
