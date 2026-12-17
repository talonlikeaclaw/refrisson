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
} from "./config.js";
import { openAppDatabase } from "./db/index.js";
import { ensureVaultRoot } from "./vault.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "0.0.0.0";
const version = process.env.APP_VERSION ?? "0.1.0";
const webRoot = process.env.WEB_DIST ?? path.resolve(currentDir, "../../web/dist");
const data = loadDataConfig();
const authConfig = loadAuthConfig();
const credentialConfig = loadCredentialConfig();
const searchConfig = loadSearchConfig();

const database = openAppDatabase({ databasePath: data.databasePath });
await ensureVaultRoot(data.vaultRoot);
const auth = createAuth({
  db: database.db,
  config: authConfig,
  vaultRoot: data.vaultRoot,
});

const app = createApp({
  version,
  webRoot,
  auth,
  setup: {
    db: database.db,
    config: authConfig,
    trustedOrigins: authConfig.trustedOrigins,
  },
  credentials: {
    db: database.db,
    config: credentialConfig,
    trustedOrigins: authConfig.trustedOrigins,
  },
  conversations: {
    db: database.db,
    credentialConfig,
    searchConfig,
    vaultRoot: data.vaultRoot,
    trustedOrigins: authConfig.trustedOrigins,
  },
  memories: {
    db: database.db,
    vaultRoot: data.vaultRoot,
    trustedOrigins: authConfig.trustedOrigins,
  },
});

const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`Refrisson listening on http://${hostname}:${info.port}`);
  console.log(`SQLite: ${data.databasePath}`);
});

function shutdown(): void {
  server.close();
  database.close();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
