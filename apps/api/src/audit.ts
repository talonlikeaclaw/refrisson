import { auditListQuerySchema, auditListResponseSchema } from "@refrisson/shared";
import { and, desc, eq, inArray, notInArray } from "drizzle-orm";
import type { Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { AppDatabase } from "./db/index.js";
import { auditEvents } from "./db/schema.js";

export interface AuditRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
}

function parseMetadata(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value));
    }
  } catch {
    // Invalid metadata is treated as empty data.
  }
  return {};
}

export const AUDIT_RETENTION_LIMIT = 1000;

function pruneAuditEvents(db: AppDatabase, userId: string): void {
  const ids = db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(eq(auditEvents.userId, userId))
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .all()
    .map((row) => row.id);
  if (ids.length <= AUDIT_RETENTION_LIMIT) return;
  db.delete(auditEvents)
    .where(
      and(
        eq(auditEvents.userId, userId),
        notInArray(auditEvents.id, ids.slice(0, AUDIT_RETENTION_LIMIT)),
      ),
    )
    .run();
}

export function registerAuditRoutes(app: Hono, options: AuditRoutesOptions): void {
  app.get("/api/audit-events", async (c) => {
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "Unauthorized" }, 401);

    const parsed = auditListQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid query",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    pruneAuditEvents(options.db, session.user.id);
    const conditions = [eq(auditEvents.userId, session.user.id)];
    if (parsed.data.group === "automatic-proposals") {
      conditions.push(
        inArray(auditEvents.action, [
          "memory.proposal_auto_approval_started",
          "memory.proposal_auto_accepted",
          "note.proposal_auto_approval_started",
          "note.proposal_auto_accepted",
        ]),
      );
    }
    const rows = options.db
      .select()
      .from(auditEvents)
      .where(and(...conditions))
      .orderBy(desc(auditEvents.createdAt))
      .limit(parsed.data.limit)
      .all();

    return c.json(
      auditListResponseSchema.parse({
        events: rows.map((row) => ({
          id: row.id,
          action: row.action,
          targetType: row.targetType,
          targetId: row.targetId,
          metadata: parseMetadata(row.metadataJson),
          createdAt: row.createdAt.toISOString(),
        })),
      }),
      200,
    );
  });
}
