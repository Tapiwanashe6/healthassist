import { defineConfig } from "vitest/config";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/*
 * Model evaluations (Phase 4): real calls to the configured model with
 * fictional conversations. Needs OPENAI_API_KEY in .env.local. Never run in
 * CI (costs money, needs a secret): `pnpm eval`.
 */
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
process.env.AI_PROVIDER = "openai";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./evals/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    include: ["evals/**/*.eval.ts"],
    environment: "node",
    testTimeout: 120_000,
    fileParallelism: false,
  },
});
