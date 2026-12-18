<template>
  <div>
    <div class="page-head">
      <h1>{{ isNew ? "New article" : "Edit article" }}</h1>
      <div class="row-actions">
        <router-link class="btn secondary" to="/articles">Back</router-link>
        <button class="btn" type="button" :disabled="saving" @click="saveDraft(false)">
          {{ saving ? "Saving..." : "Save draft" }}
        </button>
        <button class="btn" type="button" :disabled="saving || publishing" @click="publish">
          {{ publishing ? "Publishing..." : "Publish" }}
        </button>
        <button v-if="!isNew" class="btn danger" type="button" @click="removePost">Delete</button>
      </div>
    </div>

    <div v-if="error" class="alert error">
      {{ error }}
      <div v-if="conflictCurrent" style="margin-top: 8px">
        <p class="muted">
          最新: {{ conflictCurrent.updated_at }} / {{ conflictCurrent.draft?.title }}
        </p>
        <pre style="white-space: pre-wrap; font-size: 12px">{{
          conflictCurrent.draft?.markdown ?? conflictCurrent.draft?.html
        }}</pre>
        <button class="btn secondary small" type="button" @click="loadLatestFromConflict">
          Load latest
        </button>
      </div>
    </div>
    <div v-if="success" class="alert success">{{ success }}</div>
    <p class="muted" style="margin-bottom: 12px">
      {{ saveState }}
      <span v-if="baseUpdatedAt">
        / {{ baseUpdatedAt.slice(0, 10) }} {{ baseUpdatedAt.slice(11, 16) }}</span
      >
      <span v-if="publishedInfo"> / {{ publishedInfo }}</span>
    </p>

    <section class="card">
      <label>
        <span>Title</span>
        <input v-model="form.title" type="text" required />
      </label>
      <div class="field-row">
        <label>
          <span>Slug</span>
          <input v-model="form.slug" type="text" placeholder="my-article" />
        </label>
        <label>
          <span>Date</span>
          <input v-model="form.date" type="date" />
        </label>
        <label>
          <span>Updated</span>
          <input v-model="form.updated" type="date" />
        </label>
        <label>
          <span>Format</span>
          <select v-model="form.format">
            <option value="markdown">Markdown</option>
            <option value="html">HTML</option>
          </select>
        </label>
        <label>
          <span>Author</span>
          <select v-model="form.author">
            <option value="">-</option>
            <option value="human">Human</option>
            <option value="ai">AI</option>
          </select>
        </label>
      </div>
      <div class="field-row">
        <label>
          <span>Description</span>
          <input v-model="form.description" type="text" />
        </label>
        <label>
          <span>Tags (comma separated)</span>
          <input v-model="form.tagsText" type="text" />
        </label>
        <label>
          <span>Pinned</span>
          <input v-model="form.pinned" type="checkbox" style="width: auto" />
        </label>
      </div>
      <label>
        <span>Media</span>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          @change="onUpload"
        />
      </label>
    </section>

    <div class="editor-tabs">
      <div class="segmented" role="group" aria-label="Editor mode">
        <button
          v-for="option in modes"
          :key="option"
          type="button"
          :class="{ active: mode === option }"
          @click="setMode(option)"
        >
          {{ option }}
        </button>
      </div>
      <span class="muted">{{
        mode === "Write"
          ? "Markdown / HTML"
          : mode === "Preview"
            ? "Rendered preview"
            : "Write and preview"
      }}</span>
    </div>

    <div class="editor-panes" :class="{ split: mode === 'Split' }">
      <textarea
        v-if="mode !== 'Preview'"
        v-model="content"
        aria-label="Article body"
        spellcheck="false"
      ></textarea>
      <div v-if="mode !== 'Write'" class="preview">
        <div v-if="previewError" class="alert error">{{ previewError }}</div>
        <iframe v-else :srcdoc="previewHtml" sandbox="" title="Preview"></iframe>
      </div>
    </div>

    <section v-if="!isNew" class="card" style="margin-top: 16px">
      <h2 style="font-size: 18px; margin-bottom: 10px">Publish history and rollback</h2>
      <p v-if="!revisions.length" class="muted">リビジョンはまだありません。</p>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Revision</th>
              <th>Title</th>
              <th>Slug</th>
              <th>Updated</th>
              <th>Created</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="revision in revisions" :key="revision.id">
              <td>{{ revision.id.slice(0, 8) }}</td>
              <td>{{ revision.title }}</td>
              <td>{{ revision.slug }}</td>
              <td>{{ revision.updated }}</td>
              <td>{{ formatDateTime(revision.created_at) }}</td>
              <td>
                <button class="btn secondary small" type="button" @click="rollback(revision)">
                  Rollback
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
  client,
  errorMessage,
  fileToDataUrl,
  formatDateTime,
  listMedia,
  previewContent,
  today,
  type MediaItem,
} from "../api.ts";

