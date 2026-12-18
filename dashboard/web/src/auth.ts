import { startAuthentication, startRegistration } from "@simplewebauthn/browser";

async function postJson(path: string, body: unknown = {}) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let data: any = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const detail = data?.detail ?? "認証に失敗しました。もう一度お試しください。";
    throw new Error(detail);
  }
  return data;
}

export async function getAuthState(): Promise<{ authenticated: boolean; registered: boolean }> {
  const response = await fetch("/api/auth/state", { headers: { Accept: "application/json" } });
  if (!response.ok)
    throw new Error("認証状態を取得できませんでした。ページを再読み込みしてください。");
  return response.json();
}

export async function registerPasskey(setupToken: string) {
  const options = await postJson("/api/auth/register/options", { setup_token: setupToken });
  const response = await startRegistration({ optionsJSON: options.options });
  return postJson("/api/auth/register/verify", {
    setup_token: setupToken,
    challenge_id: options.challenge_id,
    response,
  });
}

export async function loginPasskey() {
  const options = await postJson("/api/auth/login/options");
  const response = await startAuthentication({ optionsJSON: options.options });
  return postJson("/api/auth/login/verify", {
    challenge_id: options.challenge_id,
    response,
  });
}

export async function logout() {
  await postJson("/api/auth/logout");
}

export async function revokeAllSessions() {
  await postJson("/api/auth/sessions/revoke-all");
}

export async function rotateSetupToken(): Promise<string> {
  const data = await postJson("/api/auth/setup-token/rotate");
  return data.setup_token;
}
