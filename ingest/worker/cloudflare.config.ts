import { bindings, defineConfig } from "cf/config";

const PRODUCTION = "ingest.krz-tech.net";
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
};

export default defineConfig((ctx) => {
  switch (ctx.mode) {
    case "development":
    case "test":
      return {
        worker: {
          ...shared,
          name: "krz-ingest",
          env: {
            DB: bindings.d1({ name: "krz-cms", id: LOCAL_D1_ID }),
            INGEST_RATE_LIMIT: bindings.text("60"),
            INGEST_RATE_WINDOW: bindings.text("60"),
          },
        },
      };
    default:
      return {
        worker: {
          ...shared,
          name: "krz-ingest",
          domains: [PRODUCTION],
          env: {
            DB: bindings.d1({ name: "krz-cms" }),
            RATE_LIMITER: bindings.rateLimit({
              namespace: "1002",
              simple: { limit: 60, period: 60 },
            }),
            INGEST_RATE_LIMIT: bindings.text("60"),
            INGEST_RATE_WINDOW: bindings.text("60"),
          },
        },
      };
  }
});
