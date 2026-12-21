import { readFile } from "node:fs/promises";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import {
  APP_NAME,
  buildDemoChatEvents,
  demoChatRequestSchema,
  healthResponseSchema,
  versionResponseSchema,
} from "@refrisson/shared";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { type AuditRoutesOptions, registerAuditRoutes } from "./audit.js";
import type { AppAuth } from "./auth.js";
import { type ConversationRoutesOptions, registerConversationRoutes } from "./conversations.js";
import { type CredentialRoutesOptions, registerCredentialRoutes } from "./credentials.js";
import { type ExportRoutesOptions, registerExportRoutes } from "./export.js";
import { type MemoryRoutesOptions, registerMemoryRoutes } from "./memory.js";
import { type NoteRoutesOptions, registerNoteRoutes } from "./notes.js";
import { registerSetupRoutes, type SetupRoutesOptions } from "./setup.js";

export interface AppOptions {
  version: string;
  appName?: string;
  webRoot?: string;
  demoStreamDelayMs?: number;
  enableDemo?: boolean;
  auth?: AppAuth;
  setup?: Omit<SetupRoutesOptions, "auth">;
  credentials?: Omit<CredentialRoutesOptions, "auth">;
  conversations?: Omit<ConversationRoutesOptions, "auth">;
  memories?: Omit<MemoryRoutesOptions, "auth">;
  notes?: Omit<NoteRoutesOptions, "auth">;
  audit?: Omit<AuditRoutesOptions, "auth">;
  exports?: Omit<ExportRoutesOptions, "auth">;
}

const REQUEST_BODY_LIMIT_BYTES = 512 * 1024;
const IMPORT_BODY_LIMIT_BYTES = 16 * 1024 * 1024;
const IMPORT_PATHS = new Set(["/api/memories/import", "/api/account/import"]);

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "img-src 'self' data:",
  "font-src 'self'",
  // Hashes cover the two static style blocks injected by vendored liquid-glass components.
  "style-src 'self' 'sha256-WP7qEDPMIxTkvrE6rPwrTgl5mDVytHOdUGrtSUVS6iA=' 'sha256-tSfLFUgbugM56wcI0Q179TgasVn8qhZfMU/alr+XZ9g='",
  "script-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
].join("; ");

export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  const enableDemo = options.enableDemo ?? false;

  app.use("*", async (c, next) => {
    c.header("Content-Security-Policy", CONTENT_SECURITY_POLICY);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (c.req.path.startsWith("/api/")) {
      c.header("Cache-Control", "no-store");
    }
    await next();
  });

  const onBodyTooLarge = (c: Context) =>
    c.json({ error: "Request body is too large", code: "BODY_TOO_LARGE" }, 413);
  const defaultBodyLimit = bodyLimit({
    maxSize: REQUEST_BODY_LIMIT_BYTES,
    onError: onBodyTooLarge,
  });
  const importBodyLimit = bodyLimit({ maxSize: IMPORT_BODY_LIMIT_BYTES, onError: onBodyTooLarge });
  app.use("/api/*", async (c, next) => {
    if (c.req.method === "POST" && IMPORT_PATHS.has(c.req.path)) {
      return importBodyLimit(c, next);
    }
    return defaultBodyLimit(c, next);
  });

  app.get("/api/health", (c) => {
    return c.json(healthResponseSchema.parse({ status: "ok", service: "refrisson-api" }));
  });

  app.get("/api/version", (c) => {
    return c.json(
      versionResponseSchema.parse({
        name: options.appName ?? APP_NAME,
        version: options.version,
      }),
    );
  });

  if (enableDemo) {
    app.post("/api/demo/chat", async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: "Invalid JSON body" }, 400);
      }

      const parsed = demoChatRequestSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          {
            error: "Invalid request",
            issues: parsed.error.issues.map((issue) => issue.message),
          },
          400,
        );
      }

      const delayMs = options.demoStreamDelayMs ?? 35;
      return streamSSE(c, async (stream) => {
        let aborted = false;
        stream.onAbort(() => {
          aborted = true;
        });

        for (const event of buildDemoChatEvents(parsed.data)) {
          if (aborted) return;
          if (delayMs > 0) {
            await stream.sleep(delayMs);
          }
          if (aborted) return;
          await stream.writeSSE({
            event: event.type,
            data: JSON.stringify(event),
          });
        }
      });
    });
  }

  if (options.auth) {
    const auth = options.auth;
    app.all("/api/auth/*", (c) => auth.handler(c.req.raw));
  }

  if (options.setup) {
    if (!options.auth) {
      throw new Error("Setup routes require auth");
    }
    registerSetupRoutes(app, { ...options.setup, auth: options.auth });
  }

  if (options.credentials) {
    if (!options.auth) {
      throw new Error("Credential routes require auth");
    }
    registerCredentialRoutes(app, { ...options.credentials, auth: options.auth });
  }

  if (options.conversations) {
    if (!options.auth) {
      throw new Error("Conversation routes require auth");
    }
    registerConversationRoutes(app, { ...options.conversations, auth: options.auth });
  }

  if (options.memories) {
    if (!options.auth) {
      throw new Error("Memory routes require auth");
    }
    registerMemoryRoutes(app, { ...options.memories, auth: options.auth });
  }

  if (options.notes) {
    if (!options.auth) {
      throw new Error("Note routes require auth");
    }
    registerNoteRoutes(app, { ...options.notes, auth: options.auth });
  }

  if (options.audit) {
    if (!options.auth) {
      throw new Error("Audit routes require auth");
    }
    registerAuditRoutes(app, { ...options.audit, auth: options.auth });
  }

  if (options.exports) {
    if (!options.auth) {
      throw new Error("Export routes require auth");
    }
    registerExportRoutes(app, { ...options.exports, auth: options.auth });
  }

  app.all("/api/*", (c) => {
    return c.json({ error: "Not found" }, 404);
  });

  if (options.webRoot) {
    const webRoot = options.webRoot;
    app.use("*", async (c, next) => {
      if (c.req.method !== "GET" && c.req.method !== "HEAD") {
        return next();
      }
      return serveStatic({ root: webRoot })(c, next);
    });

    app.get("*", async (c) => {
      return c.html(await readFile(path.join(webRoot, "index.html"), "utf8"));
    });
  }

  return app;
}
