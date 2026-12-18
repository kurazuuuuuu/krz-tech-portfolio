import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    extensions: [".ts", ".mts", ".js", ".mjs", ".json"],
  },
  plugins: [
    cloudflareTest(async () => ({
      config: true,
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "migrations")),
          APP_ORIGIN: "https://dashboard.krz-tech.net",
          API_ORIGIN: "https://api.krz-tech.net",
          ACCESS_TEAM_DOMAIN: "https://krz-test.cloudflareaccess.com",
          ACCESS_AUD: "test-aud",
          DASH_SETUP_TOKEN: "test-setup",
          BUILD_TOKEN: "test-build",
          BUILD_CALLBACK_TOKEN: "test-callback",
          DEPLOY_WORKFLOW_TOKEN: "",
          GITHUB_REPO: "kurazuuuuuu/krz-tech-portfolio",
          AUTH_RATE_LIMIT: "1000",
          AUTH_RATE_WINDOW: "60",
        },
      },
    })),
  ],
  test: {
    setupFiles: ["./test/setup.ts"],
  },
});