const props = defineProps<{ id: string }>();
const router = useRouter();
const currentId = ref(props.id);
const isNew = computed(() => currentId.value === "new");
const modes = ["Write", "Preview", "Split"] as const;
type Mode = (typeof modes)[number];
const mode = ref<Mode>("Write");

const form = reactive({
  title: "",
  slug: "",
  date: today(),
  updated: "",
  description: "",
  author: "" as "" | "ai" | "human",
  tagsText: "",
  format: "markdown" as "markdown" | "html",
  pinned: false,
  markdown: "",
  html: "",
});
const content = computed({
  get: () => (form.format === "html" ? form.html : form.markdown),
  set: (value: string) => {
    if (form.format === "html") form.html = value;
    else form.markdown = value;
  },
});
const baseUpdatedAt = ref<string | null>(null);
const error = ref("");
const success = ref("");
const saveState = ref("Not saved yet");
const saving = ref(false);
const publishing = ref(false);
const conflictCurrent = ref<any>(null);
const publishedInfo = ref("");
const revisions = ref<any[]>([]);
const previewHtml = ref("");
const previewError = ref("");
const media = ref<MediaItem[]>([]);

let snapshot = "";
let autosaveTimer: number | undefined;
let previewTimer: number | undefined;
let loading = false;
let autosavePaused = false;

function currentPayload() {
  const payload: Record<string, unknown> = {
    title: form.title,
    slug: form.slug,
    date: form.date,
    description: form.description || null,
    author: form.author || null,
    tags: form.tagsText
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean),
    format: form.format,
    pinned: form.pinned,
  };
  if (form.updated) payload.updated = form.updated;
  if (form.format === "html") payload.html = form.html;
  else payload.markdown = form.markdown;
  return payload;
}

function payloadSnapshot() {
  return JSON.stringify(currentPayload());
}

function applyPost(post: any) {
  loading = true;
  const draft = post.draft;
  form.title = draft.title ?? "";
  form.slug = draft.slug ?? "";
  form.date = draft.date ?? today();
  form.updated = draft.updated ?? "";
  form.description = draft.description ?? "";
  form.author = draft.author ?? "";
  form.tagsText = (draft.tags ?? []).join(", ");
  form.format = draft.format ?? "markdown";
  form.pinned = Boolean(draft.pinned);
  form.markdown = draft.markdown ?? "";
  form.html = draft.html ?? "";
  baseUpdatedAt.value = post.updated_at;
  publishedInfo.value = post.published ? `Published at ${post.published_at}` : "";
  snapshot = payloadSnapshot();
  saveState.value = "Saved";
  loading = false;
  refreshPreview();
}

async function loadPost() {
  error.value = "";
  success.value = "";
  try {
    const [postRes, revisionRes] = await Promise.all([
      client.GET("/api/v1/posts/{id}", { params: { path: { id: currentId.value } } }),
      client.GET("/api/v1/posts/{id}/revisions", { params: { path: { id: currentId.value } } }),
    ]);
    if (postRes.error) throw new Error(errorMessage(postRes.error));
    if (revisionRes.error) throw new Error(errorMessage(revisionRes.error));
    applyPost(postRes.data);
    revisions.value = (revisionRes.data as any)?.revisions ?? [];
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "記事を読み込めませんでした。";
  } finally {
    loading = false;
  }
}

async function saveDraft(auto: boolean): Promise<string | null> {
  if (loading || saving.value) return null;
  if (auto && autosavePaused) return null;
  if (payloadSnapshot() === snapshot && !isNew.value) {
    if (!auto) saveState.value = "Saved";
    return currentId.value;
  }
  saving.value = true;
  if (!auto) {
    error.value = "";
    success.value = "";
  }
  saveState.value = "Saving...";
  try {
    let response;
    if (isNew.value) {
      response = await client.POST("/api/v1/posts", { body: currentPayload() as any });
    } else {
      response = await client.PUT("/api/v1/posts/{id}/draft", {
        params: { path: { id: currentId.value } },
        body: { ...currentPayload(), base_updated_at: baseUpdatedAt.value } as any,
      });
    }
    if (response.error) {
      const err: any = response.error;
      if (err.code === "conflict") {
        autosavePaused = true;
        conflictCurrent.value = err.current;
        error.value = "別の更新が先に入っています。最新の内容を確認してから保存してください。";
        saveState.value = "Conflict";
        return null;
      }
      throw new Error(errorMessage(err));
    }
    const post: any = response.data;
    const wasNew = isNew.value;
    if (wasNew) currentId.value = post.id;
    baseUpdatedAt.value = post.updated_at;
    snapshot = payloadSnapshot();
    saveState.value = "Saved";
    publishedInfo.value = post.published ? `Published at ${post.published_at}` : "";
    if (wasNew) await router.replace(`/articles/${post.id}`);
    return post.id;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "保存できませんでした。";
    saveState.value = "Save failed";
    return null;
  } finally {
    saving.value = false;
  }
}

