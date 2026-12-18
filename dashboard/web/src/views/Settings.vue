<template>
  <div>
    <div class="page-head">
      <h1>Settings</h1>
    </div>
    <div v-if="error" class="alert error">{{ error }}</div>
    <div v-if="success" class="alert success">{{ success }}</div>

    <section class="card">
      <h2 style="font-size: 18px; margin-bottom: 6px">API tokens</h2>
      <p class="muted" style="margin-bottom: 12px">
        AI エージェントが <code>api.krz-tech.net</code> の REST / MCP
        を呼ぶためのトークンです。平文は発行直後に一度だけ表示されます。
      </p>
      <form class="field-row" @submit.prevent="issue">
        <label>
          <span>Name</span>
          <input v-model="newName" type="text" placeholder="claude-code" required />
        </label>
        <label>
          <span>Scope</span>
          <select v-model="newScope">
            <option value="read">read</option>
            <option value="write">write</option>
          </select>
        </label>
        <div style="display: flex; align-items: end; padding-bottom: 12px">
          <button class="btn" type="submit">Issue token</button>
        </div>
      </form>
      <div v-if="revealedToken" class="token-reveal" data-testid="revealed-token">
        <p class="muted" style="margin-bottom: 4px">
          このトークンは一度しか表示されません。今すぐ安全な場所に保存してください。
        </p>
        {{ revealedToken }}
      </div>
      <div v-if="tokens.length" class="table-wrap" style="margin-top: 12px">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Scope</th>
              <th>Created</th>
              <th>Last used</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="token in tokens" :key="token.id">
              <td>{{ token.name }}</td>
              <td>{{ token.scope }}</td>
              <td>{{ formatDate(token.created_at) }}</td>
              <td>{{ formatDate(token.last_used_at) }}</td>
              <td>{{ token.revoked_at ? "Revoked" : "Active" }}</td>
              <td>
                <button
                  v-if="!token.revoked_at"
                  class="btn danger small"
                  type="button"
                  @click="revoke(token)"
                >
                  Revoke
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <h2 style="font-size: 18px; margin-bottom: 6px">Sessions</h2>
      <p class="muted" style="margin-bottom: 12px">
        ログアウト、または全てのセッションを失効させます。失効後は再度パスキーでログインしてください。
      </p>
      <div class="row-actions">
        <button class="btn secondary" type="button" @click="signOut">Sign out</button>
        <button class="btn danger" type="button" @click="revokeAll">Revoke all sessions</button>
      </div>
    </section>

    <section class="card">
      <h2 style="font-size: 18px; margin-bottom: 6px">Setup token</h2>
      <p class="muted" style="margin-bottom: 12px">
        パスキーを追加・再登録するときのセットアップ用トークンを再発行します。表示は一度だけです。
      </p>
      <div v-if="revealedSetupToken" class="token-reveal">{{ revealedSetupToken }}</div>
      <button class="btn secondary" type="button" @click="rotate">Rotate setup token</button>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { client, errorMessage, formatDate } from "../api.ts";
import { logout, revokeAllSessions, rotateSetupToken } from "../auth.ts";

const tokens = ref<any[]>([]);
const newName = ref("");
const newScope = ref<"read" | "write">("write");
const revealedToken = ref("");
const revealedSetupToken = ref("");
const error = ref("");
const success = ref("");

async function load() {
  error.value = "";
  try {
    const { data, error: err } = await client.GET("/api/v1/tokens");
    if (err) throw new Error(errorMessage(err));
    tokens.value = (data as any)?.tokens ?? [];
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "トークンを読み込めませんでした。";
  }
}

async function issue() {
  error.value = "";
  success.value = "";
  try {
    const { data, error: err } = await client.POST("/api/v1/tokens", {
      body: { name: newName.value.trim(), scope: newScope.value },
    });
    if (err) throw new Error(errorMessage(err));
    revealedToken.value = (data as any).value;
    newName.value = "";
    success.value = "API トークンを発行しました。";
    await load();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "発行できませんでした。";
  }
}

async function revoke(token: any) {
  if (!window.confirm(`「${token.name}」を失効させます。よろしいですか？`)) return;
  error.value = "";
  success.value = "";
  try {
    const { error: err } = await client.DELETE("/api/v1/tokens/{id}", {
      params: { path: { id: token.id } },
    });
    if (err) throw new Error(errorMessage(err));
    success.value = "トークンを失効させました。";
    await load();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "失効できませんでした。";
  }
}

async function signOut() {
  await logout();
  window.location.reload();
}

async function revokeAll() {
  if (!window.confirm("全てのセッションを失効させます。よろしいですか？")) return;
  await revokeAllSessions();
  window.location.reload();
}

async function rotate() {
  error.value = "";
  success.value = "";
  try {
    revealedSetupToken.value = await rotateSetupToken();
    success.value = "セットアップ用トークンを再発行しました。";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "再発行できませんでした。";
  }
}

onMounted(load);
</script>
