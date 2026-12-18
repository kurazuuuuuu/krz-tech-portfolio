import { bindings, defineConfig } from "cf/config";

const PRODUCTION_DASHBOARD = "dashboard.krz-tech.net";
const PRODUCTION_API = "api.krz-tech.net";
const LOCAL_D1_ID = "3f2a9c1e-7b4d-4e8a-9c2f-1d6b8e0a5f47";

const shared = {
  compatibilityDate: "2026-12-01",
  entrypoint: "src/index.ts",
  compatibilityFlags: ["global_fetch_strictly_public"],
  observability: {
    logs: { enabled: true, headSamplingRate: 1 },
    traces: { enabled: true },
    redactQueryString: true,
    issues: { enabled: true },
  },
  placement: { mode: "smart" as const },
  assets: {
    notFoundHandling: "single-page-application" as const,
    runWorkerFirst: ["/api/*", "/mcp", "/mcp/*"],
  },
};

const vars = (dashboardOrigin: string, apiOrigin: string) => ({
  APP_ORIGIN: bindings.text(dashboardOrigin),
  API_ORIGIN: bindings.text(apiOrigin),
  ACCESS_TEAM_DOMAIN: bindings.text(""),
  ACCESS_AUD: bindings.text(""),
  GITHUB_REPO: bindings.text("kurazuuuuuu/krz-tech-portfolio"),
  AUTH_RATE_LIMIT: bindings.text("30"),
  AUTH_RATE_WINDOW: bindings.text("60"),
  DASH_SETUP_TOKEN: bindings.secret(),
  BUILD_TOKEN: bindings.secret(),
  BUILD_CALLBACK_TOKEN: bindings.secret(),
  DEPLOY_WORKFLOW_TOKEN: bindings.secret(),
});

export default defineConfig((ctx) => {
  switch (ctx.mode) {
    case "development":
    case "test":
      return {
        worker: {
          ...shared,
          name: "krz-dashboard",
          env: {
            ...vars("https://dashboard.krz-tech.net", "https://api.krz-tech.net"),
            DB: bindings.d1({ name: "krz-cms", id: LOCAL_D1_ID }),
            MEDIA: bindings.r2({ name: "krz-cms-media" }),
          },
        },
      };
    default:
      return {
        worker: {
          ...shared,
          name: "krz-dashboard",
          domains: [PRODUCTION_DASHBOARD, PRODUCTION_API],
          env: {
            ...vars(`https://${PRODUCTION_DASHBOARD}`, `https://${PRODUCTION_API}`),
            ACCESS_TEAM_DOMAIN: bindings.text("https://krz-tech.cloudflareaccess.com"),
            ACCESS_AUD: bindings.secret(),
            RATE_LIMITER: bindings.rateLimit({
              namespace: "1001",
              simple: { limit: 60, period: 60 },
            }),
            DB: bindings.d1({ name: "krz-cms" }),
            MEDIA: bindings.r2({ name: "krz-cms-media" }),
          },
        },
      };
  }
});