function loadLatestFromConflict() {
  if (!conflictCurrent.value) return;
  const current = conflictCurrent.value;
  applyPost({ ...current, updated_at: current.updated_at });
  error.value = "";
  conflictCurrent.value = null;
  autosavePaused = false;
  saveDraft(true);
}

async function publish() {
  let id = currentId.value;
  if (isNew.value || payloadSnapshot() !== snapshot) {
    const saved = await saveDraft(false);
    if (!saved) return;
    id = saved;
  }
  publishing.value = true;
  error.value = "";
  success.value = "";
  try {
    const { data, error: err } = await client.POST("/api/v1/posts/{id}/publish", {
      params: { path: { id } },
    });
    if (err) throw new Error(errorMessage(err));
    const event = (data as any)?.event;
    success.value = `公開しました。デプロイを開始しました。(seq ${event?.seq ?? "-"})`;
    await loadPost();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "公開できませんでした。";
  } finally {
    publishing.value = false;
  }
}

async function removePost() {
  if (!window.confirm("公開中の場合は非公開になり、デプロイが開始されます。よろしいですか？"))
    return;
  error.value = "";
  try {
    const { error: err } = await client.DELETE("/api/v1/posts/{id}", {
      params: { path: { id: currentId.value } },
    });
    if (err) throw new Error(errorMessage(err));
    await router.push("/articles");
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "削除できませんでした。";
  }
}

async function rollback(revision: any) {
  if (!window.confirm("このリビジョンを公開し直します。よろしいですか？")) return;
  error.value = "";
  success.value = "";
  try {
    const { data, error: err } = await client.POST("/api/v1/posts/{id}/rollback", {
      params: { path: { id: currentId.value } },
      body: { revision_id: revision.id },
    });
    if (err) throw new Error(errorMessage(err));
    success.value = `ロールバックしました。デプロイを開始しました。(seq ${(data as any)?.event?.seq ?? "-"})`;
    await loadPost();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "ロールバックできませんでした。";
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
    const { data: result, error: err } = await client.POST("/api/v1/media", {
      body: { filename: file.name, content_type: file.type || undefined, data } as any,
    });
    if (err) throw new Error(errorMessage(err));
    const uploaded = (result as any).media;
    if (form.format === "html")
      form.html += `\n<img src="${uploaded.filename}" alt="${uploaded.filename}" />\n`;
    else form.markdown += `\n\n![${uploaded.filename}](${uploaded.filename})\n`;
    success.value = "画像をアップロードして本文に挿入しました。";
    media.value = await listMedia();
    refreshPreview();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "アップロードできませんでした。";
  } finally {
    input.value = "";
  }
}

async function refreshPreview() {
  if (mode.value === "Write") return;
  previewError.value = "";
  try {
    previewHtml.value = await previewContent(
      { format: form.format, markdown: form.markdown, html: form.html },
      media.value,
    );
  } catch (cause) {
    previewError.value =
      cause instanceof Error ? cause.message : "プレビューを表示できませんでした。";
  }
}

function setMode(value: Mode) {
  mode.value = value;
  refreshPreview();
}

watch(
  form,
  () => {
    if (loading) return;
    if (payloadSnapshot() === snapshot) return;
    saveState.value = "Unsaved changes";
    if (mode.value !== "Write") {
      window.clearTimeout(previewTimer);
      previewTimer = window.setTimeout(refreshPreview, 400);
    }
    if (!autosavePaused) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = window.setTimeout(() => saveDraft(true), 1200);
    }
  },
  { deep: true },
);

watch(mode, refreshPreview);

onMounted(async () => {
  try {
    media.value = await listMedia();
  } catch {
    media.value = [];
  }
  if (isNew.value) {
    snapshot = payloadSnapshot();
    saveState.value = "Not saved yet";
  } else {
    await loadPost();
  }
});

onBeforeUnmount(() => {
  window.clearTimeout(autosaveTimer);
  window.clearTimeout(previewTimer);
});
</script>
