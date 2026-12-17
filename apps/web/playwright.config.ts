import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const webDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(webDir, "../..");
const repoId = createHash("sha256").update(repoRoot).digest("hex").slice(0, 8);
const dataDir = path.join(tmpdir(), `refrisson-e2e-${repoId}`);
rmSync(dataDir, { recursive: true, force: true });
mkdirSync(dataDir, { recursive: true });

const port = 3100;
const origin = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e",
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: origin,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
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
