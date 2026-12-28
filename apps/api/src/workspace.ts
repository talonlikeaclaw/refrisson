import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  statfs,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import {
  type AccountWorkspaceExport,
  type Activity,
  type ActivityKind,
  type ConversationMode,
  WORKSPACE_FILE_MAX_BYTES,
  WORKSPACE_GRANT_MAX_BYTES,
  WORKSPACE_GRANT_MAX_OPERATIONS,
  WORKSPACE_QUOTA_BYTES,
  WORKSPACE_SNAPSHOT_MAX_COUNT,
  type WorkspaceAccount,
  type WorkspaceApproval,
  type WorkspaceApprovalStatus,
  type WorkspaceEntry,
  type WorkspaceFile,
  type WorkspaceSnapshot,
  type WorkspaceSummaryResponse,
  type WorkspaceUsage,
} from "@refrisson/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { DataConfig } from "./config.js";
import type { AppDatabase } from "./db/index.js";
import {
  activityEvents,
  auditEvents,
  workspaceAccounts,
  workspaceApprovals,
  workspaceGrants,
  workspaceSnapshots,
} from "./db/schema.js";
import { createKeyedMutex, createMutex } from "./lock.js";

const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const SEGMENT_PATTERN = /^[^/\\\0]+$/;
const UID_MIN = 200_000;
const UID_MAX = 599_999;
const XFS_SUPER_MAGIC = 0x58465342;
const MOUNT_MARKER = ".refrisson-workspace";
const APPROVAL_TTL_MS = 2 * 60 * 1000;
const GRANT_TTL_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 2000;
const SNAPSHOT_REASON_MAX = 200;

export type WorkspaceErrorCode =
  | "WORKSPACE_UNAVAILABLE"
  | "INVALID_PATH"
  | "UNSAFE_PATH"
  | "NOT_FOUND"
  | "IS_DIRECTORY"
  | "NOT_A_FILE"
  | "ALREADY_EXISTS"
  | "FILE_TOO_LARGE"
  | "QUOTA_EXCEEDED"
  | "SNAPSHOT_LIMIT"
  | "MODE_NOT_ALLOWED"
  | "APPROVAL_DENIED"
  | "APPROVAL_EXPIRED"
  | "APPROVAL_CANCELLED"
  | "APPROVAL_ALREADY_USED"
  | "APPROVAL_NOT_FOUND"
  | "GRANT_LIMIT"
  | "CONFLICT"
  | "FORBIDDEN";

export class WorkspaceError extends Error {
  readonly code: WorkspaceErrorCode;

  constructor(code: WorkspaceErrorCode, message: string) {
    super(message);
    this.name = "WorkspaceError";
    this.code = code;
  }
}

export interface WorkspaceLimits {
  quotaBytes: number;
  fileMaxBytes: number;
  snapshotMaxCount: number;
  grantMaxOperations: number;
  grantMaxBytes: number;
  approvalTtlMs: number;
  grantTtlMs: number;
  pollIntervalMs: number;
}

export interface WorkspaceOperationContext {
  mode: ConversationMode;
  conversationId: string;
  assistantMessageId: string;
  signal?: AbortSignal;
  onApproval?: (approval: WorkspaceApproval) => void;
  onApprovalResolved?: (approvalId: string, status: WorkspaceApprovalStatus) => void;
}

export interface WorkspaceWriteResult {
  path: string;
  bytes: number;
  digest: string;
  created: boolean;
}

