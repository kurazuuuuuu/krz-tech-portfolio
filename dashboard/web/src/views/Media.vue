<template>
  <div>
    <div class="page-head">
      <h1>Media</h1>
      <label class="btn" style="margin: 0; cursor: pointer">
        Upload image
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          hidden
          @change="onUpload"
        />
      </label>
    </div>
    <p class="muted" style="margin-bottom: 14px">
      R2 は非公開です。画像は PNG・JPEG・GIF・WebP・AVIF の 5 MB まで、認証済み API
      経由でのみ表示されます。
    </p>
    <div v-if="error" class="alert error">{{ error }}</div>
    <div v-if="success" class="alert success">{{ success }}</div>
    <p v-if="!media.length" class="muted">メディアはまだありません。</p>
    <div class="grid-cards">
      <div v-for="item in media" :key="item.id" class="card">
        <img
          :src="item.url"
          :alt="item.filename"
          style="
            width: 100%;
            height: 140px;
            object-fit: contain;
            background: var(--color-surface-mint);
            border-radius: 8px;
          "
        />
        <p style="font-weight: 600; margin-top: 8px; word-break: break-all">{{ item.filename }}</p>
        <p class="muted">
          {{ item.content_type }} / {{ item.width ?? "?" }}x{{ item.height ?? "?" }} /
          {{ Math.round(item.bytes / 1024) }} KB
        </p>
        <p class="muted">{{ formatDate(item.created_at) }}</p>
        <button
          class="btn danger small"
          type="button"
          style="margin-top: 8px"
          @click="remove(item)"
        >
          Delete
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import {
  client,
  errorMessage,
  fileToDataUrl,
  formatDate,
  listMedia,
  type MediaItem,
} from "../api.ts";

const media = ref<MediaItem[]>([]);
const error = ref("");
const success = ref("");

async function reload() {
  try {
    media.value = await listMedia();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "メディアを読み込めませんでした。";
  }
}

async function onUpload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  error.value = "";
  success.value = "";
  try {
    const data = await fileToDataUrl(file);
    const { error: err } = await client.POST("/api/v1/media", {
      body: { filename: file.name, content_type: file.type || undefined, data } as any,
    });
    if (err) throw new Error(errorMessage(err));
    success.value = "画像をアップロードしました。";
    await reload();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "アップロードできませんでした。";
  } finally {
    input.value = "";
  }
}

async function remove(item: MediaItem) {
  if (!window.confirm(`${item.filename} を削除します。よろしいですか？`)) return;
  error.value = "";
  success.value = "";
  try {
    const { error: err } = await client.DELETE("/api/v1/media/{id}", {
      params: { path: { id: item.id } },
    });
    if (err) throw new Error(errorMessage(err));
    success.value = "削除しました。";
    await reload();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "削除できませんでした。";
  }
}

onMounted(reload);
</script>
