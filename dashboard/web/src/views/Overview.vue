<template>
  <div>
    <div class="page-head">
      <h1>Overview</h1>
      <div class="segmented" role="group" aria-label="Site filter">
        <button
          v-for="option in siteOptions"
          :key="option.value"
          type="button"
          :class="{ active: site === option.value }"
          @click="selectSite(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
    </div>

    <div v-if="error" class="alert error">{{ error }}</div>

    <div class="grid-cards">
      <div class="stat">
        <div class="label">Articles</div>
        <div class="value">{{ posts.length }}</div>
      </div>
      <div class="stat">
        <div class="label">Published</div>
        <div class="value">{{ publishedCount }}</div>
      </div>
      <div class="stat">
        <div class="label">Builds</div>
        <div class="value">{{ builds.length }}</div>
      </div>
      <div class="stat">
        <div class="label">Tracked pages</div>
        <div class="value">{{ pages.length }}</div>
      </div>
    </div>

    <section class="card">
      <h2 style="font-size: 18px; margin-bottom: 10px">Recent builds</h2>
      <p v-if="!builds.length" class="muted">まだビルドの履歴はありません。</p>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Seq</th>
              <th>Action</th>
              <th>Status</th>
              <th>Attempt</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="event in builds.slice(0, 5)" :key="event.seq">
              <td>{{ event.seq }}</td>
              <td>{{ event.action }}</td>
              <td>{{ event.build_status }}</td>
              <td>{{ event.attempt }}</td>
              <td>{{ formatDateTime(event.created_at) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <h2 style="font-size: 18px; margin-bottom: 10px">Tracked pages ({{ siteLabel }})</h2>
      <p v-if="!pages.length" class="muted">このサイトの計測データはまだありません。</p>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Site</th>
              <th>Page</th>
              <th>Visits</th>
              <th>Blocks</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="page in pages" :key="`${page.site}:${page.page}`">
              <td>{{ page.site }}</td>
              <td>
                <router-link
                  :to="{ path: '/heatmap', query: { site: page.site, page: page.page } }"
                  >{{ page.page }}</router-link
                >
              </td>
              <td>{{ page.visits }}</td>
              <td>{{ page.blocks }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { client, errorMessage, formatDateTime } from "../api.ts";

type SiteFilter = "all" | "artifacts" | "portfolio";
const siteOptions: { value: SiteFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "artifacts", label: "artifacts" },
  { value: "portfolio", label: "krz-tech.net" },
];
const site = ref<SiteFilter>("all");
const posts = ref<any[]>([]);
const builds = ref<any[]>([]);
const pages = ref<any[]>([]);
const error = ref("");

const publishedCount = computed(() => posts.value.filter((post) => post.published).length);
const siteLabel = computed(
  () => siteOptions.find((option) => option.value === site.value)?.label ?? "All",
);

async function selectSite(value: SiteFilter) {
  site.value = value;
  await load();
}

async function load() {
  error.value = "";
  try {
    const [postRes, buildRes, readRes] = await Promise.all([
      client.GET("/api/v1/posts", { params: { query: { limit: 100 } } }),
      client.GET("/api/v1/builds"),
      client.GET("/api/v1/reads/pages", {
        params: { query: site.value === "all" ? {} : { site: site.value } },
      }),
    ]);
    if (postRes.error) throw new Error(errorMessage(postRes.error));
    if (buildRes.error) throw new Error(errorMessage(buildRes.error));
    if (readRes.error) throw new Error(errorMessage(readRes.error));
    posts.value = (postRes.data as any)?.posts ?? [];
    builds.value = (buildRes.data as any)?.events ?? [];
    pages.value = (readRes.data as any)?.pages ?? [];
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "概要を読み込めませんでした。";
  }
}

onMounted(load);
</script>
