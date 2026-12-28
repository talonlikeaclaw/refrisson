import {
  activityListResponseSchema,
  workspaceApprovalResponseSchema,
  workspaceEntryListResponseSchema,
  workspaceFileResponseSchema,
  workspacePathSchema,
  workspaceSnapshotCreateInputSchema,
  workspaceSnapshotCreateResponseSchema,
  workspaceSnapshotDeleteResponseSchema,
  workspaceSnapshotListResponseSchema,
  workspaceSummaryResponseSchema,
} from "@refrisson/shared";
import type { Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import type { AppAuth } from "./auth.js";
import type { StepUpStore } from "./step-up.js";
import { STEP_UP_COOKIE } from "./step-up.js";
import { WorkspaceError, type WorkspaceErrorCode, type WorkspaceService } from "./workspace.js";

export interface WorkspaceRoutesOptions {
  auth: AppAuth;
  service: WorkspaceService;
  stepUp: StepUpStore;
  trustedOrigins: string[];
}

function hasTrustedOrigin(origin: string | undefined, trustedOrigins: string[]): boolean {
  return origin !== undefined && trustedOrigins.includes(origin);
}

function statusForCode(code: WorkspaceErrorCode): 400 | 403 | 404 | 409 | 410 | 413 | 503 {
  switch (code) {
    case "INVALID_PATH":
    case "UNSAFE_PATH":
    case "IS_DIRECTORY":
    case "NOT_A_FILE":
    case "MODE_NOT_ALLOWED":
      return 400;
    case "NOT_FOUND":
    case "APPROVAL_NOT_FOUND":
      return 404;
    case "FORBIDDEN":
      return 403;
    case "ALREADY_EXISTS":
    case "CONFLICT":
    case "GRANT_LIMIT":
    case "APPROVAL_ALREADY_USED":
    case "APPROVAL_DENIED":
    case "APPROVAL_CANCELLED":
      return 409;
    case "APPROVAL_EXPIRED":
      return 410;
    case "FILE_TOO_LARGE":
    case "QUOTA_EXCEEDED":
    case "SNAPSHOT_LIMIT":
      return 413;
    case "WORKSPACE_UNAVAILABLE":
      return 503;
  }
}

export function registerWorkspaceRoutes(app: Hono, options: WorkspaceRoutesOptions): void {
  const { service, auth, stepUp, trustedOrigins } = options;

  async function requireUserId(c: Context): Promise<string | null> {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    return session?.user.id ?? null;
  }

  function rejectUntrustedOrigin(c: Context): Response | null {
    if (!hasTrustedOrigin(c.req.header("origin"), trustedOrigins)) {
      return c.json({ error: "Invalid origin" }, 403);
    }
    return null;
  }

  function errorResponse(c: Context, error: unknown): Response {
    if (error instanceof WorkspaceError) {
      if (error.code === "APPROVAL_NOT_FOUND") {
        return c.json({ error: error.message, code: error.code }, 404);
      }
      return c.json({ error: error.message, code: error.code }, statusForCode(error.code));
    }
    return c.json({ error: "Workspace request failed" }, 500);
  }

  async function readOptionalJson(c: Context): Promise<{ value: unknown } | { error: Response }> {
    let text: string;
    try {
      text = await c.req.text();
    } catch {
      return { error: c.json({ error: "Invalid JSON body" }, 400) };
    }
    if (text.trim().length === 0) return { value: {} };
    try {
      return { value: JSON.parse(text) };
    } catch {
      return { error: c.json({ error: "Invalid JSON body" }, 400) };
    }
  }

  function approvalId(c: Context): string | null {
    const raw = c.req.param("id")?.trim();
    if (!raw || raw.length > 128) return null;
    return raw;
  }

  app.get("/api/workspace", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    try {
      return c.json(workspaceSummaryResponseSchema.parse(await service.getSummary(userId)));
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/workspace/files", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedPath = workspacePathSchema.optional().safeParse(c.req.query("path") || undefined);
    if (!parsedPath.success) return c.json({ error: "Invalid path" }, 400);
    try {
      const entries = await service.listWorkspace({
        userId,
        mode: "act",
        path: parsedPath.data,
      });
      return c.json(workspaceEntryListResponseSchema.parse({ entries }));
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/workspace/file", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedPath = workspacePathSchema.safeParse(c.req.query("path"));
    if (!parsedPath.success) return c.json({ error: "Invalid path" }, 400);
    try {
      const file = await service.readWorkspaceFile({ userId, mode: "act", path: parsedPath.data });
      return c.json(workspaceFileResponseSchema.parse({ file }));
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/workspace/snapshots", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    try {
      return c.json(
        workspaceSnapshotListResponseSchema.parse({
          snapshots: service.listSnapshots(userId),
        }),
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/workspace/snapshots", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const body = await readOptionalJson(c);
    if ("error" in body) return body.error;
    const parsed = workspaceSnapshotCreateInputSchema.safeParse(body.value);
    if (!parsed.success) return c.json({ error: "Invalid request" }, 400);
    try {
      const snapshot = await service.createSnapshot(
        userId,
        parsed.data.reason ?? "Manual snapshot",
      );
      return c.json(workspaceSnapshotCreateResponseSchema.parse({ snapshot }), 201);
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/workspace/snapshots/:id/restore", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const id = approvalId(c);
    if (!id) return c.json({ error: "Invalid snapshot" }, 400);
    if (!stepUp.consume(userId, getCookie(c, STEP_UP_COOKIE))) {
      return c.json({ error: "Passkey step-up required", code: "STEP_UP_REQUIRED" }, 403);
    }
    try {
      const snapshot = await service.restoreSnapshot(userId, id);
      return c.json(workspaceSnapshotCreateResponseSchema.parse({ snapshot }));
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.delete("/api/workspace/snapshots/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const id = approvalId(c);
    if (!id) return c.json({ error: "Invalid snapshot" }, 400);
    if (!stepUp.consume(userId, getCookie(c, STEP_UP_COOKIE))) {
      return c.json({ error: "Passkey step-up required", code: "STEP_UP_REQUIRED" }, 403);
    }
    try {
      await service.deleteSnapshot(userId, id);
      return c.json(workspaceSnapshotDeleteResponseSchema.parse({ ok: true }));
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/activity", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const limitRaw = c.req.query("limit");
    const limit = limitRaw ? Number(limitRaw) : 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return c.json({ error: "Invalid limit" }, 400);
    }
    try {
      return c.json(
        activityListResponseSchema.parse({ activities: service.listActivity(userId, limit) }),
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/workspace/approvals/:id/approve", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const id = approvalId(c);
    if (!id) return c.json({ error: "Invalid approval" }, 400);
    if (!stepUp.consume(userId, getCookie(c, STEP_UP_COOKIE))) {
      return c.json({ error: "Passkey step-up required", code: "STEP_UP_REQUIRED" }, 403);
    }
    try {
      const approval = await service.approveApproval(userId, id);
      return c.json(workspaceApprovalResponseSchema.parse({ approval }));
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/workspace/approvals/:id/deny", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const id = approvalId(c);
    if (!id) return c.json({ error: "Invalid approval" }, 400);
    try {
      const approval = await service.denyApproval(userId, id);
      return c.json(workspaceApprovalResponseSchema.parse({ approval }));
    } catch (error) {
      return errorResponse(c, error);
    }
  });
}
