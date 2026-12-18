<template>
  <div>
    <div class="page-head">
      <h1>Builds</h1>
      <button class="btn secondary" type="button" @click="load">Reload</button>
    </div>
    <p class="muted" style="margin-bottom: 14px">
      公開イベントごとのビルド状態です。失敗またはキャンセルされたビルドは同じ公開内容で再実行できます。
    </p>
    <div v-if="error" class="alert error">{{ error }}</div>
    <div v-if="success" class="alert success">{{ success }}</div>
    <p v-if="!events.length" class="muted">ビルドの履歴はまだありません。</p>
    <div v-else class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Seq</th>
            <th>Action</th>
            <th>Post</th>
            <th>Status</th>
            <th>Attempt</th>
            <th>Created</th>
            <th>Updated</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="event in events" :key="event.seq">
            <td>{{ event.seq }}</td>
            <td>{{ event.action }}</td>
            <td>{{ event.post_id ? event.post_id.slice(0, 8) : "-" }}</td>
            <td>
              <span class="chip" :class="{ draft: event.build_status === 'failure' }">{{
                event.build_status
              }}</span>
            </td>
            <td>{{ event.attempt }}</td>
            <td>{{ formatDateTime(event.created_at) }}</td>
            <td>{{ formatDateTime(event.updated_at) }}</td>
            <td>
              <button
                v-if="event.build_status === 'failure' || event.build_status === 'cancelled'"
                class="btn secondary small"
                type="button"
                @click="retry(event)"
              >
                Retry
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { client, errorMessage, formatDateTime } from "../api.ts";

const events = ref<any[]>([]);
const error = ref("");
const success = ref("");

async function load() {
  error.value = "";
  try {
    const { data, error: err } = await client.GET("/api/v1/builds");
    if (err) throw new Error(errorMessage(err));
    events.value = (data as any)?.events ?? [];
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "ビルド履歴を読み込めませんでした。";
  }
}

async function retry(event: any) {
  if (!window.confirm(`公開番号 ${event.seq} のビルドを再実行します。よろしいですか？`)) return;
  error.value = "";
  success.value = "";
  try {
    const { error: err } = await client.POST("/api/v1/builds/{seq}/retry", {
      params: { path: { seq: event.seq } },
    });
    if (err) throw new Error(errorMessage(err));
    success.value = "ビルドを再実行しました。";
    await load();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "再実行できませんでした。";
  }
}

onMounted(load);
</script>
