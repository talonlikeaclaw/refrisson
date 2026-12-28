import { chmodSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createAuth } from "./auth.js";
import {
  loadAuthConfig,
  loadCredentialConfig,
  loadDataConfig,
  loadSearchConfig,
  loadUsageConfig,
} from "./config.js";
import { recoverInterruptedTurns } from "./conversations.js";
import { openAppDatabase } from "./db/index.js";
import { HttpProviderCatalog } from "./provider-catalog.js";
import { createStepUpStore } from "./step-up.js";
import { createTurnRegistry } from "./turns.js";
import { ensureVaultRoot } from "./vault.js";
import { createWorkspaceService } from "./workspace.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "0.0.0.0";
const version = process.env.APP_VERSION ?? "0.1.0-rc.2";
const webRoot = process.env.WEB_DIST ?? path.resolve(currentDir, "../../web/dist");
const data = loadDataConfig();
const authConfig = loadAuthConfig();
const credentialConfig = loadCredentialConfig();
const searchConfig = loadSearchConfig();
const usageConfig = loadUsageConfig();

mkdirSync(data.dataDir, { recursive: true, mode: 0o700 });
chmodSync(data.dataDir, 0o700);
const database = openAppDatabase({ databasePath: data.databasePath });
recoverInterruptedTurns(database.db);
await ensureVaultRoot(data.vaultRoot);
const turns = createTurnRegistry();
const providerCatalog = new HttpProviderCatalog();
const stepUp = createStepUpStore();
const auth = createAuth({
  db: database.db,
  config: authConfig,
  vaultRoot: data.vaultRoot,
  stepUp,
});
const workspace = createWorkspaceService({ db: database.db, dataConfig: data });

const app = createApp({
  version,
  appName: authConfig.appName,
  enableDemo: process.env.NODE_ENV !== "production" || process.env.ENABLE_DEMO === "true",
  webRoot,
  auth,
  setup: {
    db: database.db,
    config: authConfig,
    trustedOrigins: authConfig.trustedOrigins,
  },
  settings: {
    db: database.db,
    credentialConfig,
    catalog: providerCatalog,
    trustedOrigins: authConfig.trustedOrigins,
  },
  credentials: {
    db: database.db,
    config: credentialConfig,
    trustedOrigins: authConfig.trustedOrigins,
  },
  models: {
    db: database.db,
    config: credentialConfig,
    catalog: providerCatalog,
  },
  modelChecks: {
    db: database.db,
    credentialConfig,
    usageConfig,
    catalog: providerCatalog,
    vaultRoot: data.vaultRoot,
    trustedOrigins: authConfig.trustedOrigins,
  },
  conversations: {
    db: database.db,
    credentialConfig,
    usageConfig,
    catalog: providerCatalog,
    searchConfig,
    vaultRoot: data.vaultRoot,
    workspace,
    trustedOrigins: authConfig.trustedOrigins,
    turns,
  },
  memories: {
    db: database.db,
    vaultRoot: data.vaultRoot,
    trustedOrigins: authConfig.trustedOrigins,
  },
  notes: {
    db: database.db,
    credentialConfig,
    usageConfig,
    catalog: providerCatalog,
    vaultRoot: data.vaultRoot,
    trustedOrigins: authConfig.trustedOrigins,
  },
  audit: {
    db: database.db,
  },
  exports: {
    db: database.db,
    vaultRoot: data.vaultRoot,
    workspace,
    trustedOrigins: authConfig.trustedOrigins,
  },
  usage: {
    db: database.db,
    config: usageConfig,
  },
  workspace: {
    service: workspace,
    stepUp,
    trustedOrigins: authConfig.trustedOrigins,
  },
});

const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`Refrisson listening on http://${hostname}:${info.port}`);
  console.log(`SQLite: ${data.databasePath}`);
});

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  const serverClosed = Promise.withResolvers<void>();
  const timeout = Promise.withResolvers<void>();
  const timer = setTimeout(() => timeout.resolve(), 3000);
  server.close(() => serverClosed.resolve());
  await turns.abortAll();
  await Promise.race([serverClosed.promise, timeout.promise]);
  clearTimeout(timer);
  database.close();
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void shutdown().finally(() => process.exit(0));
  });
}
