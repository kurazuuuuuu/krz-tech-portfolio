<template>
  <div>
    <div class="page-head">
      <h1>Heatmap</h1>
      <div class="segmented" role="group" aria-label="Site filter">
        <button
          v-for="option in sites"
          :key="option.value"
          type="button"
          :class="{ active: site === option.value }"
          @click="selectSite(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
    </div>
    <p class="muted" style="margin-bottom: 14px">
      ブロック・セクションごとの到達率と平均表示時間を緑の濃淡で表示します。現在の公開リビジョンに一致しない古いブロックは集計から除かれます。
    </p>
    <div v-if="error" class="alert error">{{ error }}</div>

    <div class="card">
      <label>
        <span>Page</span>
        <select v-model="page" @change="loadSummary">
          <option value="">Select a page</option>
          <option v-for="item in pages" :key="`${item.site}:${item.page}`" :value="item.page">
            {{ item.site }} / {{ item.page }} ({{ item.visits }} visits)
          </option>
        </select>
      </label>
    </div>

    <p v-if="page && !blocks.length && !error" class="muted">
      このページの計測データはまだありません。
    </p>

    <div v-for="block in blocks" :key="block.block_id" class="heatmap-row">
      <div class="heatmap-meta">#{{ blockIndex(block) }}</div>
      <div class="heatmap-bar" :style="{ background: heatColor(block) }">
        <div class="heatmap-label">{{ block.label || block.block_id }}</div>
        <div class="heatmap-meta">
          {{ block.block_kind }} / {{ block.chars }} chars / {{ block.block_id }}
        </div>
      </div>
      <div class="heatmap-value">
        <div>{{ Math.round(block.reached_rate * 100) }}%</div>
        <div class="muted">{{ Math.round(block.avg_visible_ms) }} ms</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { client, errorMessage } from "../api.ts";

type SiteFilter = "all" | "artifacts" | "portfolio";
const sites: { value: SiteFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "artifacts", label: "artifacts" },
  { value: "portfolio", label: "krz-tech.net" },
];
const route = useRoute();
const router = useRouter();
const site = ref<SiteFilter>("all");
const page = ref("");
const pages = ref<any[]>([]);
const blocks = ref<any[]>([]);
const error = ref("");

function heatColor(block: any) {
  const score = Math.min(
    1,
    Math.max(0, block.reached_rate * 0.6 + Math.min(block.avg_visible_ms / 5000, 1) * 0.4),
  );
  const level = Math.round(score * 9);
  return `var(--p${level})`;
}

function blockIndex(block: any) {
  return blocks.value.indexOf(block) + 1;
}

async function loadPages() {
  error.value = "";
  try {
    const { data, error: err } = await client.GET("/api/v1/reads/pages", {
      params: { query: site.value === "all" ? {} : { site: site.value } },
    });
    if (err) throw new Error(errorMessage(err));
    pages.value = (data as any)?.pages ?? [];
    if (page.value && !pages.value.some((item) => item.page === page.value)) page.value = "";
    if (!page.value && pages.value.length) {
      page.value = pages.value[0].page;
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "計測ページを読み込めませんでした。";
  }
  await loadSummary();
}

async function loadSummary() {
  if (!page.value) {
    blocks.value = [];
    return;
  }
  const selected = pages.value.find((item) => item.page === page.value);
  const selectedSite = selected?.site ?? (site.value === "all" ? undefined : site.value);
  error.value = "";
  try {
    const { data, error: err } = await client.GET("/api/v1/reads/summary", {
      params: { query: { ...(selectedSite ? { site: selectedSite } : {}), page: page.value } },
    });
    if (err) throw new Error(errorMessage(err));
    blocks.value = (data as any)?.blocks ?? [];
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "集計を読み込めませんでした。";
  }
}

async function selectSite(value: SiteFilter) {
  site.value = value;
  page.value = "";
  await loadPages();
}

onMounted(async () => {
  const querySite = route.query.site;
  if (querySite === "artifacts" || querySite === "portfolio" || querySite === "all")
    site.value = querySite;
  if (typeof route.query.page === "string") page.value = route.query.page;
  await loadPages();
  if (route.query.page && typeof route.query.page === "string") {
    page.value = route.query.page;
    await loadSummary();
  }
});

void router;
</script>
