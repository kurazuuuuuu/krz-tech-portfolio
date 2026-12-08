import { defineConfig } from "vite-plus";
import vue from "@vitejs/plugin-vue";
import { artifacts } from "./artifacts/plugin.js";
import { topPageMarkdown } from "./src/markdown/plugin.js";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: { ignorePatterns: ["content/artifacts/**"] },
  lint: { ignorePatterns: ["content/artifacts/**"] },
  plugins: [vue(), artifacts(), topPageMarkdown()],
});
