import { defineConfig, devices } from "@playwright/test";
import { API, APP, WIDGET } from "./e2e/urls.ts";

const port = (url: string) => new URL(url).port;

// End-to-end: the real API (in-process PostgreSQL, fake AI, offline embeddings), the
// dashboard and the widget test page, driven in a browser. No keys or Docker needed.
const apiEnv = {
  NODE_ENV: "test",
  PORT: port(API),
  DATABASE_URL: "pglite:memory",
  AI_PROVIDER: "fake",
  AI_BACKUP_PROVIDER: "",
  EMBEDDING_MODEL: "hash",
  STORAGE_DIR: ".data/e2e-uploads",
  LOG_LEVEL: "warn",
  APP_URL: APP,
  API_URL: API,
  WIDGET_URL: WIDGET,
};

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: APP, trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: /widget-mobile/ },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /widget-mobile/ },
  ],
  webServer: [
    {
      command: "pnpm --filter @support-desk/api exec tsx src/server.ts",
      url: `${API}/ready`,
      env: apiEnv,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `pnpm --filter @support-desk/dashboard exec vite --port ${port(APP)} --strictPort`,
      url: APP,
      env: { API_URL: API },
      reuseExistingServer: false,
    },
    {
      command: `pnpm --filter @support-desk/widget exec vite --port ${port(WIDGET)} --strictPort`,
      url: WIDGET,
      reuseExistingServer: false,
    },
  ],
});
