import { defineConfig } from "vite-plus";
import vue from "@vitejs/plugin-vue";
import { artifacts } from "./artifacts/plugin.js";
import { topPageMarkdown } from "./src/markdown/plugin.js";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    ignorePatterns: [
      "content/artifacts/**",
      "packages/api/openapi.json",
      "packages/api/src/schema.ts",
    ],
  },
  lint: {
    ignorePatterns: [
      "content/artifacts/**",
      "packages/api/openapi.json",
      "packages/api/src/schema.ts",
    ],
  },
  plugins: [vue(), artifacts(), topPageMarkdown()],
  test: {
    exclude: [
      "**/node_modules/**",
      "dashboard/**",
      "ingest/**",
      "packages/**",
      "dist/**",
      "dist-artifacts/**",
    ],
  },
});
