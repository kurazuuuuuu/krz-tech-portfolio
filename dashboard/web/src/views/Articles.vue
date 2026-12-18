<template>
  <div>
    <div class="page-head">
      <h1>Articles</h1>
      <div class="row-actions">
        <button class="btn secondary" type="button" :disabled="!cursor" @click="loadMore">
          Load more
        </button>
        <router-link class="btn" to="/articles/new">New article</router-link>
      </div>
    </div>

    <div v-if="error" class="alert error">{{ error }}</div>
    <div v-if="success" class="alert success">{{ success }}</div>

    <p v-if="!posts.length && !error" class="muted">
      記事はまだありません。New article から作成できます。
    </p>

    <div v-else class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Title</th>
            <th>Slug</th>
            <th>Status</th>
            <th>Format</th>
            <th>Updated</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="post in posts" :key="post.id">
            <td>
              <router-link :to="`/articles/${post.id}`">{{ post.title }}</router-link>
              <span v-if="post.pinned" class="chip" style="margin-left: 6px">PINNED</span>
            </td>
            <td>{{ post.slug }}</td>
            <td>
              <span class="chip" :class="{ draft: !post.published }">{{
                post.published ? "Published" : "Draft"
              }}</span>
              <span v-if="post.published && post.published_slug !== post.slug" class="muted">
                ({{ post.published_slug }})
              </span>
            </td>
            <td>{{ post.format }}</td>
            <td>{{ formatDate(post.updated) }}</td>
            <td>
              <div class="row-actions">
                <router-link class="btn secondary small" :to="`/articles/${post.id}`"
                  >Edit</router-link
                >
                <button class="btn danger small" type="button" @click="remove(post)">Delete</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { client, errorMessage, formatDate } from "../api.ts";

const posts = ref<any[]>([]);
const cursor = ref<string | null>(null);
const error = ref("");
const success = ref("");

async function load(reset = true) {
  error.value = "";
  try {
    const { data, error: err } = await client.GET("/api/v1/posts", {
      params: { query: { limit: 50, ...(reset ? {} : { cursor: cursor.value ?? undefined }) } },
    });
    if (err) throw new Error(errorMessage(err));
    const payload = data as any;
    posts.value = reset ? payload.posts : [...posts.value, ...payload.posts];
    cursor.value = payload.next_cursor ?? null;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "記事一覧を読み込めませんでした。";
  }
}

async function loadMore() {
  if (cursor.value) await load(false);
}

async function remove(post: any) {
  const published = post.published
    ? "公開中の記事です。非公開にしてデプロイを開始します。よろしいですか？"
    : "下書きを削除します。よろしいですか？";
  if (!window.confirm(published)) return;
  error.value = "";
  success.value = "";
  try {
    const { error: err, response } = await client.DELETE("/api/v1/posts/{id}", {
      params: { path: { id: post.id } },
    });
    if (err) throw new Error(errorMessage(err));
    await load();
    success.value =
      response?.status === 202 ? "非公開にしました。デプロイを開始しました。" : "削除しました。";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "削除できませんでした。";
  }
}

onMounted(() => load());
</script>
