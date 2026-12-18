import path from "node:path";
import { defineConfig } from "vitest/config";

// OpenAPI の定義を書き出すだけ。Node で動かす。
export default defineConfig({
  resolve: {
    alias: {
      "cloudflare:workers": path.join(import.meta.dirname, "scripts/stubs/cloudflare-workers.ts"),
      "cloudflare:sockets": path.join(import.meta.dirname, "scripts/stubs/cloudflare-sockets.ts"),
    },
  },
  test: {
    include: ["scripts/openapi.export.ts"],
    environment: "node",
  },
});