export interface WorkspaceActivityInput {
  conversationId?: string | null;
  kind: ActivityKind;
  action: string;
  status: string;
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface WorkspaceServiceOptions {
  db: AppDatabase;
  dataConfig: DataConfig;
  now?: () => Date;
  limits?: Partial<WorkspaceLimits>;
  sleep?: (ms: number) => Promise<void>;
}

export interface WorkspaceService {
  readonly limits: WorkspaceLimits;
  getSummary(userId: string): Promise<WorkspaceSummaryResponse>;
  listWorkspace(options: {
    userId: string;
    mode: ConversationMode;
    path?: string;
  }): Promise<WorkspaceEntry[]>;
  readWorkspaceFile(options: {
    userId: string;
    mode: ConversationMode;
    path: string;
  }): Promise<WorkspaceFile>;
  writeWorkspaceFile(options: {
    userId: string;
    context: WorkspaceOperationContext;
    path: string;
    content: string;
    exclusive?: boolean;
  }): Promise<WorkspaceWriteResult>;
  moveWorkspaceFile(options: {
    userId: string;
    context: WorkspaceOperationContext;
    from: string;
    to: string;
  }): Promise<void>;
  deleteWorkspaceFile(options: {
    userId: string;
    context: WorkspaceOperationContext;
    path: string;
  }): Promise<void>;
  createSnapshot(userId: string, reason: string): Promise<WorkspaceSnapshot>;
  listSnapshots(userId: string): WorkspaceSnapshot[];
  restoreSnapshot(userId: string, snapshotId: string): Promise<WorkspaceSnapshot>;
  deleteSnapshot(userId: string, snapshotId: string): Promise<void>;
  approveApproval(userId: string, approvalId: string): Promise<WorkspaceApproval>;
  denyApproval(userId: string, approvalId: string): Promise<WorkspaceApproval>;
  revokeTurnGrants(userId: string, conversationId: string, assistantMessageId: string): void;
  revokePendingApprovalsForConversation(userId: string, conversationId: string): void;
  exportWorkspace(userId: string): Promise<AccountWorkspaceExport>;
  importWorkspace(
    userId: string,
    input: AccountWorkspaceExport,
  ): Promise<{ filesImported: number; snapshotsImported: number }>;
  retireAccount(userId: string): Promise<void>;
  recordActivity(userId: string, input: WorkspaceActivityInput): string;
  updateActivity(
    id: string,
    update: { status: string; summary?: string; metadata?: Record<string, unknown> },
  ): void;
  listActivity(userId: string, limit?: number): Activity[];
  writeAudit(
    userId: string | null,
    action: string,
    targetType: string,
    targetId: string | null,
    metadata?: Record<string, unknown>,
  ): void;
  ensureNoPendingApproval(userId: string, approvalId: string): void;
  accountDirectory(userId: string): Promise<string>;
  ensureAccount(userId: string): Promise<WorkspaceAccount>;
}

export function createWorkspaceService(options: WorkspaceServiceOptions): WorkspaceService {
  const { db, dataConfig } = options;
  const now = options.now ?? (() => new Date());
  const limits: WorkspaceLimits = {
    quotaBytes: WORKSPACE_QUOTA_BYTES,
    fileMaxBytes: WORKSPACE_FILE_MAX_BYTES,
    snapshotMaxCount: WORKSPACE_SNAPSHOT_MAX_COUNT,
    grantMaxOperations: WORKSPACE_GRANT_MAX_OPERATIONS,
    grantMaxBytes: WORKSPACE_GRANT_MAX_BYTES,
    approvalTtlMs: APPROVAL_TTL_MS,
    grantTtlMs: GRANT_TTL_MS,
    pollIntervalMs: 60,
    ...options.limits,
  };
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.()));
  const dueTime = (): number => now().getTime();
  const snapshotsRoot = path.join(dataConfig.dataDir, "workspace-snapshots");
  const accountLocks = createKeyedMutex<string>();
  const allocationLock = createMutex();

  function withAccountLock<T>(userId: string, fn: () => Promise<T> | T): Promise<T> {
    return accountLocks(userId, fn);
  }

  function writeAudit(
    userId: string | null,
    action: string,
    targetType: string,
    targetId: string | null,
    metadata: Record<string, unknown> = {},
  ): void {
    db.insert(auditEvents)
      .values({
        id: randomUUID(),
        userId,
        action,
        targetType,
        targetId,
        metadataJson: JSON.stringify(metadata),
        createdAt: now(),
      })
      .run();
  }

  function insertActivity(userId: string, input: WorkspaceActivityInput): string {
    const timestamp = now();
    const id = randomUUID();
    db.insert(activityEvents)
      .values({
        id,
        userId,
        conversationId: input.conversationId ?? null,
        kind: input.kind,
        action: input.action,
        status: input.status,
        summary: input.summary.slice(0, 300),
        metadataJson: JSON.stringify(input.metadata ?? {}),
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    return id;
  }

  function updateActivity(
    id: string,
    update: { status: string; summary?: string; metadata?: Record<string, unknown> },
  ): void {
    const existing = db.select().from(activityEvents).where(eq(activityEvents.id, id)).get();
    if (!existing) return;
    const metadata = update.metadata
      ? { ...(JSON.parse(existing.metadataJson) as Record<string, unknown>), ...update.metadata }
      : JSON.parse(existing.metadataJson);
    db.update(activityEvents)
      .set({
        status: update.status,
        summary: (update.summary ?? existing.summary).slice(0, 300),
        metadataJson: JSON.stringify(metadata),
        updatedAt: now(),
      })
      .where(eq(activityEvents.id, id))
      .run();
  }

  function toActivity(row: typeof activityEvents.$inferSelect): Activity {
    return {
      id: row.id,
      conversationId: row.conversationId,
      kind: row.kind as ActivityKind,
      action: row.action,
      status: row.status,
      summary: row.summary,
      metadata: JSON.parse(row.metadataJson) as Record<string, unknown>,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  function listActivity(userId: string, limit = 100): Activity[] {
    return db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.userId, userId))
      .orderBy(desc(activityEvents.createdAt), desc(activityEvents.id))
      .limit(Math.min(Math.max(limit, 1), 100))
      .all()
      .map(toActivity);
  }

  function assertAccountId(userId: string): void {
    if (!ACCOUNT_ID_PATTERN.test(userId)) {
      throw new WorkspaceError("INVALID_PATH", "Invalid account identifier");
    }
  }

  function normalizePath(raw: string): string {
    if (typeof raw !== "string") throw new WorkspaceError("INVALID_PATH", "Path is invalid");
    const value = raw.trim();
    if (value.length === 0 || value.length > 512 || value.includes("\0") || value.includes("\\")) {
      throw new WorkspaceError("INVALID_PATH", "Path is invalid");
    }
    if (value.startsWith("/") || value.endsWith("/")) {
      throw new WorkspaceError("INVALID_PATH", "Path must be a relative file path");
    }
    const segments = value.split("/");
    if (
      segments.some(
        (segment) => !SEGMENT_PATTERN.test(segment) || segment === "." || segment === "..",
      )
    ) {
      throw new WorkspaceError("INVALID_PATH", "Path must not contain traversal segments");
    }
    const normalized = segments.join("/");
    if (Buffer.byteLength(normalized, "utf8") > 1024) {
      throw new WorkspaceError("INVALID_PATH", "Path is too long");
    }
    return normalized;
  }

  function normalizeDirectory(raw: string | undefined): string {
    if (raw === undefined || raw.trim() === "" || raw.trim() === ".") return "";
    const normalized = normalizePath(raw);
    return normalized;
  }

  function usageFromStats(bytes: number, files: number): WorkspaceUsage {
    return {
      bytes,
      files,
      quotaBytes: limits.quotaBytes,
      fileMaxBytes: limits.fileMaxBytes,
    };
  }

  function toAccount(row: typeof workspaceAccounts.$inferSelect): WorkspaceAccount {
    return {
      uid: row.uid,
      gid: row.gid,
      projectId: row.projectId,
      state: row.state as WorkspaceAccount["state"],
    };
  }

  function assertValidMapping(row: typeof workspaceAccounts.$inferSelect): void {
    for (const value of [row.uid, row.gid, row.projectId]) {
      if (
        !Number.isInteger(value) ||
        value < UID_MIN ||
        value > UID_MAX ||
        value === 0 ||
        value === 1000
      ) {
        throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace account mapping is invalid");
      }
    }
    if (row.state !== "active") {
      throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace account is not active");
    }
  }

  async function mountHasProjectQuota(workspacePath: string): Promise<boolean> {
    const mountInfo = await readFile("/proc/self/mountinfo", "utf8").catch(() => null);
    if (!mountInfo) return false;
    let bestMount = "";
    let bestOptions = "";
    for (const line of mountInfo.split("\n")) {
      if (!line.trim()) continue;
      const fields = line.split(" ");
      const mountPointRaw = fields[4];
      if (!mountPointRaw) continue;
      const mountPoint = mountPointRaw.replaceAll("\\040", " ");
      const matches =
        workspacePath === mountPoint ||
        (mountPoint === "/"
          ? workspacePath.startsWith("/")
          : workspacePath.startsWith(`${mountPoint}/`));
      if (!matches || mountPoint.length < bestMount.length) continue;
      const separator = fields.indexOf("-");
      const mountOptions = fields[5] ?? "";
      const superOptions = separator >= 0 ? fields.slice(separator + 2).join(" ") : "";
      bestMount = mountPoint;
      bestOptions = `${mountOptions} ${superOptions}`;
    }
    if (!bestMount) return false;
    const options = bestOptions.split(",");
    return options.includes("pquota") || options.includes("prjquota");
  }

  async function ensureWorkspaceRoot(): Promise<string> {
    if (dataConfig.workspaceRequireMountMarker) {
      const markerPath = path.join(dataConfig.workspaceRoot, MOUNT_MARKER);
      const marker = await lstat(markerPath).catch(() => null);
      if (!marker) {
        throw new WorkspaceError(
          "WORKSPACE_UNAVAILABLE",
          "Workspace mount marker is missing; workspace operations are disabled",
        );
      }
      if (marker.isSymbolicLink() || !marker.isFile()) {
        throw new WorkspaceError(
          "WORKSPACE_UNAVAILABLE",
          "Workspace mount marker is invalid; workspace operations are disabled",
        );
      }
      const fsInfo = await statfs(dataConfig.workspaceRoot).catch(() => null);
      if (!fsInfo || fsInfo.type !== XFS_SUPER_MAGIC) {
        throw new WorkspaceError(
          "WORKSPACE_UNAVAILABLE",
          "Workspace mount is not an XFS filesystem; workspace operations are disabled",
        );
      }
      if (!(await mountHasProjectQuota(dataConfig.workspaceRoot))) {
        throw new WorkspaceError(
          "WORKSPACE_UNAVAILABLE",
          "Workspace mount does not have XFS project quota; workspace operations are disabled",
        );
      }
    } else {
      await mkdir(dataConfig.workspaceRoot, { recursive: true, mode: 0o700 });
      await chmod(dataConfig.workspaceRoot, 0o700);
    }
    const root = await realpath(dataConfig.workspaceRoot).catch(() => {
      throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace root is unavailable");
    });
    const rootStat = await lstat(root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace root is invalid");
    }
    return root;
  }

  function accountRow(userId: string): typeof workspaceAccounts.$inferSelect | undefined {
    assertAccountId(userId);
    return db.select().from(workspaceAccounts).where(eq(workspaceAccounts.accountId, userId)).get();
  }

  async function allocateAccount(userId: string): Promise<typeof workspaceAccounts.$inferSelect> {
    assertAccountId(userId);
    return allocationLock(() => {
      const existing = accountRow(userId);
      if (existing) return existing;
      const rows = db
        .select({
          uid: workspaceAccounts.uid,
          gid: workspaceAccounts.gid,
          projectId: workspaceAccounts.projectId,
        })
        .from(workspaceAccounts)
        .all();
      const used = new Set<number>();
      for (const row of rows) {
        used.add(row.uid);
        used.add(row.gid);
        used.add(row.projectId);
      }
      let candidate = UID_MIN;
      while (candidate <= UID_MAX && used.has(candidate)) candidate += 1;
      if (candidate > UID_MAX) {
        throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace account ID range is full");
      }
      const timestamp = now();
      db.insert(workspaceAccounts)
        .values({
          accountId: userId,
          uid: candidate,
          gid: candidate,
          projectId: candidate,
          state: "active",
          createdAt: timestamp,
          updatedAt: timestamp,
          retiredAt: null,
        })
        .run();
      writeAudit(userId, "workspace.account_allocated", "workspace_account", userId, {
        uid: candidate,
        gid: candidate,
        projectId: candidate,
      });
      const created = accountRow(userId);
      if (!created)
        throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace allocation failed");
      return created;
    });
  }

  async function accountRootPath(userId: string, row?: typeof workspaceAccounts.$inferSelect) {
    const mapping = row ?? (await allocateAccount(userId));
    assertValidMapping(mapping);
    const root = await ensureWorkspaceRoot();
    const target = path.join(root, userId);
    if (!target.startsWith(`${root}${path.sep}`)) {
      throw new WorkspaceError("INVALID_PATH", "Invalid workspace path");
    }
    try {
      const stat = await lstat(target);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new WorkspaceError("UNSAFE_PATH", "Workspace directory is unsafe");
      }
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      await mkdir(target, { mode: 0o700 });
    }
    await chmod(target, 0o700);
    const realTarget = await realpath(target);
    if (realTarget !== path.join(root, userId)) {
      throw new WorkspaceError("UNSAFE_PATH", "Workspace directory escapes the workspace root");
    }
    return { root, accountRoot: realTarget, mapping };
  }

  function isNotFound(error: unknown): boolean {
    return error instanceof Error && "code" in error && error.code === "ENOENT";
  }

  async function lstatOrNull(target: string) {
    try {
      return await lstat(target);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  function assertSegment(segment: string): string {
    if (!SEGMENT_PATTERN.test(segment) || segment === "." || segment === "..") {
      throw new WorkspaceError("INVALID_PATH", "Workspace path segment is invalid");
    }
    return segment;
  }

  async function resolveParent(
    accountRoot: string,
    relativePath: string,
    createDirectories: boolean,
  ): Promise<{ parent: string; relativeParent: string; name: string }> {
    const segments = relativePath.split("/").map(assertSegment);
    const name = segments.pop();
    if (!name) throw new WorkspaceError("INVALID_PATH", "Path is invalid");
    let parent = accountRoot;
    const walked: string[] = [];
    for (const segment of segments) {
      walked.push(segment);
      const next = path.join(parent, segment);
      let stat = await lstatOrNull(next);
      if (!stat) {
        if (!createDirectories) {
          throw new WorkspaceError("NOT_FOUND", "Parent directory does not exist");
        }
        await mkdir(next, { mode: 0o700 });
        stat = await lstat(next);
      }
      if (stat.isSymbolicLink()) {
        throw new WorkspaceError("UNSAFE_PATH", "Workspace path contains a symlink");
      }
      if (!stat.isDirectory()) {
        throw new WorkspaceError("UNSAFE_PATH", "Workspace path component is not a directory");
      }
      parent = next;
    }
    const realParent = await realpath(parent);
    if (realParent !== accountRoot && !realParent.startsWith(`${accountRoot}${path.sep}`)) {
      throw new WorkspaceError("UNSAFE_PATH", "Workspace path escapes the account workspace");
    }
    return { parent: realParent, relativeParent: walked.join("/"), name };
  }

  async function assertSafeFile(target: string): Promise<{
    stat: Awaited<ReturnType<typeof lstat>>;
    digest: string;
  }> {
    const stat = await lstatOrNull(target);
    if (!stat) throw new WorkspaceError("NOT_FOUND", "Workspace file was not found");
    if (stat.isSymbolicLink()) {
      throw new WorkspaceError("UNSAFE_PATH", "Workspace file is a symlink");
    }
    if (stat.isDirectory())
      throw new WorkspaceError("IS_DIRECTORY", "Workspace path is a directory");
    if (!stat.isFile()) throw new WorkspaceError("NOT_A_FILE", "Workspace path is not a file");
    if (stat.nlink !== 1) {
      throw new WorkspaceError("UNSAFE_PATH", "Workspace file has multiple links");
    }
    if (stat.size > limits.fileMaxBytes) {
      throw new WorkspaceError("FILE_TOO_LARGE", "Workspace file exceeds the size limit");
    }
    const content = await readFile(target);
    return { stat, digest: digestBuffer(content) };
  }

  function digestBuffer(content: Buffer | Uint8Array): string {
    return createHash("sha256").update(content).digest("hex");
  }

  async function scanDirectory(
    root: string,
    relativeDir = "",
    entries: WorkspaceEntry[] = [],
  ): Promise<WorkspaceEntry[]> {
    if (entries.length >= MAX_ENTRIES) {
      throw new WorkspaceError("QUOTA_EXCEEDED", "Workspace contains too many entries");
    }
    const directory = relativeDir ? path.join(root, relativeDir) : root;
    const names = await readdir(directory);
    for (const name of names.sort()) {
      if (!SEGMENT_PATTERN.test(name)) {
        throw new WorkspaceError("UNSAFE_PATH", "Workspace contains an invalid file name");
      }
      const relative = relativeDir ? `${relativeDir}/${name}` : name;
      const target = path.join(root, relative);
      const stat = await lstat(target);
      if (stat.isSymbolicLink()) {
        throw new WorkspaceError("UNSAFE_PATH", "Workspace contains a symlink");
      }
      if (stat.isDirectory()) {
        entries.push({
          path: relative,
          kind: "directory",
          size: 0,
          updatedAt: stat.mtime.toISOString(),
          digest: null,
        });
        if (entries.length > MAX_ENTRIES) {
          throw new WorkspaceError("QUOTA_EXCEEDED", "Workspace contains too many entries");
        }
        await scanDirectory(root, relative, entries);
      } else if (stat.isFile()) {
        if (stat.nlink !== 1) {
          throw new WorkspaceError("UNSAFE_PATH", "Workspace contains a hardlinked file");
        }
        entries.push({
          path: relative,
          kind: "file",
          size: stat.size,
          updatedAt: stat.mtime.toISOString(),
          digest: null,
        });
      } else {
        throw new WorkspaceError("UNSAFE_PATH", "Workspace contains an unsupported file type");
      }
    }
    return entries;
  }

  async function usageForRoot(
    root: string,
  ): Promise<{ entries: WorkspaceEntry[]; usage: WorkspaceUsage }> {
    const entries = await scanDirectory(root);
    let bytes = 0;
    let files = 0;
    for (const entry of entries) {
      if (entry.kind === "file") {
        bytes += entry.size;
        files += 1;
      }
    }
    return { entries, usage: usageFromStats(bytes, files) };
  }

  function assertReadMode(mode: ConversationMode): void {
    if (mode !== "plan" && mode !== "act") {
      throw new WorkspaceError(
        "MODE_NOT_ALLOWED",
        "Workspace files are only available in Plan and Act modes",
      );
    }
  }

  function assertActMode(mode: ConversationMode): void {
    if (mode !== "act") {
      throw new WorkspaceError("MODE_NOT_ALLOWED", "Workspace changes require Act mode");
    }
  }

  function snapshotFromRow(row: typeof workspaceSnapshots.$inferSelect): WorkspaceSnapshot {
    return {
      id: row.id,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
      files: row.fileCount,
      bytes: row.bytes,
    };
  }

  function listSnapshotRows(userId: string): Array<typeof workspaceSnapshots.$inferSelect> {
    return db
      .select()
      .from(workspaceSnapshots)
      .where(eq(workspaceSnapshots.userId, userId))
      .orderBy(desc(workspaceSnapshots.createdAt), desc(workspaceSnapshots.id))
      .all();
  }

  function listSnapshots(userId: string): WorkspaceSnapshot[] {
    assertAccountId(userId);
    return listSnapshotRows(userId).map(snapshotFromRow);
  }

  async function copyWorkspaceToSnapshot(
    sourceRoot: string,
    destination: string,
  ): Promise<{
    files: number;
    bytes: number;
  }> {
    let files = 0;
    let bytes = 0;
    async function copyDir(
      sourceDir: string,
      destinationDir: string,
      relative: string,
    ): Promise<void> {
      const names = await readdir(sourceDir);
      for (const name of names) {
        if (!SEGMENT_PATTERN.test(name)) {
          throw new WorkspaceError("UNSAFE_PATH", "Workspace contains an invalid file name");
        }
        const nextRelative = relative ? `${relative}/${name}` : name;
        const sourceTarget = path.join(sourceDir, name);
        const destinationTarget = path.join(destinationDir, name);
        const stat = await lstat(sourceTarget);
        if (stat.isSymbolicLink()) {
          throw new WorkspaceError("UNSAFE_PATH", "Workspace contains a symlink");
        }
        if (stat.isDirectory()) {
          await mkdir(destinationTarget, { mode: 0o700 });
          await chmod(destinationTarget, 0o700);
          await copyDir(sourceTarget, destinationTarget, nextRelative);
        } else if (stat.isFile()) {
          if (stat.nlink !== 1) {
            throw new WorkspaceError("UNSAFE_PATH", "Workspace contains a hardlinked file");
          }
          if (stat.size > limits.fileMaxBytes) {
            throw new WorkspaceError("FILE_TOO_LARGE", "Workspace file exceeds the size limit");
          }
          await copyFile(sourceTarget, destinationTarget);
          await chmod(destinationTarget, 0o600);
          files += 1;
          bytes += stat.size;
        } else {
          throw new WorkspaceError("UNSAFE_PATH", "Workspace contains an unsupported file type");
        }
      }
    }
    await copyDir(sourceRoot, destination, "");
    return { files, bytes };
  }

  async function createSnapshotLocked(
    userId: string,
    accountRoot: string,
    reasonInput: string,
  ): Promise<WorkspaceSnapshot> {
    const reason = reasonInput.trim().slice(0, SNAPSHOT_REASON_MAX) || "Manual snapshot";
    const existing = listSnapshotRows(userId);
    if (existing.length >= limits.snapshotMaxCount) {
      throw new WorkspaceError(
        "SNAPSHOT_LIMIT",
        `Workspace snapshot limit (${limits.snapshotMaxCount}) is reached. Delete an old snapshot to create another`,
      );
    }
    const userRoot = path.join(snapshotsRoot, userId);
    await mkdir(userRoot, { recursive: true, mode: 0o700 });
    await chmod(userRoot, 0o700);
    const snapshotRoot = await realpath(snapshotsRoot);
    const realUserRoot = await realpath(userRoot);
    if (realUserRoot !== path.join(snapshotRoot, userId)) {
      throw new WorkspaceError("UNSAFE_PATH", "Snapshot store path is unsafe");
    }
    const id = randomUUID();
    const temp = path.join(realUserRoot, `.${id}.tmp`);
    const destination = path.join(realUserRoot, id);
    try {
      await mkdir(temp, { mode: 0o700 });
      const copied = await copyWorkspaceToSnapshot(accountRoot, temp);
      await rename(temp, destination);
      const timestamp = now();
      db.insert(workspaceSnapshots)
        .values({
          id,
          userId,
          reason,
          fileCount: copied.files,
          bytes: copied.bytes,
          createdAt: timestamp,
        })
        .run();
      writeAudit(userId, "workspace.snapshot_created", "workspace_snapshot", id, {
        reason,
        files: copied.files,
        bytes: copied.bytes,
      });
      insertActivity(userId, {
        kind: "snapshot",
        action: "workspace.snapshot.created",
        status: "complete",
        summary: `Snapshot created: ${reason}`,
        metadata: { snapshotId: id, files: copied.files, bytes: copied.bytes },
      });
      return {
        id,
        reason,
        createdAt: timestamp.toISOString(),
        files: copied.files,
        bytes: copied.bytes,
      };
    } catch (error) {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  function toPublicApproval(row: typeof workspaceApprovals.$inferSelect): WorkspaceApproval {
    return {
      id: row.id,
      conversationId: row.conversationId,
      assistantMessageId: row.assistantMessageId,
      kind: row.kind as WorkspaceApproval["kind"],
      action: row.action,
      targets: JSON.parse(row.targetsJson) as string[],
      summary: row.summary,
      status: row.status as WorkspaceApprovalStatus,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }

  function approvalRow(approvalId: string) {
    return db.select().from(workspaceApprovals).where(eq(workspaceApprovals.id, approvalId)).get();
  }

  function insertApproval(input: {
    userId: string;
    conversationId: string | null;
    assistantMessageId: string | null;
    kind: "grant" | "action";
    action: string;
    targets: string[];
    digest: string;
    summary: string;
  }): typeof workspaceApprovals.$inferSelect {
    const timestamp = now();
    const id = randomUUID();
    const expiresAt = new Date(timestamp.getTime() + limits.approvalTtlMs);
    db.insert(workspaceApprovals)
      .values({
        id,
        userId: input.userId,
        conversationId: input.conversationId,
        assistantMessageId: input.assistantMessageId,
        kind: input.kind,
        action: input.action,
        targetsJson: JSON.stringify(input.targets),
        digest: input.digest,
        summary: input.summary.slice(0, 300),
        status: "pending",
        expiresAt,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    insertActivity(input.userId, {
      conversationId: input.conversationId,
      kind: "approval",
      action: `workspace.approval.${input.action}`,
      status: "pending",
      summary: `Approval requested: ${input.summary}`,
      metadata: { approvalId: id, kind: input.kind, action: input.action, targets: input.targets },
    });
    writeAudit(input.userId, "workspace.approval_requested", "workspace_approval", id, {
      kind: input.kind,
      action: input.action,
      targets: input.targets,
    });
    const created = approvalRow(id);
    if (!created)
      throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Approval could not be created");
    return created;
  }

  async function waitForApproval(
    userId: string,
    approvalId: string,
    context: WorkspaceOperationContext,
  ): Promise<typeof workspaceApprovals.$inferSelect> {
    while (true) {
      if (context.signal?.aborted) {
        db.update(workspaceApprovals)
          .set({ status: "cancelled", updatedAt: now() })
          .where(
            and(
              eq(workspaceApprovals.id, approvalId),
              eq(workspaceApprovals.userId, userId),
              eq(workspaceApprovals.status, "pending"),
            ),
          )
          .run();
        context.onApprovalResolved?.(approvalId, "cancelled");
        throw new WorkspaceError("APPROVAL_CANCELLED", "Workspace approval was cancelled");
      }
      const row = approvalRow(approvalId);
      if (!row || row.userId !== userId) {
        throw new WorkspaceError("APPROVAL_NOT_FOUND", "Workspace approval was not found");
      }
      if (row.status === "approved") {
        context.onApprovalResolved?.(approvalId, "approved");
        return row;
      }
      if (row.status !== "pending") {
        const status = row.status as WorkspaceApprovalStatus;
        context.onApprovalResolved?.(approvalId, status);
        if (status === "denied") {
          throw new WorkspaceError("APPROVAL_DENIED", "Workspace approval was denied");
        }
        if (status === "cancelled") {
          throw new WorkspaceError("APPROVAL_CANCELLED", "Workspace approval was cancelled");
        }
        if (status === "expired") {
          throw new WorkspaceError("APPROVAL_EXPIRED", "Workspace approval expired");
        }
        throw new WorkspaceError("APPROVAL_ALREADY_USED", "Workspace approval was already used");
      }
      if (row.expiresAt.getTime() <= dueTime()) {
        db.update(workspaceApprovals)
          .set({ status: "expired", updatedAt: now() })
          .where(
            and(eq(workspaceApprovals.id, approvalId), eq(workspaceApprovals.status, "pending")),
          )
          .run();
        insertActivity(userId, {
          conversationId: context.conversationId,
          kind: "denial",
          action: "workspace.approval.expired",
          status: "expired",
          summary: `Approval expired: ${row.summary}`,
          metadata: { approvalId, action: row.action },
        });
        writeAudit(userId, "workspace.approval_expired", "workspace_approval", approvalId, {
          action: row.action,
        });
        context.onApprovalResolved?.(approvalId, "expired");
        throw new WorkspaceError("APPROVAL_EXPIRED", "Workspace approval expired");
      }
      await sleep(limits.pollIntervalMs);
    }
  }

  function consumeApproval(userId: string, approvalId: string): void {
    const updated = db
      .update(workspaceApprovals)
      .set({ status: "used", updatedAt: now() })
      .where(
        and(
          eq(workspaceApprovals.id, approvalId),
          eq(workspaceApprovals.userId, userId),
          eq(workspaceApprovals.status, "approved"),
        ),
      )
      .returning({ id: workspaceApprovals.id })
      .all();
    if (updated.length !== 1) {
      throw new WorkspaceError("APPROVAL_ALREADY_USED", "Workspace approval was already used");
    }
    writeAudit(userId, "workspace.approval_used", "workspace_approval", approvalId, {});
  }

  async function requestApproval(
    userId: string,
    context: WorkspaceOperationContext,
    input: {
      kind: "grant" | "action";
      action: string;
      targets: string[];
      digest: string;
      summary: string;
    },
  ): Promise<typeof workspaceApprovals.$inferSelect> {
    const row = insertApproval({
      userId,
      conversationId: context.conversationId,
      assistantMessageId: context.assistantMessageId,
      ...input,
    });
    context.onApproval?.(toPublicApproval(row));
    return waitForApproval(userId, row.id, context);
  }

  function findGrant(userId: string, context: WorkspaceOperationContext) {
    return db
      .select()
      .from(workspaceGrants)
      .where(
        and(
          eq(workspaceGrants.userId, userId),
          eq(workspaceGrants.conversationId, context.conversationId),
          eq(workspaceGrants.assistantMessageId, context.assistantMessageId),
        ),
      )
      .get();
  }

  async function ensureActiveGrant(
    userId: string,
    context: WorkspaceOperationContext,
  ): Promise<typeof workspaceGrants.$inferSelect> {
    let grant = findGrant(userId, context);
    if (
      grant &&
      grant.status === "approved" &&
      grant.mode === "act" &&
      grant.expiresAt.getTime() > dueTime()
    ) {
      return grant;
    }
    const timestamp = now();
    if (grant && grant.status === "approved" && grant.mode !== "act") {
      throw new WorkspaceError("MODE_NOT_ALLOWED", "Workspace write grant is not for Act mode");
    }
    if (grant && grant.status === "approved" && grant.expiresAt.getTime() <= timestamp.getTime()) {
      db.update(workspaceGrants)
        .set({ status: "expired", updatedAt: timestamp })
        .where(eq(workspaceGrants.id, grant.id))
        .run();
      writeAudit(userId, "workspace.grant_expired", "workspace_grant", grant.id, {
        conversationId: context.conversationId,
        assistantMessageId: context.assistantMessageId,
      });
      throw new WorkspaceError("APPROVAL_EXPIRED", "Workspace write grant expired");
    }
    if (!grant) {
      const id = randomUUID();
      db.insert(workspaceGrants)
        .values({
          id,
          userId,
          conversationId: context.conversationId,
          assistantMessageId: context.assistantMessageId,
          mode: "act",
          status: "pending",
          maxOperations: limits.grantMaxOperations,
          maxBytes: limits.grantMaxBytes,
          operationsUsed: 0,
          bytesUsed: 0,
          createdPathsJson: "[]",
          expiresAt: new Date(timestamp.getTime() + limits.approvalTtlMs),
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .run();
    } else {
      db.update(workspaceGrants)
        .set({
          status: "pending",
          mode: "act",
          expiresAt: new Date(timestamp.getTime() + limits.approvalTtlMs),
          updatedAt: timestamp,
        })
        .where(eq(workspaceGrants.id, grant.id))
        .run();
    }
    grant = findGrant(userId, context);
    if (!grant)
      throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace grant was not created");
    const approval = await requestApproval(userId, context, {
      kind: "grant",
      action: "turn_grant",
      targets: [],
      digest: digestBuffer(
        Buffer.from(
          `grant:${userId}:${context.conversationId}:${context.assistantMessageId}:act`,
          "utf8",
        ),
      ),
      summary: `Allow up to ${limits.grantMaxOperations} workspace writes (${Math.floor(
        limits.grantMaxBytes / (1024 * 1024),
      )} MiB) for this turn`,
    });
    consumeApproval(userId, approval.id);
    const approvedAt = now();
    db.update(workspaceGrants)
      .set({
        status: "approved",
        expiresAt: new Date(approvedAt.getTime() + limits.grantTtlMs),
        updatedAt: approvedAt,
      })
      .where(eq(workspaceGrants.id, grant.id))
      .run();
    writeAudit(userId, "workspace.grant_approved", "workspace_grant", grant.id, {
      conversationId: context.conversationId,
      assistantMessageId: context.assistantMessageId,
    });
    const approved = findGrant(userId, context);
    if (approved?.status !== "approved") {
      throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace grant was not approved");
    }
    return approved;
  }

  function grantContainsPath(
    grant: typeof workspaceGrants.$inferSelect,
    filePath: string,
  ): boolean {
    return (JSON.parse(grant.createdPathsJson) as string[]).includes(filePath);
  }

  async function writeAtomically(
    parent: string,
    name: string,
    target: string,
    content: Buffer,
  ): Promise<void> {
    const temp = path.join(parent, `.${name}.${randomUUID()}.tmp`);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(
        temp,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o600,
      );
      await handle.writeFile(content);
      await handle.sync();
      await handle.close();
      handle = undefined;
      const existing = await lstatOrNull(target);
      if (existing?.isSymbolicLink()) {
        throw new WorkspaceError("UNSAFE_PATH", "Workspace file is a symlink");
      }
      await rename(temp, target);
      await chmod(target, 0o600);
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      await rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  }

  async function writeFileInternal(options: {
    userId: string;
    context: WorkspaceOperationContext;
    path: string;
    content: string;
    exclusive: boolean;
  }): Promise<WorkspaceWriteResult> {
    assertActMode(options.context.mode);
    const relativePath = normalizePath(options.path);
    const contentBuffer = Buffer.from(options.content, "utf8");
    if (contentBuffer.byteLength > limits.fileMaxBytes) {
      throw new WorkspaceError(
        "FILE_TOO_LARGE",
        `Workspace file exceeds the ${Math.floor(limits.fileMaxBytes / (1024 * 1024))} MiB limit`,
      );
    }

    while (true) {
      const state = await withAccountLock(options.userId, async () => {
        const { accountRoot, mapping } = await accountRootPath(options.userId);
        let parentInfo: { parent: string; name: string } | null = null;
        try {
          parentInfo = await resolveParent(accountRoot, relativePath, false);
        } catch (error) {
          if (!(error instanceof WorkspaceError && error.code === "NOT_FOUND")) throw error;
        }
        const target = parentInfo ? path.join(parentInfo.parent, parentInfo.name) : null;
        const existingStat = target ? await lstatOrNull(target) : null;
        if (existingStat?.isSymbolicLink()) {
          throw new WorkspaceError("UNSAFE_PATH", "Workspace path contains a symlink");
        }
        if (existingStat?.isDirectory()) {
          throw new WorkspaceError("IS_DIRECTORY", "Workspace path is a directory");
        }
        const existing =
          existingStat?.isFile() && target
            ? { stat: existingStat, digest: digestBuffer(await readFile(target)) }
            : null;
        if (existing && existing.stat.nlink !== 1) {
          throw new WorkspaceError("UNSAFE_PATH", "Workspace file has multiple links");
        }
        const grant = findGrant(options.userId, options.context);
        const activeGrant =
          grant &&
          grant.status === "approved" &&
          grant.mode === "act" &&
          grant.expiresAt.getTime() > dueTime()
            ? grant
            : null;
        const coveredByGrant =
          !existing || (activeGrant !== null && grantContainsPath(activeGrant, relativePath));
        if (options.exclusive && existing) {
          throw new WorkspaceError("ALREADY_EXISTS", "Workspace file already exists");
        }
        if (existing && !coveredByGrant) {
          return {
            kind: "action-approval" as const,
            mapping,
            digest: digestBuffer(
              Buffer.from(
                `overwrite:${relativePath}:${existing.digest}:${contentBuffer.byteLength}`,
                "utf8",
              ),
            ),
          };
        }
        if (!activeGrant) {
          return { kind: "grant" as const, mapping };
        }
        if (activeGrant.operationsUsed + 1 > activeGrant.maxOperations) {
          throw new WorkspaceError(
            "GRANT_LIMIT",
            "This turn's workspace write operations limit was reached",
          );
        }
        if (activeGrant.bytesUsed + contentBuffer.byteLength > activeGrant.maxBytes) {
          throw new WorkspaceError(
            "GRANT_LIMIT",
            "This turn's workspace write bytes limit was reached",
          );
        }
        const current = await usageForRoot(accountRoot).catch(() => null);
        const currentBytes = current?.usage.bytes ?? 0;
        const nextBytes = currentBytes - (existing?.stat.size ?? 0) + contentBuffer.byteLength;
        if (nextBytes > limits.quotaBytes) {
          throw new WorkspaceError("QUOTA_EXCEEDED", "Workspace quota would be exceeded");
        }
        const parentInfoWrite = await resolveParent(accountRoot, relativePath, true);
        const targetWrite = path.join(parentInfoWrite.parent, parentInfoWrite.name);
        const existingWrite = await lstatOrNull(targetWrite);
        if (existingWrite?.isSymbolicLink()) {
          throw new WorkspaceError("UNSAFE_PATH", "Workspace file is a symlink");
        }
        if (existing && existingWrite?.isFile()) {
          const currentDigest = digestBuffer(await readFile(targetWrite));
          if (currentDigest !== existing.digest) {
            throw new WorkspaceError("CONFLICT", "Workspace file changed during the write");
          }
        }
        await writeAtomically(
          parentInfoWrite.parent,
          parentInfoWrite.name,
          targetWrite,
          contentBuffer,
        );
        const digest = digestBuffer(contentBuffer);
        const created = !existing;
        const createdPaths = JSON.parse(activeGrant.createdPathsJson) as string[];
        if (created && !createdPaths.includes(relativePath)) createdPaths.push(relativePath);
        db.update(workspaceGrants)
          .set({
            operationsUsed: activeGrant.operationsUsed + 1,
            bytesUsed: activeGrant.bytesUsed + contentBuffer.byteLength,
            createdPathsJson: JSON.stringify(createdPaths),
            updatedAt: now(),
          })
          .where(eq(workspaceGrants.id, activeGrant.id))
          .run();
        const action = created ? "workspace.create" : "workspace.write";
        writeAudit(
          options.userId,
          created ? "workspace.file_created" : "workspace.file_written",
          "workspace_file",
          relativePath,
          { bytes: contentBuffer.byteLength, digest, grantId: activeGrant.id },
        );
        insertActivity(options.userId, {
          conversationId: options.context.conversationId,
          kind: "workspace_change",
          action,
          status: "complete",
          summary: `${created ? "Created" : "Updated"} ${relativePath}`,
          metadata: { path: relativePath, bytes: contentBuffer.byteLength, digest },
        });
        return {
          kind: "written" as const,
          result: { path: relativePath, bytes: contentBuffer.byteLength, digest, created },
          mapping,
        };
      });

      if (state.kind === "written") return state.result;
      if (state.kind === "grant") {
        await ensureActiveGrant(options.userId, options.context);
        continue;
      }

      const approval = await requestApproval(options.userId, options.context, {
        kind: "action",
        action: "overwrite",
        targets: [relativePath],
        digest: state.digest,
        summary: `Overwrite existing file ${relativePath}`,
      });
      await withAccountLock(options.userId, async () => {
        const { accountRoot } = await accountRootPath(options.userId);
        const { parent, name } = await resolveParent(accountRoot, relativePath, false);
        const target = path.join(parent, name);
        const existing = await assertSafeFile(target);
        const expectedDigest = digestBuffer(
          Buffer.from(
            `overwrite:${relativePath}:${existing.digest}:${contentBuffer.byteLength}`,
            "utf8",
          ),
        );
        if (expectedDigest !== approval.digest) {
          throw new WorkspaceError(
            "CONFLICT",
            "Workspace file changed after approval was requested",
          );
        }
        consumeApproval(options.userId, approval.id);
        await createSnapshotLocked(
          options.userId,
          accountRoot,
          `Before overwriting ${relativePath}`,
        );
        const currentUsage = await usageForRoot(accountRoot);
        const nextBytes =
          currentUsage.usage.bytes - Number(existing.stat.size) + contentBuffer.byteLength;
        if (nextBytes > limits.quotaBytes) {
          throw new WorkspaceError("QUOTA_EXCEEDED", "Workspace quota would be exceeded");
        }
        const parentInfoWrite = await resolveParent(accountRoot, relativePath, true);
        await writeAtomically(
          parentInfoWrite.parent,
          parentInfoWrite.name,
          path.join(parentInfoWrite.parent, parentInfoWrite.name),
          contentBuffer,
        );
        const digest = digestBuffer(contentBuffer);
        writeAudit(options.userId, "workspace.file_written", "workspace_file", relativePath, {
          bytes: contentBuffer.byteLength,
          digest,
          approvalId: approval.id,
        });
        insertActivity(options.userId, {
          conversationId: options.context.conversationId,
          kind: "workspace_change",
          action: "workspace.write",
          status: "complete",
          summary: `Updated ${relativePath}`,
          metadata: { path: relativePath, bytes: contentBuffer.byteLength, digest },
        });
      });
      return {
        path: relativePath,
        bytes: contentBuffer.byteLength,
        digest: digestBuffer(contentBuffer),
        created: false,
      };
    }
  }

  async function resolveExistingParentForInspect(
    accountRoot: string,
    relativePath: string,
  ): Promise<{ parent: string; name: string }> {
    const segments = relativePath.split("/").map(assertSegment);
    const name = segments.pop();
    if (!name) throw new WorkspaceError("INVALID_PATH", "Path is invalid");
    let parent = accountRoot;
    for (const segment of segments) {
      const next = path.join(parent, segment);
      const stat = await lstatOrNull(next);
      if (!stat) throw new WorkspaceError("NOT_FOUND", "Parent directory does not exist");
      if (stat.isSymbolicLink()) {
        throw new WorkspaceError("UNSAFE_PATH", "Workspace path contains a symlink");
      }
      if (!stat.isDirectory()) {
        throw new WorkspaceError("UNSAFE_PATH", "Workspace path component is not a directory");
      }
      parent = next;
    }
    const realParent = await realpath(parent);
    if (realParent !== accountRoot && !realParent.startsWith(`${accountRoot}${path.sep}`)) {
      throw new WorkspaceError("UNSAFE_PATH", "Workspace path escapes the account workspace");
    }
    return { parent: realParent, name };
  }

  async function destructiveOperation(options: {
    userId: string;
    context: WorkspaceOperationContext;
    action: "move" | "delete";
    from: string;
    to?: string;
  }): Promise<void> {
    assertActMode(options.context.mode);
    const fromPath = normalizePath(options.from);
    const toPath = options.action === "move" ? normalizePath(options.to ?? "") : undefined;
    if (options.action === "move" && fromPath === toPath) {
      throw new WorkspaceError("CONFLICT", "Source and destination are the same");
    }
    const snapshot = await withAccountLock(options.userId, async () => {
      const { accountRoot } = await accountRootPath(options.userId);
      const fromParent = await resolveExistingParentForInspect(accountRoot, fromPath);
      const source = await assertSafeFile(path.join(fromParent.parent, fromParent.name));
      if (toPath) {
        const destinationTarget = path.join(accountRoot, ...toPath.split("/"));
        const destinationStat = await lstatOrNull(destinationTarget);
        if (destinationStat) {
          throw new WorkspaceError("ALREADY_EXISTS", "Destination already exists");
        }
      }
      const digest = digestBuffer(
        Buffer.from(`${options.action}:${fromPath}:${toPath ?? ""}:${source.digest}`, "utf8"),
      );
      return { accountRoot, source, digest };
    });
    const approval = await requestApproval(options.userId, options.context, {
      kind: "action",
      action: options.action,
      targets: toPath ? [fromPath, toPath] : [fromPath],
      digest: snapshot.digest,
      summary: options.action === "move" ? `Move ${fromPath} to ${toPath}` : `Delete ${fromPath}`,
    });
    await withAccountLock(options.userId, async () => {
      const { accountRoot } = await accountRootPath(options.userId);
      const fromParent = await resolveExistingParentForInspect(accountRoot, fromPath);
      const sourceTarget = path.join(fromParent.parent, fromParent.name);
      const current = await assertSafeFile(sourceTarget);
      const expectedDigest = digestBuffer(
        Buffer.from(`${options.action}:${fromPath}:${toPath ?? ""}:${current.digest}`, "utf8"),
      );
      if (expectedDigest !== approval.digest) {
        throw new WorkspaceError("CONFLICT", "Workspace file changed after approval was requested");
      }
      if (toPath) {
        const destinationTarget = path.join(accountRoot, ...toPath.split("/"));
        if (await lstatOrNull(destinationTarget)) {
          throw new WorkspaceError("ALREADY_EXISTS", "Destination already exists");
        }
      }
      consumeApproval(options.userId, approval.id);
      await createSnapshotLocked(
        options.userId,
        accountRoot,
        options.action === "move" ? `Before moving ${fromPath}` : `Before deleting ${fromPath}`,
      );
      if (options.action === "move" && toPath) {
        const destinationParent = await resolveParent(accountRoot, toPath, true);
        const destinationTarget = path.join(destinationParent.parent, destinationParent.name);
        if (await lstatOrNull(destinationTarget)) {
          throw new WorkspaceError("ALREADY_EXISTS", "Destination already exists");
        }
        await rename(sourceTarget, destinationTarget);
        writeAudit(options.userId, "workspace.file_moved", "workspace_file", fromPath, {
          from: fromPath,
          to: toPath,
          approvalId: approval.id,
        });
        insertActivity(options.userId, {
          conversationId: options.context.conversationId,
          kind: "workspace_change",
          action: "workspace.move",
          status: "complete",
          summary: `Moved ${fromPath} to ${toPath}`,
          metadata: { from: fromPath, to: toPath, approvalId: approval.id },
        });
      } else {
        await unlink(sourceTarget);
        writeAudit(options.userId, "workspace.file_deleted", "workspace_file", fromPath, {
          path: fromPath,
          approvalId: approval.id,
        });
        insertActivity(options.userId, {
          conversationId: options.context.conversationId,
          kind: "workspace_change",
          action: "workspace.delete",
          status: "complete",
          summary: `Deleted ${fromPath}`,
          metadata: { path: fromPath, approvalId: approval.id },
        });
      }
    });
  }

  async function getSummary(userId: string) {
    return withAccountLock(userId, async () => {
      const { accountRoot, mapping } = await accountRootPath(userId);
      const { entries, usage } = await usageForRoot(accountRoot);
      return {
        account: toAccount(mapping),
        usage,
        entries,
        snapshots: listSnapshots(userId),
      };
    });
  }

  async function listWorkspace(options: {
    userId: string;
    mode: ConversationMode;
    path?: string;
  }): Promise<WorkspaceEntry[]> {
    assertReadMode(options.mode);
    const directory = normalizeDirectory(options.path);
    return withAccountLock(options.userId, async () => {
      const { accountRoot } = await accountRootPath(options.userId);
      if (directory) {
        const parent = await resolveExistingParentForInspect(accountRoot, `${directory}/__root__`);
        const stat = await lstatOrNull(parent.parent);
        if (!stat?.isDirectory()) {
          throw new WorkspaceError("NOT_FOUND", "Workspace directory was not found");
        }
      }
      const entries = await scanDirectory(accountRoot);
      if (!directory) return entries.filter((entry) => !entry.path.includes("/"));
      return entries.filter((entry) => {
        if (!entry.path.startsWith(`${directory}/`)) return false;
        return !entry.path.slice(directory.length + 1).includes("/");
      });
    });
  }

  async function readWorkspaceFile(options: {
    userId: string;
    mode: ConversationMode;
    path: string;
  }): Promise<WorkspaceFile> {
    assertReadMode(options.mode);
    const relativePath = normalizePath(options.path);
    return withAccountLock(options.userId, async () => {
      const { accountRoot } = await accountRootPath(options.userId);
      const parent = await resolveExistingParentForInspect(accountRoot, relativePath);
      const target = path.join(parent.parent, parent.name);
      const { stat, digest } = await assertSafeFile(target);
      const content = await readFile(target, "utf8");
      return {
        path: relativePath,
        content,
        size: Number(stat.size),
        updatedAt: stat.mtime.toISOString(),
        digest,
      };
    });
  }

  async function writeWorkspaceFile(options: {
    userId: string;
    context: WorkspaceOperationContext;
    path: string;
    content: string;
    exclusive?: boolean;
  }): Promise<WorkspaceWriteResult> {
    return writeFileInternal({
      userId: options.userId,
      context: options.context,
      path: options.path,
      content: options.content,
      exclusive: options.exclusive ?? false,
    });
  }

  async function moveWorkspaceFile(options: {
    userId: string;
    context: WorkspaceOperationContext;
    from: string;
    to: string;
  }): Promise<void> {
    await destructiveOperation({
      userId: options.userId,
      context: options.context,
      action: "move",
      from: options.from,
      to: options.to,
    });
  }

  async function deleteWorkspaceFile(options: {
    userId: string;
    context: WorkspaceOperationContext;
    path: string;
  }): Promise<void> {
    await destructiveOperation({
      userId: options.userId,
      context: options.context,
      action: "delete",
      from: options.path,
    });
  }

  async function createSnapshot(userId: string, reason: string): Promise<WorkspaceSnapshot> {
    return withAccountLock(userId, async () => {
      const { accountRoot } = await accountRootPath(userId);
      return createSnapshotLocked(userId, accountRoot, reason || "Manual snapshot");
    });
  }

  async function restoreSnapshot(userId: string, snapshotId: string): Promise<WorkspaceSnapshot> {
    return withAccountLock(userId, async () => {
      assertAccountId(userId);
      const row = db
        .select()
        .from(workspaceSnapshots)
        .where(eq(workspaceSnapshots.id, snapshotId))
        .get();
      if (!row) throw new WorkspaceError("NOT_FOUND", "Workspace snapshot was not found");
      if (row.userId !== userId) {
        throw new WorkspaceError("FORBIDDEN", "Workspace snapshot belongs to another account");
      }
      const { accountRoot } = await accountRootPath(userId);
      const snapshotPath = path.join(snapshotsRoot, userId, row.id);
      const snapshotStat = await lstat(snapshotPath).catch(() => null);
      if (!snapshotStat || snapshotStat.isSymbolicLink() || !snapshotStat.isDirectory()) {
        throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace snapshot is unavailable");
      }
      await createSnapshotLocked(userId, accountRoot, `Before restoring snapshot ${row.id}`);
      const temp = `${accountRoot}.restore-${randomUUID()}.tmp`;
      const previous = `${accountRoot}.restore-${randomUUID()}.old`;
      try {
        await mkdir(temp, { mode: 0o700 });
        await copyWorkspaceToSnapshot(snapshotPath, temp);
        await rename(accountRoot, previous);
        await rename(temp, accountRoot);
        await rm(previous, { recursive: true, force: true });
      } catch (error) {
        await rm(temp, { recursive: true, force: true }).catch(() => {});
        if (await lstatOrNull(previous)) {
          await rename(previous, accountRoot).catch(() => {});
        }
        throw error;
      }
      writeAudit(userId, "workspace.snapshot_restored", "workspace_snapshot", row.id, {});
      insertActivity(userId, {
        kind: "snapshot",
        action: "workspace.snapshot.restored",
        status: "complete",
        summary: `Restored snapshot: ${row.reason}`,
        metadata: { snapshotId: row.id },
      });
      return snapshotFromRow(row);
    });
  }

  async function deleteSnapshot(userId: string, snapshotId: string): Promise<void> {
    return withAccountLock(userId, async () => {
      assertAccountId(userId);
      const row = db
        .select()
        .from(workspaceSnapshots)
        .where(eq(workspaceSnapshots.id, snapshotId))
        .get();
      if (!row) throw new WorkspaceError("NOT_FOUND", "Workspace snapshot was not found");
      if (row.userId !== userId) {
        throw new WorkspaceError("FORBIDDEN", "Workspace snapshot belongs to another account");
      }
      const snapshotPath = path.join(snapshotsRoot, userId, row.id);
      const snapshotStat = await lstatOrNull(snapshotPath);
      if (snapshotStat) {
        if (snapshotStat.isSymbolicLink() || !snapshotStat.isDirectory()) {
          throw new WorkspaceError("UNSAFE_PATH", "Workspace snapshot path is unsafe");
        }
        await rm(snapshotPath, { recursive: true, force: true });
      }
      db.delete(workspaceSnapshots)
        .where(and(eq(workspaceSnapshots.id, row.id), eq(workspaceSnapshots.userId, userId)))
        .run();
      writeAudit(userId, "workspace.snapshot_deleted", "workspace_snapshot", row.id, {
        reason: row.reason,
        files: row.fileCount,
        bytes: row.bytes,
      });
      insertActivity(userId, {
        kind: "snapshot",
        action: "workspace.snapshot.deleted",
        status: "complete",
        summary: `Deleted snapshot: ${row.reason}`,
        metadata: { snapshotId: row.id, files: row.fileCount, bytes: row.bytes },
      });
    });
  }

  async function approveApproval(userId: string, approvalId: string): Promise<WorkspaceApproval> {
    assertAccountId(userId);
    const row = approvalRow(approvalId);
    if (!row) throw new WorkspaceError("APPROVAL_NOT_FOUND", "Workspace approval was not found");
    if (row.userId !== userId) {
      throw new WorkspaceError("FORBIDDEN", "Workspace approval belongs to another account");
    }
    if (row.status !== "pending") {
      throw new WorkspaceError("APPROVAL_ALREADY_USED", "Workspace approval is no longer pending");
    }
    const timestamp = now();
    if (row.expiresAt.getTime() <= timestamp.getTime()) {
      db.update(workspaceApprovals)
        .set({ status: "expired", updatedAt: timestamp })
        .where(eq(workspaceApprovals.id, approvalId))
        .run();
      writeAudit(userId, "workspace.approval_expired", "workspace_approval", approvalId, {
        action: row.action,
      });
      throw new WorkspaceError("APPROVAL_EXPIRED", "Workspace approval expired");
    }
    const updated = db
      .update(workspaceApprovals)
      .set({ status: "approved", updatedAt: timestamp })
      .where(
        and(
          eq(workspaceApprovals.id, approvalId),
          eq(workspaceApprovals.userId, userId),
          eq(workspaceApprovals.status, "pending"),
        ),
      )
      .returning()
      .all();
    if (updated.length !== 1) {
      throw new WorkspaceError("APPROVAL_ALREADY_USED", "Workspace approval is no longer pending");
    }
    insertActivity(userId, {
      conversationId: row.conversationId,
      kind: "approval",
      action: "workspace.approval.approved",
      status: "approved",
      summary: `Approved: ${row.summary}`,
      metadata: { approvalId, action: row.action, targets: JSON.parse(row.targetsJson) },
    });
    writeAudit(userId, "workspace.approval_approved", "workspace_approval", approvalId, {
      action: row.action,
      kind: row.kind,
    });
    return toPublicApproval(updated[0] as typeof workspaceApprovals.$inferSelect);
  }

  async function denyApproval(userId: string, approvalId: string): Promise<WorkspaceApproval> {
    assertAccountId(userId);
    const row = approvalRow(approvalId);
    if (!row) throw new WorkspaceError("APPROVAL_NOT_FOUND", "Workspace approval was not found");
    if (row.userId !== userId) {
      throw new WorkspaceError("FORBIDDEN", "Workspace approval belongs to another account");
    }
    if (row.status !== "pending") {
      throw new WorkspaceError("APPROVAL_ALREADY_USED", "Workspace approval is no longer pending");
    }
    const timestamp = now();
    const updated = db
      .update(workspaceApprovals)
      .set({ status: "denied", updatedAt: timestamp })
      .where(
        and(
          eq(workspaceApprovals.id, approvalId),
          eq(workspaceApprovals.userId, userId),
          eq(workspaceApprovals.status, "pending"),
        ),
      )
      .returning()
      .all();
    if (updated.length !== 1) {
      throw new WorkspaceError("APPROVAL_ALREADY_USED", "Workspace approval is no longer pending");
    }
    insertActivity(userId, {
      conversationId: row.conversationId,
      kind: "denial",
      action: "workspace.approval.denied",
      status: "denied",
      summary: `Denied: ${row.summary}`,
      metadata: { approvalId, action: row.action, targets: JSON.parse(row.targetsJson) },
    });
    writeAudit(userId, "workspace.approval_denied", "workspace_approval", approvalId, {
      action: row.action,
      kind: row.kind,
    });
    return toPublicApproval(updated[0] as typeof workspaceApprovals.$inferSelect);
  }

  function revokeTurnGrants(
    userId: string,
    conversationId: string,
    assistantMessageId: string,
  ): void {
    const timestamp = now();
    db.update(workspaceGrants)
      .set({ status: "revoked", updatedAt: timestamp })
      .where(
        and(
          eq(workspaceGrants.userId, userId),
          eq(workspaceGrants.conversationId, conversationId),
          eq(workspaceGrants.assistantMessageId, assistantMessageId),
          inArray(workspaceGrants.status, ["pending", "approved"]),
        ),
      )
      .run();
    const pending = db
      .select({ id: workspaceApprovals.id })
      .from(workspaceApprovals)
      .where(
        and(
          eq(workspaceApprovals.userId, userId),
          eq(workspaceApprovals.conversationId, conversationId),
          eq(workspaceApprovals.assistantMessageId, assistantMessageId),
          eq(workspaceApprovals.status, "pending"),
        ),
      )
      .all();
    if (pending.length > 0) {
      db.update(workspaceApprovals)
        .set({ status: "cancelled", updatedAt: timestamp })
        .where(
          and(
            eq(workspaceApprovals.userId, userId),
            eq(workspaceApprovals.conversationId, conversationId),
            eq(workspaceApprovals.assistantMessageId, assistantMessageId),
            eq(workspaceApprovals.status, "pending"),
          ),
        )
        .run();
    }
  }

  function revokePendingApprovalsForConversation(userId: string, conversationId: string): void {
    const timestamp = now();
    db.update(workspaceGrants)
      .set({ status: "revoked", updatedAt: timestamp })
      .where(
        and(
          eq(workspaceGrants.userId, userId),
          eq(workspaceGrants.conversationId, conversationId),
          inArray(workspaceGrants.status, ["pending", "approved"]),
        ),
      )
      .run();
    db.update(workspaceApprovals)
      .set({ status: "cancelled", updatedAt: timestamp })
      .where(
        and(
          eq(workspaceApprovals.userId, userId),
          eq(workspaceApprovals.conversationId, conversationId),
          eq(workspaceApprovals.status, "pending"),
        ),
      )
      .run();
  }

  async function exportWorkspace(userId: string): Promise<AccountWorkspaceExport> {
    assertAccountId(userId);
    const mapping = accountRow(userId);
    if (!mapping) return { files: [], snapshots: [] };
    if (mapping.state !== "active") {
      throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace account is not active");
    }
    return withAccountLock(userId, async () => {
      const { accountRoot } = await accountRootPath(userId);
      const entries = await scanDirectory(accountRoot);
      const files: AccountWorkspaceExport["files"] = [];
      for (const entry of entries) {
        if (entry.kind !== "file") continue;
        if (files.length >= 1000) {
          throw new WorkspaceError("QUOTA_EXCEEDED", "Workspace has too many files to export");
        }
        const content = await readFile(path.join(accountRoot, entry.path));
        files.push({
          path: entry.path,
          contentBase64: content.toString("base64"),
        });
      }
      const snapshots: AccountWorkspaceExport["snapshots"] = [];
      for (const row of listSnapshotRows(userId)) {
        const snapshotDir = path.join(snapshotsRoot, userId, row.id);
        const stat = await lstat(snapshotDir).catch(() => null);
        if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) {
          throw new WorkspaceError("WORKSPACE_UNAVAILABLE", "Workspace snapshot is unavailable");
        }
        const snapshotEntries = await scanDirectory(snapshotDir);
        const snapshotFiles: AccountWorkspaceExport["snapshots"][number]["files"] = [];
        for (const entry of snapshotEntries) {
          if (entry.kind !== "file") continue;
          if (snapshotFiles.length >= 200) {
            throw new WorkspaceError("QUOTA_EXCEEDED", "Workspace snapshot has too many files");
          }
          const content = await readFile(path.join(snapshotDir, entry.path));
          snapshotFiles.push({ path: entry.path, contentBase64: content.toString("base64") });
        }
        snapshots.push({
          id: row.id,
          reason: row.reason,
          createdAt: row.createdAt.toISOString(),
          files: snapshotFiles,
        });
      }
      writeAudit(userId, "workspace.exported", "workspace", userId, {
        files: files.length,
        snapshots: snapshots.length,
      });
      return { files, snapshots };
    });
  }

  async function importWorkspace(
    userId: string,
    input: AccountWorkspaceExport,
  ): Promise<{ filesImported: number; snapshotsImported: number }> {
    return withAccountLock(userId, async () => {
      const { accountRoot } = await accountRootPath(userId);
      const current = await usageForRoot(accountRoot);
      let totalBytes = current.usage.bytes;
      let filesImported = 0;
      let snapshotsImported = 0;
      for (const file of input.files) {
        const relativePath = normalizePath(file.path);
        const content = Buffer.from(file.contentBase64, "base64");
        if (content.byteLength > limits.fileMaxBytes) {
          throw new WorkspaceError("FILE_TOO_LARGE", "Imported file exceeds the size limit");
        }
        const parent = await resolveParent(accountRoot, relativePath, true);
        const target = path.join(parent.parent, parent.name);
        const existing = await lstatOrNull(target);
        if (existing?.isSymbolicLink()) {
          throw new WorkspaceError("UNSAFE_PATH", "Import path contains a symlink");
        }
        if (existing?.isDirectory()) {
          throw new WorkspaceError("IS_DIRECTORY", "Import path is a directory");
        }
        const existingDigest = existing?.isFile() ? digestBuffer(await readFile(target)) : null;
        const digest = digestBuffer(content);
        if (existingDigest === digest) continue;
        if (existing && existing.nlink !== 1) {
          throw new WorkspaceError("UNSAFE_PATH", "Import path has multiple links");
        }
        const nextBytes = totalBytes - (existing?.size ?? 0) + content.byteLength;
        if (nextBytes > limits.quotaBytes) {
          throw new WorkspaceError("QUOTA_EXCEEDED", "Imported workspace exceeds the quota");
        }
        await writeAtomically(parent.parent, parent.name, target, content);
        totalBytes = nextBytes;
        filesImported += 1;
      }
      const userSnapshotRoot = path.join(snapshotsRoot, userId);
      for (const snapshot of input.snapshots) {
        const existing = listSnapshotRows(userId);
        if (existing.length >= limits.snapshotMaxCount) {
          throw new WorkspaceError("SNAPSHOT_LIMIT", "Workspace snapshot limit is reached");
        }
        const createdAt = new Date(snapshot.createdAt);
        const duplicate = existing.some(
          (row) =>
            row.reason === snapshot.reason.slice(0, SNAPSHOT_REASON_MAX) &&
            row.createdAt.getTime() === createdAt.getTime(),
        );
        if (duplicate) continue;
        const id = randomUUID();
        await mkdir(userSnapshotRoot, { recursive: true, mode: 0o700 });
        await chmod(userSnapshotRoot, 0o700);
        const destination = path.join(userSnapshotRoot, id);
        await mkdir(destination, { mode: 0o700 });
        let fileCount = 0;
        let bytes = 0;
        for (const file of snapshot.files) {
          const relativePath = normalizePath(file.path);
          const content = Buffer.from(file.contentBase64, "base64");
          if (content.byteLength > limits.fileMaxBytes) {
            throw new WorkspaceError(
              "FILE_TOO_LARGE",
              "Imported snapshot file exceeds the size limit",
            );
          }
          const parent = await resolveParent(destination, relativePath, true);
          await writeAtomically(
            parent.parent,
            parent.name,
            path.join(parent.parent, parent.name),
            content,
          );
          fileCount += 1;
          bytes += content.byteLength;
        }
        db.insert(workspaceSnapshots)
          .values({
            id,
            userId,
            reason: snapshot.reason.slice(0, SNAPSHOT_REASON_MAX),
            fileCount,
            bytes,
            createdAt,
          })
          .run();
        snapshotsImported += 1;
      }
      writeAudit(userId, "workspace.imported", "workspace", userId, {
        files: filesImported,
        snapshots: snapshotsImported,
      });
      return { filesImported, snapshotsImported };
    });
  }

  async function retireAccount(userId: string): Promise<void> {
    return withAccountLock(userId, async () => {
      assertAccountId(userId);
      const row = accountRow(userId);
      if (!row) return;
      const timestamp = now();
      db.update(workspaceAccounts)
        .set({ state: "deleting", updatedAt: timestamp })
        .where(eq(workspaceAccounts.accountId, userId))
        .run();
      const accountDir = path.join(dataConfig.workspaceRoot, userId);
      if (await lstatOrNull(accountDir)) {
        await rm(accountDir, { recursive: true, force: true });
      }
      const snapshotDir = path.join(snapshotsRoot, userId);
      if (await lstatOrNull(snapshotDir)) {
        await rm(snapshotDir, { recursive: true, force: true });
      }
      db.update(workspaceAccounts)
        .set({ state: "retired", updatedAt: timestamp, retiredAt: timestamp })
        .where(eq(workspaceAccounts.accountId, userId))
        .run();
      writeAudit(userId, "workspace.account_retired", "workspace_account", userId, {
        uid: row.uid,
        gid: row.gid,
        projectId: row.projectId,
      });
    });
  }

  function ensureNoPendingApproval(userId: string, approvalId: string): void {
    const row = approvalRow(approvalId);
    if (
      row?.userId === userId &&
      row.status === "pending" &&
      row.expiresAt.getTime() <= dueTime()
    ) {
      db.update(workspaceApprovals)
        .set({ status: "expired", updatedAt: now() })
        .where(eq(workspaceApprovals.id, approvalId))
        .run();
    }
  }

  return {
    limits,
    getSummary,
    listWorkspace,
    readWorkspaceFile,
    writeWorkspaceFile,
    moveWorkspaceFile,
    deleteWorkspaceFile,
    createSnapshot,
    listSnapshots,
    restoreSnapshot,
    deleteSnapshot,
    approveApproval,
    denyApproval,
    revokeTurnGrants,
    revokePendingApprovalsForConversation,
    exportWorkspace,
    importWorkspace,
    retireAccount,
    recordActivity: insertActivity,
    updateActivity,
    listActivity,
    writeAudit,
    ensureNoPendingApproval,
    accountDirectory: async (userId: string) => (await accountRootPath(userId)).accountRoot,
    ensureAccount: async (userId: string) =>
      toAccount(await accountRootPath(userId).then((r) => r.mapping)),
  };
}
