import { link, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import {
  accountExportSchema,
  accountImportResponseSchema,
  activityListResponseSchema,
  isToolAllowedInMode,
  type WorkspaceApproval,
  workspaceSummaryResponseSchema,
} from "@refrisson/shared";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { activityEvents, auditEvents, workspaceAccounts, workspaceApprovals } from "./db/schema.js";
import {
  apiRequest,
  cleanupHarnesses,
  createHarness,
  createTwoAccountFixture,
  type Harness,
  registerTestAccount,
  requestAs,
  stepUpWithPasskey,
} from "./test/support.js";
import { WorkspaceError } from "./workspace.js";
import { createWorkspaceTools } from "./workspace-tools.js";

afterEach(async () => {
  await cleanupHarnesses();
});

function captureApproval() {
  const { promise, resolve } = Promise.withResolvers<WorkspaceApproval>();
  return {
    approval: promise,
    onApproval: (approval: WorkspaceApproval) => resolve(approval),
  };
}

async function executeTool(
  tool: ToolDefinition | undefined,
  id: string,
  params: Record<string, unknown>,
) {
  if (!tool) throw new Error("Tool not found");
  return tool.execute(id, params as never, undefined, undefined, {} as never);
}

function turnContext(
  harness: Harness,
  userId: string,
  overrides: {
    conversationId?: string;
    assistantMessageId?: string;
    mode?: "plan" | "act" | "chat" | "private";
    approvals?: WorkspaceApproval[];
  } = {},
) {
  const approvals = overrides.approvals ?? [];
  return {
    mode: overrides.mode ?? "act",
    conversationId: overrides.conversationId ?? "conversation-1",
    assistantMessageId: overrides.assistantMessageId ?? "assistant-1",
    onApproval: (approval: WorkspaceApproval) => {
      approvals.push(approval);
      void Promise.resolve()
        .then(() => harness.workspace.approveApproval(userId, approval.id))
        .catch(() => undefined);
    },
  };
}

async function writeAuto(
  harness: Harness,
  userId: string,
  relativePath: string,
  content: string,
  options: {
    conversationId?: string;
    assistantMessageId?: string;
    approvals?: WorkspaceApproval[];
  } = {},
) {
  const approvals = options.approvals ?? [];
  const result = await harness.workspace.writeWorkspaceFile({
    userId,
    path: relativePath,
    content,
    context: turnContext(harness, userId, { ...options, approvals }),
  });
  return { result, approvals };
}

async function deleteAuto(
  harness: Harness,
  userId: string,
  relativePath: string,
  options: { conversationId?: string; assistantMessageId?: string } = {},
) {
  const approvals: WorkspaceApproval[] = [];
  await harness.workspace.deleteWorkspaceFile({
    userId,
    path: relativePath,
    context: turnContext(harness, userId, { ...options, approvals }),
  });
  return approvals;
}

describe("workspace isolation and file tools", () => {
  it("allocates persisted unique UID/GID/project IDs in range and never reuses retired IDs", async () => {
    const fixture = await createTwoAccountFixture();
    const { harness, owner, other } = fixture;
    const ownerResponse = await requestAs(harness.app, owner, "/api/workspace");
    expect(ownerResponse.status).toBe(200);
    const ownerSummary = workspaceSummaryResponseSchema.parse(await ownerResponse.json());
    const otherSummary = workspaceSummaryResponseSchema.parse(
      await (await requestAs(harness.app, other, "/api/workspace")).json(),
    );
    for (const summary of [ownerSummary, otherSummary]) {
      expect(summary.account.state).toBe("active");
      for (const value of [summary.account.uid, summary.account.gid, summary.account.projectId]) {
        expect(value).toBeGreaterThanOrEqual(200_000);
        expect(value).toBeLessThanOrEqual(599_999);
        expect(value).not.toBe(1000);
      }
    }
    expect(ownerSummary.account.uid).not.toBe(otherSummary.account.uid);
    expect(ownerSummary.account.projectId).not.toBe(otherSummary.account.projectId);

    await harness.workspace.retireAccount(owner.id);
    const retired = harness.db.db
      .select()
      .from(workspaceAccounts)
      .where(eq(workspaceAccounts.accountId, owner.id))
      .get();
    expect(retired?.state).toBe("retired");
    const replacement = await registerTestAccount(harness, {
      email: "replacement@example.test",
      name: "Replacement",
    });
    const replacementSummary = workspaceSummaryResponseSchema.parse(
      await (await requestAs(harness.app, replacement, "/api/workspace")).json(),
    );
    expect(replacementSummary.account.uid).not.toBe(ownerSummary.account.uid);
    expect(replacementSummary.account.projectId).not.toBe(ownerSummary.account.projectId);
  });

  it("rejects invalid or colliding account mappings", async () => {
    const harness = await createHarness();
    const account = await registerTestAccount(harness, {
      email: "mapping@example.test",
      name: "Mapping",
    });
    const summary = workspaceSummaryResponseSchema.parse(
      await (await requestAs(harness.app, account, "/api/workspace")).json(),
    );
    harness.db.db
      .update(workspaceAccounts)
      .set({ uid: 1000 })
      .where(eq(workspaceAccounts.accountId, account.id))
      .run();
    const invalid = await requestAs(harness.app, account, "/api/workspace");
    expect(invalid.status).toBe(503);
    expect(await invalid.json()).toMatchObject({ code: "WORKSPACE_UNAVAILABLE" });

    harness.db.db
      .update(workspaceAccounts)
      .set({ uid: summary.account.uid })
      .where(eq(workspaceAccounts.accountId, account.id))
      .run();
    const second = await registerTestAccount(harness, {
      email: "collision@example.test",
      name: "Collision",
    });
    await requestAs(harness.app, second, "/api/workspace");
    expect(() =>
      harness.db.db
        .update(workspaceAccounts)
        .set({ uid: summary.account.uid })
        .where(eq(workspaceAccounts.accountId, second.id))
        .run(),
    ).toThrow(/UNIQUE/i);
  });

  it("enforces path safety, hardlink/symlink rejection, mode boundaries, and tool allowlists", async () => {
    const harness = await createHarness();
    const account = await registerTestAccount(harness, {
      email: "paths@example.test",
      name: "Paths",
    });
    await requestAs(harness.app, account, "/api/workspace");
    const accountDirectory = await harness.workspace.accountDirectory(account.id);
    const { result, approvals } = await writeAuto(harness, account.id, "hello.txt", "hello world");
    expect(result).toMatchObject({ path: "hello.txt", created: true, bytes: 11 });
    expect(approvals[0]?.kind).toBe("grant");

    expect(isToolAllowedInMode("chat", "workspace_list")).toBe(false);
    expect(isToolAllowedInMode("plan", "workspace_list")).toBe(true);
    expect(isToolAllowedInMode("plan", "workspace_read")).toBe(true);
    expect(isToolAllowedInMode("plan", "workspace_write")).toBe(false);
    expect(isToolAllowedInMode("act", "workspace_write")).toBe(true);

    const planFile = await harness.workspace.readWorkspaceFile({
      userId: account.id,
      mode: "plan",
      path: "hello.txt",
    });
    expect(planFile.content).toBe("hello world");
    await expect(
      harness.workspace.writeWorkspaceFile({
        userId: account.id,
        path: "plan.txt",
        content: "no",
        context: turnContext(harness, account.id, { mode: "plan" }),
      }),
    ).rejects.toMatchObject({ code: "MODE_NOT_ALLOWED" });

    for (const badPath of [
      "../escape",
      "/etc/passwd",
      "a/../b",
      ".",
      "a//b",
      "a\\b",
      "bad\0name",
    ]) {
      await expect(
        harness.workspace.readWorkspaceFile({ userId: account.id, mode: "plan", path: badPath }),
      ).rejects.toMatchObject({ code: "INVALID_PATH" });
      await expect(
        harness.workspace.writeWorkspaceFile({
          userId: account.id,
          path: badPath,
          content: "x",
          context: turnContext(harness, account.id),
        }),
      ).rejects.toMatchObject({ code: "INVALID_PATH" });
    }

    const planTools = createWorkspaceTools({
      service: harness.workspace,
      userId: account.id,
      conversationId: "plan-conversation",
      assistantMessageId: "plan-message",
      mode: "plan",
    });
    planTools.setApprovalEmitter((approval) => {
      void harness.workspace.approveApproval(account.id, approval.id).catch(() => undefined);
    });
    const toolByName = new Map(planTools.tools.map((tool) => [tool.name, tool]));
    const listResult = await executeTool(toolByName.get("workspace_list"), "call-1", {});
    expect(listResult.isError).toBe(false);
    const readResult = await executeTool(toolByName.get("workspace_read"), "call-2", {
      path: "hello.txt",
    });
    expect(readResult.isError).toBe(false);
    const planWriteResult = await executeTool(toolByName.get("workspace_write"), "call-3", {
      path: "blocked.txt",
      content: "blocked",
    });
    expect(planWriteResult.isError).toBe(true);
    await expect(readFile(path.join(accountDirectory, "blocked.txt"))).rejects.toMatchObject({
      code: "ENOENT",
    });

    await symlink("/etc/passwd", path.join(accountDirectory, "escape-link"));
    await expect(
      harness.workspace.readWorkspaceFile({
        userId: account.id,
        mode: "plan",
        path: "escape-link",
      }),
    ).rejects.toMatchObject({ code: "UNSAFE_PATH" });
    await expect(
      harness.workspace.listWorkspace({ userId: account.id, mode: "plan" }),
    ).rejects.toMatchObject({ code: "UNSAFE_PATH" });

    await writeFile(path.join(accountDirectory, "hard-source.txt"), "hard", { mode: 0o600 });
    await link(
      path.join(accountDirectory, "hello.txt"),
      path.join(accountDirectory, "hard-link.txt"),
    );
    await expect(
      harness.workspace.readWorkspaceFile({
        userId: account.id,
        mode: "plan",
        path: "hard-link.txt",
      }),
    ).rejects.toMatchObject({ code: "UNSAFE_PATH" });
    await expect(
      harness.workspace.deleteWorkspaceFile({
        userId: account.id,
        path: "hard-link.txt",
        context: turnContext(harness, account.id),
      }),
    ).rejects.toMatchObject({ code: "UNSAFE_PATH" });
  });
});

describe("workspace approvals, grants, quotas, and snapshots", () => {
  it("bounds per-turn grants, covers new and same-turn files, and requires per-action approval for existing files", async () => {
    const harness = await createHarness({
      workspaceLimits: { grantMaxOperations: 2, grantMaxBytes: 20 },
    });
    const account = await registerTestAccount(harness, {
      email: "grants@example.test",
      name: "Grants",
    });
    const approvals: WorkspaceApproval[] = [];
    const first = await writeAuto(harness, account.id, "first.txt", "12345", { approvals });
    expect(first.result.created).toBe(true);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ kind: "grant", action: "turn_grant" });
    const approvedRow = harness.db.db
      .select()
      .from(workspaceApprovals)
      .where(eq(workspaceApprovals.id, approvals[0]?.id ?? ""))
      .get();
    expect(approvedRow?.status).toBe("used");

    const rewritten = await writeAuto(harness, account.id, "first.txt", "123456", { approvals });
    expect(rewritten.result.created).toBe(false);
    expect(approvals).toHaveLength(1);

    await expect(
      writeAuto(harness, account.id, "second.txt", "1234567890", { approvals }),
    ).rejects.toMatchObject({ code: "GRANT_LIMIT" });

    await harness.workspace.revokeTurnGrants(account.id, "conversation-1", "assistant-1");
    const actionApprovals: WorkspaceApproval[] = [];
    const overwrite = await writeAuto(harness, account.id, "first.txt", "replaced", {
      conversationId: "conversation-2",
      assistantMessageId: "assistant-2",
      approvals: actionApprovals,
    });
    expect(overwrite.result.created).toBe(false);
    const action = actionApprovals.find((approval) => approval.kind === "action");
    expect(action).toMatchObject({ action: "overwrite", targets: ["first.txt"] });
    const snapshots = harness.workspace.listSnapshots(account.id);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.reason).toContain("Before overwriting first.txt");
    await expect(
      harness.workspace.approveApproval(account.id, action?.id ?? ""),
    ).rejects.toMatchObject({ code: "APPROVAL_ALREADY_USED" });
  });

  it("rejects expired approvals, digest mismatches, oversized writes, and quota overflow", async () => {
    const harness = await createHarness({
      workspaceLimits: {
        approvalTtlMs: 60_000,
        grantTtlMs: 120_000,
        fileMaxBytes: 8,
        quotaBytes: 10,
      },
    });
    const account = await registerTestAccount(harness, {
      email: "limits@example.test",
      name: "Limits",
    });
    await requestAs(harness.app, account, "/api/workspace");
    await expect(writeAuto(harness, account.id, "huge.txt", "123456789")).rejects.toMatchObject({
      code: "FILE_TOO_LARGE",
    });
    const saved = await writeAuto(harness, account.id, "saved.txt", "12345678");
    expect(saved.result.bytes).toBe(8);
    await expect(writeAuto(harness, account.id, "overflow.txt", "123")).rejects.toMatchObject({
      code: "QUOTA_EXCEEDED",
    });

    const expiredGate = captureApproval();
    const expiredWrite = harness.workspace.writeWorkspaceFile({
      userId: account.id,
      path: "expired.txt",
      content: "x",
      context: {
        mode: "act",
        conversationId: "expired-conversation",
        assistantMessageId: "expired-message",
        onApproval: expiredGate.onApproval,
      },
    });
    const expiredApproval = await expiredGate.approval;
    harness.clock.now = new Date(harness.clock.now.getTime() + 120_000);
    await expect(expiredWrite).rejects.toMatchObject({ code: "APPROVAL_EXPIRED" });
    const expiredRow = harness.db.db
      .select()
      .from(workspaceApprovals)
      .where(eq(workspaceApprovals.id, expiredApproval.id))
      .get();
    expect(expiredRow?.status).toBe("expired");

    const mismatchGate = captureApproval();
    const mismatchWrite = harness.workspace.writeWorkspaceFile({
      userId: account.id,
      path: "saved.txt",
      content: "new",
      context: {
        mode: "act",
        conversationId: "mismatch-conversation",
        assistantMessageId: "mismatch-message",
        onApproval: mismatchGate.onApproval,
      },
    });
    const mismatchApproval = await mismatchGate.approval;
    const accountDirectory = await harness.workspace.accountDirectory(account.id);
    await writeFile(path.join(accountDirectory, "saved.txt"), "changed", { mode: 0o600 });
    await harness.workspace.approveApproval(account.id, mismatchApproval.id);
    await expect(mismatchWrite).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await readFile(path.join(accountDirectory, "saved.txt"), "utf8")).toBe("changed");
  });

  it("requires step-up for approvals, supports deny, rejects cross-account access, and records activity without content", async () => {
    const fixture = await createTwoAccountFixture();
    const { harness, owner, other } = fixture;
    await requestAs(harness.app, owner, "/api/workspace");
    await requestAs(harness.app, other, "/api/workspace");

    const approvalGate = captureApproval();
    const secret = "SUPER-SECRET-WORKSPACE-CONTENT";
    const pendingWrite = harness.workspace.writeWorkspaceFile({
      userId: owner.id,
      path: "secret.txt",
      content: secret,
      context: {
        mode: "act",
        conversationId: "conversation-approval",
        assistantMessageId: "message-approval",
        onApproval: approvalGate.onApproval,
      },
    });
    const approval = await approvalGate.approval;
    expect(approval.kind).toBe("grant");

    const noStepUp = await requestAs(
      harness.app,
      owner,
      `/api/workspace/approvals/${approval?.id ?? ""}/approve`,
      { method: "POST", body: {} },
    );
    expect(noStepUp.status).toBe(403);
    expect(await noStepUp.json()).toMatchObject({ code: "STEP_UP_REQUIRED" });

    await stepUpWithPasskey(harness, other);
    const crossAccountApprove = await requestAs(
      harness.app,
      other,
      `/api/workspace/approvals/${approval?.id ?? ""}/approve`,
      { method: "POST", body: {} },
    );
    expect(crossAccountApprove.status).toBe(403);

    await stepUpWithPasskey(harness, owner);
    const approved = await requestAs(
      harness.app,
      owner,
      `/api/workspace/approvals/${approval?.id ?? ""}/approve`,
      { method: "POST", body: {} },
    );
    expect(approved.status).toBe(200);
    await pendingWrite;

    await stepUpWithPasskey(harness, owner);
    const replay = await requestAs(
      harness.app,
      owner,
      `/api/workspace/approvals/${approval?.id ?? ""}/approve`,
      { method: "POST", body: {} },
    );
    expect(replay.status).toBe(409);
    expect(await replay.json()).toMatchObject({ code: "APPROVAL_ALREADY_USED" });

    const deniedGate = captureApproval();
    const deniedWrite = harness.workspace.writeWorkspaceFile({
      userId: owner.id,
      path: "denied.txt",
      content: "denied content",
      context: {
        mode: "act",
        conversationId: "conversation-denied",
        assistantMessageId: "message-denied",
        onApproval: deniedGate.onApproval,
      },
    });
    const deniedApproval = await deniedGate.approval;
    const denied = await requestAs(
      harness.app,
      other,
      `/api/workspace/approvals/${deniedApproval.id}/deny`,
      { method: "POST", body: {} },
    );
    expect(denied.status).toBe(403);
    const deniedByOwner = await requestAs(
      harness.app,
      owner,
      `/api/workspace/approvals/${deniedApproval.id}/deny`,
      { method: "POST", body: {} },
    );
    expect(deniedByOwner.status).toBe(200);
    await expect(deniedWrite).rejects.toMatchObject({ code: "APPROVAL_DENIED" });

    const activityResponse = await requestAs(harness.app, owner, "/api/activity");
    expect(activityResponse.status).toBe(200);
    const activityRaw = await activityResponse.text();
    expect(activityRaw).not.toContain(secret);
    const activities = activityListResponseSchema.parse(JSON.parse(activityRaw)).activities;
    expect(activities.some((item) => item.action === "workspace.create")).toBe(true);
    expect(activities.some((item) => item.action === "workspace.approval.denied")).toBe(true);
    const otherActivity = await requestAs(harness.app, other, "/api/activity");
    expect(await otherActivity.text()).not.toContain("secret.txt");

    const audits = harness.db.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.userId, owner.id))
      .all();
    expect(audits.some((event) => event.action === "workspace.file_created")).toBe(true);
    expect(audits.some((event) => event.action === "workspace.approval_denied")).toBe(true);
    expect(JSON.stringify(audits)).not.toContain(secret);
    const activityRows = harness.db.db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.userId, owner.id))
      .all();
    expect(JSON.stringify(activityRows)).not.toContain(secret);
  });

  it("rejects destructive snapshots at the cap and restores snapshots only for the owner with step-up", async () => {
    const fixture = await createTwoAccountFixture();
    const { harness, owner, other } = fixture;
    await requestAs(harness.app, owner, "/api/workspace");
    await writeAuto(harness, owner.id, "a.txt", "alpha", {
      conversationId: "seed",
      assistantMessageId: "seed-message",
    });
    const created = await requestAs(harness.app, owner, "/api/workspace/snapshots", {
      method: "POST",
      body: { reason: "baseline" },
    });
    expect(created.status).toBe(201);
    const baseline = (await created.json()) as { snapshot: { id: string } };
    await writeAuto(harness, owner.id, "b.txt", "beta", {
      conversationId: "mutate",
      assistantMessageId: "mutate-message",
    });
    await deleteAuto(harness, owner.id, "a.txt", {
      conversationId: "delete",
      assistantMessageId: "delete-message",
    });

    const noStepUp = await requestAs(
      harness.app,
      owner,
      `/api/workspace/snapshots/${baseline.snapshot.id}/restore`,
      { method: "POST", body: {} },
    );
    expect(noStepUp.status).toBe(403);
    expect(await noStepUp.json()).toMatchObject({ code: "STEP_UP_REQUIRED" });

    await stepUpWithPasskey(harness, other);
    const crossAccount = await requestAs(
      harness.app,
      other,
      `/api/workspace/snapshots/${baseline.snapshot.id}/restore`,
      { method: "POST", body: {} },
    );
    expect(crossAccount.status).toBe(403);
    const crossAccountDelete = await requestAs(
      harness.app,
      other,
      `/api/workspace/snapshots/${baseline.snapshot.id}`,
      { method: "DELETE" },
    );
    expect(crossAccountDelete.status).toBe(403);

    await stepUpWithPasskey(harness, owner);
    const restored = await requestAs(
      harness.app,
      owner,
      `/api/workspace/snapshots/${baseline.snapshot.id}/restore`,
      { method: "POST", body: {} },
    );
    expect(restored.status).toBe(200);
    const summary = workspaceSummaryResponseSchema.parse(
      await (await requestAs(harness.app, owner, "/api/workspace")).json(),
    );
    expect(
      summary.entries.filter((entry) => entry.kind === "file").map((entry) => entry.path),
    ).toEqual(["a.txt"]);
    expect(
      (
        await harness.workspace.readWorkspaceFile({
          userId: owner.id,
          mode: "plan",
          path: "a.txt",
        })
      ).content,
    ).toBe("alpha");

    const capped = await createHarness({ workspaceLimits: { snapshotMaxCount: 1 } });
    const cappedAccount = await registerTestAccount(capped, {
      email: "capped@example.test",
      name: "Capped",
    });
    await writeAuto(capped, cappedAccount.id, "keep.txt", "keep");
    const snapshotResponse = await requestAs(
      capped.app,
      cappedAccount,
      "/api/workspace/snapshots",
      {
        method: "POST",
        body: { reason: "only one" },
      },
    );
    expect(snapshotResponse.status).toBe(201);
    const cappedSnapshot = (await snapshotResponse.json()) as { snapshot: { id: string } };
    await expect(
      writeAuto(capped, cappedAccount.id, "keep.txt", "overwrite", {
        conversationId: "cap-overwrite",
        assistantMessageId: "cap-message",
      }),
    ).rejects.toMatchObject({ code: "SNAPSHOT_LIMIT" });
    expect(
      (
        await capped.workspace.readWorkspaceFile({
          userId: cappedAccount.id,
          mode: "plan",
          path: "keep.txt",
        })
      ).content,
    ).toBe("keep");

    const deleteWithoutStepUp = await requestAs(
      capped.app,
      cappedAccount,
      `/api/workspace/snapshots/${cappedSnapshot.snapshot.id}`,
      { method: "DELETE" },
    );
    expect(deleteWithoutStepUp.status).toBe(403);
    expect(await deleteWithoutStepUp.json()).toMatchObject({ code: "STEP_UP_REQUIRED" });

    await stepUpWithPasskey(capped, cappedAccount);
    const deletedSnapshot = await requestAs(
      capped.app,
      cappedAccount,
      `/api/workspace/snapshots/${cappedSnapshot.snapshot.id}`,
      { method: "DELETE" },
    );
    expect(deletedSnapshot.status).toBe(200);
    expect(await deletedSnapshot.json()).toEqual({ ok: true });
    const listAfterDelete = await requestAs(capped.app, cappedAccount, "/api/workspace/snapshots");
    expect((await listAfterDelete.json()) as { snapshots: unknown[] }).toEqual({ snapshots: [] });
    const replacement = await requestAs(capped.app, cappedAccount, "/api/workspace/snapshots", {
      method: "POST",
      body: { reason: "replacement" },
    });
    expect(replacement.status).toBe(201);
    const deleteActivity = await requestAs(capped.app, cappedAccount, "/api/activity");
    expect(await deleteActivity.text()).toContain("workspace.snapshot.deleted");

    const deployment = await createHarness({ workspaceRequireMountMarker: true });
    const deploymentAccount = await registerTestAccount(deployment, {
      email: "deploy@example.test",
      name: "Deploy",
    });
    expect((await requestAs(deployment.app, deploymentAccount, "/api/workspace")).status).toBe(503);
    await mkdir(deployment.workspaceRoot, { recursive: true, mode: 0o700 });
    await writeFile(path.join(deployment.workspaceRoot, ".refrisson-workspace"), "", {
      mode: 0o644,
    });
    const nonXfs = await requestAs(deployment.app, deploymentAccount, "/api/workspace");
    expect(nonXfs.status).toBe(503);
    expect(await nonXfs.json()).toMatchObject({ code: "WORKSPACE_UNAVAILABLE" });
  });

  it("supports move and delete with fresh approvals and tool executions", async () => {
    const harness = await createHarness();
    const account = await registerTestAccount(harness, {
      email: "tools@example.test",
      name: "Tools",
    });
    await requestAs(harness.app, account, "/api/workspace");
    const tools = createWorkspaceTools({
      service: harness.workspace,
      userId: account.id,
      conversationId: "tools-conversation",
      assistantMessageId: "tools-message",
      mode: "act",
    });
    tools.setApprovalEmitter((approval) => {
      void Promise.resolve()
        .then(() => harness.workspace.approveApproval(account.id, approval.id))
        .catch(() => undefined);
    });
    const byName = new Map(tools.tools.map((tool) => [tool.name, tool]));
    const created = await executeTool(byName.get("workspace_create"), "create-1", {
      path: "notes/todo.txt",
      content: "todo",
    });
    expect(created.isError).toBe(false);
    const rewritten = await executeTool(byName.get("workspace_write"), "write-1", {
      path: "notes/todo.txt",
      content: "todo updated",
    });
    expect(rewritten.isError).toBe(false);
    const moved = await executeTool(byName.get("workspace_move"), "move-1", {
      from: "notes/todo.txt",
      to: "archive/todo.txt",
    });
    expect(moved.isError).toBe(false);
    const deleted = await executeTool(byName.get("workspace_delete"), "delete-1", {
      path: "archive/todo.txt",
    });
    expect(deleted.isError).toBe(false);
    const list = await executeTool(byName.get("workspace_list"), "list-1", {});
    expect(list.content[0]).toMatchObject({ type: "text" });
    const listedText = list.content.find((item) => item.type === "text")?.text ?? "";
    expect(listedText).not.toContain("archive/todo.txt");
    const snapshots = harness.workspace.listSnapshots(account.id);
    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    const missed = await executeTool(byName.get("workspace_read"), "read-1", {
      path: "missing.txt",
    });
    expect(missed.isError).toBe(true);
    expect(
      harness.db.db
        .select()
        .from(workspaceApprovals)
        .where(
          and(eq(workspaceApprovals.userId, account.id), eq(workspaceApprovals.kind, "action")),
        )
        .all().length,
    ).toBeGreaterThanOrEqual(2);
  });
});

