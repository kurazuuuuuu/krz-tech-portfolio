import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

const webDist = fileURLToPath(new URL("../web/dist", import.meta.url));

export default defineConfig(({ command }) => {
  if (command === "build" && !existsSync(`${webDist}/index.html`)) {
    throw new Error(
      "dashboard/web/dist/index.html がありません。先に pnpm --filter @krz/dashboard-web build を実行するか、pnpm --filter @krz/dashboard-worker build を使ってください",
    );
  }
  return {
    publicDir: webDist,
    plugins: [cloudflare()],
    build: { minify: true },
  };
});
