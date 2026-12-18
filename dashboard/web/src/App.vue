<template>
  <div v-if="loading" class="login-shell">
    <p class="muted">Loading</p>
  </div>
  <div v-else-if="!state?.authenticated" class="login-shell">
    <div class="login-card">
      <h1>Krz-Tech Dashboard</h1>
      <p class="muted" style="margin-bottom: 16px">パスキーでログインすると管理画面を開けます。</p>
      <div v-if="error" class="alert error">{{ error }}</div>
      <form v-if="!state?.registered" @submit.prevent="onRegister">
        <label>
          <span>Setup token</span>
          <input v-model="setupToken" type="text" autocomplete="off" required />
        </label>
        <button class="btn" type="submit" :disabled="busy">
          {{ busy ? "Working..." : "Register passkey" }}
        </button>
      </form>
      <button v-else class="btn" type="button" :disabled="busy" @click="onLogin">
        {{ busy ? "Working..." : "Sign in with passkey" }}
      </button>
    </div>
  </div>
  <div v-else class="shell">
    <aside class="sidebar">
      <div class="brand">KRZ DASHBOARD</div>
      <nav class="nav" aria-label="Main navigation">
        <router-link to="/" exact-active-class="router-link-active">Overview</router-link>
        <router-link to="/articles">Articles</router-link>
        <router-link to="/media">Media</router-link>
        <router-link to="/heatmap">Heatmap</router-link>
        <router-link to="/builds">Builds</router-link>
        <router-link to="/settings">Settings</router-link>
        <button
          class="btn secondary small"
          type="button"
          style="margin-left: 8px"
          @click="onLogout"
        >
          Sign out
        </button>
      </nav>
    </aside>
    <main class="main">
      <router-view />
    </main>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { getAuthState, loginPasskey, logout, registerPasskey } from "./auth.ts";

const loading = ref(true);
const busy = ref(false);
const state = ref<{ authenticated: boolean; registered: boolean } | null>(null);
const setupToken = ref("");
const error = ref("");

async function loadState() {
  try {
    state.value = await getAuthState();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "認証状態を取得できませんでした。";
  } finally {
    loading.value = false;
  }
}

async function onRegister() {
  busy.value = true;
  error.value = "";
  try {
    await registerPasskey(setupToken.value.trim());
    window.location.reload();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "パスキーを登録できませんでした。";
  } finally {
    busy.value = false;
  }
}

async function onLogin() {
  busy.value = true;
  error.value = "";
  try {
    await loginPasskey();
    window.location.reload();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "ログインできませんでした。";
  } finally {
    busy.value = false;
  }
}

async function onLogout() {
  try {
    await logout();
  } finally {
    window.location.reload();
  }
}

onMounted(loadState);
</script>