describe("workspace export, import, and account deletion", () => {
  it("exports files and snapshots, imports them into another account, and retires deleted workspace data", async () => {
    const fixture = await createTwoAccountFixture();
    const { harness, owner, other } = fixture;
    await requestAs(harness.app, owner, "/api/workspace");
    await writeAuto(harness, owner.id, "exported.txt", "exported content", {
      conversationId: "export",
      assistantMessageId: "export-message",
    });
    const snapshotResponse = await requestAs(harness.app, owner, "/api/workspace/snapshots", {
      method: "POST",
      body: { reason: "export snapshot" },
    });
    expect(snapshotResponse.status).toBe(201);
    const exportResponse = await requestAs(harness.app, owner, "/api/account/export");
    expect(exportResponse.status).toBe(200);
    const archive = accountExportSchema.parse(await exportResponse.json());
    expect(archive.workspace.files).toHaveLength(1);
    expect(
      Buffer.from(archive.workspace.files[0]?.contentBase64 ?? "", "base64").toString("utf8"),
    ).toBe("exported content");
    expect(archive.workspace.snapshots).toHaveLength(1);

    const importResponse = await requestAs(harness.app, other, "/api/account/import", {
      method: "POST",
      body: archive,
    });
    expect(importResponse.status).toBe(200);
    const importedResponse = accountImportResponseSchema.parse(await importResponse.json());
    expect(importedResponse.workspace).toEqual({ filesImported: 1, snapshotsImported: 1 });
    const otherFile = await harness.workspace.readWorkspaceFile({
      userId: other.id,
      mode: "plan",
      path: "exported.txt",
    });
    expect(otherFile.content).toBe("exported content");
    expect(harness.workspace.listSnapshots(other.id)).toHaveLength(1);

    const again = await requestAs(harness.app, other, "/api/account/import", {
      method: "POST",
      body: archive,
    });
    expect(accountImportResponseSchema.parse(await again.json()).workspace).toEqual({
      filesImported: 0,
      snapshotsImported: 0,
    });

    const ownerDirectory = await harness.workspace.accountDirectory(owner.id);
    const ownerDeletion = await requestAs(harness.app, owner, "/api/account", {
      method: "DELETE",
      body: { confirm: "DELETE" },
    });
    expect(ownerDeletion.status).toBe(200);
    await expect(readFile(path.join(ownerDirectory, "exported.txt"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    const retiredRow = harness.db.db
      .select()
      .from(workspaceAccounts)
      .where(eq(workspaceAccounts.accountId, owner.id))
      .get();
    expect(retiredRow?.state).toBe("retired");
    expect(otherFile.content).toBe("exported content");
    expect(
      (
        await harness.workspace.readWorkspaceFile({
          userId: other.id,
          mode: "plan",
          path: "exported.txt",
        })
      ).content,
    ).toBe("exported content");

    const unauthenticated = await apiRequest(harness.app, "/api/workspace");
    expect(unauthenticated.status).toBe(401);
    expect(
      (
        await apiRequest(harness.app, "/api/workspace/approvals/missing/approve", {
          method: "POST",
          body: {},
        })
      ).status,
    ).toBe(401);
  });
});

it("workspace error class exposes codes", () => {
  expect(new WorkspaceError("INVALID_PATH", "bad").code).toBe("INVALID_PATH");
});
