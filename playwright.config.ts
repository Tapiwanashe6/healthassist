import { defineConfig, devices } from "@playwright/test";

/**
 * E2E smoke tests against the local Supabase stack and seeded fictional users.
 * Prerequisites: `pnpm db:start && pnpm db:reset && pnpm build`.
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://localhost:3100",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@responsive/ },
  ],
  webServer: {
    command: "pnpm start",
    // The AI pre-consultation uses the deterministic test model in e2e tests.
    env: { AI_PROVIDER: "mock" },
    url: "http://localhost:3100",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
