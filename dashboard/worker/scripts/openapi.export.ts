// pnpm openapi で packages/api/openapi.json を書き出す
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { it } from "vitest";
import { openApiDocument } from "../src/index";

it("writes openapi.json", () => {
  const doc = openApiDocument();
  writeFileSync(
    resolve(import.meta.dirname, "../../../packages/api/openapi.json"),
    `${JSON.stringify(doc, null, 2)}\n`,
  );
});
