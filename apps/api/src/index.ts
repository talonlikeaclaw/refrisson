import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "0.0.0.0";
const version = process.env.APP_VERSION ?? "0.1.0";
const webRoot = process.env.WEB_DIST ?? path.resolve(currentDir, "../../web/dist");

const app = createApp({ version, webRoot });

serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`Refrisson listening on http://${hostname}:${info.port}`);
});
