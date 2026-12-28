import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const webDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(webDir, "../..");
const dataDir =
  process.env.REFRISSON_E2E_DATA_DIR ?? mkdtempSync(path.join(tmpdir(), "refrisson-e2e-"));
process.env.REFRISSON_E2E_DATA_DIR = dataDir;

const port = Number(process.env.REFRISSON_E2E_PORT ?? 20000 + (process.pid % 30000));
process.env.REFRISSON_E2E_PORT = String(port);
const origin = `http://localhost:${port}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: origin,
    trace: "on-first-retry",
    reducedMotion: "reduce",
  },
  projects: [
    {
      name: "webkit-desktop",
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "webkit-phone",
      testMatch: /(critical-flows|accessibility|pwa-install|workspace)\.spec\.ts/,
      use: {
        ...devices["iPhone 13"],
        viewport: { width: 390, height: 844 },
      },
    },
  ],
  webServer: {
    command: "node apps/api/dist/index.js",
    cwd: repoRoot,
    env: {
      NODE_ENV: "test",
      HOST: "127.0.0.1",
      PORT: String(port),
      APP_ORIGIN: origin,
      DATA_DIR: dataDir,
      WEB_DIST: path.join(webDir, "dist"),
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      CREDENTIAL_MASTER_KEY: Buffer.alloc(32).toString("base64"),
    },
    url: `${origin}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
