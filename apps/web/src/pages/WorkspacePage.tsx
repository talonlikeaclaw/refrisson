import {
  type Activity,
  WORKSPACE_SNAPSHOT_MAX_COUNT,
  type WorkspaceEntry,
  type WorkspaceFile,
  type WorkspaceSnapshot,
  type WorkspaceSummaryResponse,
} from "@refrisson/shared";
import { useEffect, useState } from "react";
import { AlertIcon, HistoryIcon, RefreshIcon, WorkspaceIcon } from "../components/Icons";
import { LiquidButton } from "../components/LiquidControls";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { formatDateTime } from "../lib/chat";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import {
  createWorkspaceSnapshot,
  deleteWorkspaceSnapshot,
  getWorkspaceFile,
  getWorkspaceSummary,
  listActivity,
  requestPasskeyStepUp,
  restoreWorkspaceSnapshot,
} from "../lib/workspaceApi";

const activityLabels: Record<string, string> = {
  tool_call: "Tool call",
  approval: "Approval",
  denial: "Denied",
  workspace_change: "Workspace change",
  snapshot: "Snapshot",
};

const actionLabels: Record<string, string> = {
  "workspace.snapshot.created": "Snapshot created",
  "workspace.snapshot.restored": "Snapshot restored",
  "workspace.snapshot.deleted": "Snapshot deleted",
  "workspace.create": "Created file",
  "workspace.write": "Updated file",
  "workspace.move": "Moved file",
  "workspace.delete": "Deleted file",
  "workspace.approval.turn_grant": "Requested write grant",
  "workspace.approval.overwrite": "Requested overwrite approval",
  "workspace.approval.move": "Requested move approval",
  "workspace.approval.delete": "Requested delete approval",
  "workspace.approval.approved": "Approved action",
  "workspace.approval.denied": "Denied action",
  "workspace.approval.expired": "Approval expired",
};

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
}

function fileKind(entry: WorkspaceEntry): string {
  return entry.kind === "directory" ? "Directory" : formatBytes(entry.size);
}

function activityLabel(activity: Activity): string {
  return actionLabels[activity.action] ?? activity.action.replaceAll(/[._]/g, " ");
}

export function WorkspacePage() {
  const refreshSignal = useAppRefreshSignal();
  const [summary, setSummary] = useState<WorkspaceSummaryResponse | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<WorkspaceFile | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [snapshotReason, setSnapshotReason] = useState("");

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey and refreshSignal trigger reloads.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    Promise.all([getWorkspaceSummary(controller.signal), listActivity(50, controller.signal)])
      .then(([nextSummary, nextActivity]) => {
        if (controller.signal.aborted) return;
        setSummary(nextSummary);
        setActivity(nextActivity.activities);
        setSelectedPath((current) => {
          if (current && nextSummary.entries.some((entry) => entry.path === current))
            return current;
          return nextSummary.entries.find((entry) => entry.kind === "file")?.path ?? null;
        });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setLoadError(cause instanceof Error ? cause.message : "Could not load the workspace.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey, refreshSignal]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshSignal reloads the selected file.
  useEffect(() => {
    if (!selectedPath) {
      setSelectedFile(null);
      setFileError(null);
      return undefined;
    }
    const controller = new AbortController();
    setFileLoading(true);
    setFileError(null);
    getWorkspaceFile(selectedPath, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setSelectedFile(response.file);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setFileError(cause instanceof Error ? cause.message : "Could not read this file.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setFileLoading(false);
      });
    return () => controller.abort();
  }, [selectedPath, refreshSignal]);

  function reload(): void {
    setReloadKey((current) => current + 1);
  }

  async function handleCreateSnapshot() {
    setBusyAction("create");
    setActionError(null);
    try {
      await createWorkspaceSnapshot(snapshotReason.trim() || "Manual snapshot");
      setSnapshotReason("");
      reload();
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setActionError(cause instanceof Error ? cause.message : "Could not create a snapshot.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRestoreSnapshot(snapshot: WorkspaceSnapshot) {
    setBusyAction(`restore:${snapshot.id}`);
    setActionError(null);
    try {
      await requestPasskeyStepUp();
      await restoreWorkspaceSnapshot(snapshot.id);
      reload();
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setActionError(cause instanceof Error ? cause.message : "Could not restore the snapshot.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteSnapshot(snapshot: WorkspaceSnapshot) {
    setBusyAction(`delete:${snapshot.id}`);
    setActionError(null);
    try {
      await requestPasskeyStepUp();
      await deleteWorkspaceSnapshot(snapshot.id);
      reload();
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setActionError(cause instanceof Error ? cause.message : "Could not delete the snapshot.");
    } finally {
      setBusyAction(null);
    }
  }

  const files = summary?.entries ?? [];
  const snapshots = summary?.snapshots ?? [];
  const snapshotLimitReached = snapshots.length >= WORKSPACE_SNAPSHOT_MAX_COUNT;

  return (
    <section className="page-scroll workspace-page" aria-label="Workspace">
      <div className="page-column page-column--wide workspace-column">
        <header className="workspace-header">
          <div className="workspace-header__title">
            <span className="panel__icon" aria-hidden="true">
              <WorkspaceIcon />
            </span>
            <div>
              <h2>Workspace</h2>
              <p>
                Private files for this account. The assistant can read them in Plan mode and write
                them in Act mode after your approval.
              </p>
            </div>
          </div>
          <LiquidButton
            variant="quiet"
            size="md"
            icon={<RefreshIcon />}
            onClick={reload}
            disabled={loading}
          >
            Refresh
          </LiquidButton>
        </header>

        {loading && !summary ? (
          <section className="panel" role="status" aria-label="Loading workspace">
            <span className="skeleton skeleton--short" />
            <span className="skeleton skeleton--bubble" />
          </section>
        ) : loadError && !summary ? (
          <section className="panel workspace-error" role="alert">
            <p className="form-error">
              <AlertIcon />
              <span>{loadError}</span>
            </p>
            <button
              type="button"
              className="button button--primary button--compact"
              onClick={reload}
            >
              Try again
            </button>
          </section>
        ) : summary ? (
          <>
            <section className="panel workspace-stats" aria-label="Workspace usage">
              <div>
                <span className="workspace-stat__label">Files</span>
                <strong>{summary.usage.files}</strong>
              </div>
              <div>
                <span className="workspace-stat__label">Storage</span>
                <strong>
                  {formatBytes(summary.usage.bytes)} / {formatBytes(summary.usage.quotaBytes)}
                </strong>
              </div>
              <div>
                <span className="workspace-stat__label">Snapshots</span>
                <strong>
                  {snapshots.length} / {WORKSPACE_SNAPSHOT_MAX_COUNT}
                </strong>
              </div>
              <div>
                <span className="workspace-stat__label">Account IDs</span>
                <strong>
                  UID {summary.account.uid} · Project {summary.account.projectId}
                </strong>
              </div>
            </section>

            {actionError ? (
              <div className="settings-inline-error workspace-action-error" role="alert">
                <p className="form-error">
                  <AlertIcon />
                  <span>{actionError}</span>
                </p>
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={() => setActionError(null)}
                >
                  Dismiss
                </button>
              </div>
            ) : null}

            <div className="workspace-grid">
              <section className="panel workspace-files" aria-labelledby="workspace-files-title">
                <div className="panel__head">
                  <span className="panel__icon" aria-hidden="true">
                    <WorkspaceIcon />
                  </span>
                  <h3 id="workspace-files-title">Files</h3>
                </div>
                {files.length === 0 ? (
                  <p className="settings-empty">
                    No files yet. Ask the assistant in Act mode to create one.
                  </p>
                ) : (
                  <ul className="workspace-file-list" aria-label="Workspace files">
                    {files.map((entry) => {
                      const isFile = entry.kind === "file";
                      return (
                        <li key={entry.path}>
                          <button
                            type="button"
                            className={`workspace-file${entry.path === selectedPath ? " is-selected" : ""}`}
                            onClick={() => {
                              if (isFile) setSelectedPath(entry.path);
                            }}
                            disabled={!isFile}
                            aria-pressed={isFile ? entry.path === selectedPath : undefined}
                          >
                            <span className="workspace-file__path">{entry.path}</span>
                            <span className="workspace-file__meta">
                              {fileKind(entry)} · {formatDateTime(entry.updatedAt)}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="panel workspace-reader" aria-labelledby="workspace-reader-title">
                <div className="panel__head">
                  <span className="panel__icon" aria-hidden="true">
                    <HistoryIcon />
                  </span>
                  <h3 id="workspace-reader-title">
                    {selectedFile ? selectedFile.path : "File preview"}
                  </h3>
                </div>
                {fileLoading ? (
                  <div className="settings-loading" role="status" aria-label="Loading file">
                    <span className="skeleton skeleton--short" />
                    <span className="skeleton skeleton--bubble" />
                  </div>
                ) : fileError ? (
                  <p className="form-error">
                    <AlertIcon />
                    <span>{fileError}</span>
                  </p>
                ) : selectedFile ? (
                  <>
                    <p className="workspace-reader__meta">
                      {formatBytes(selectedFile.size)} · updated{" "}
                      {formatDateTime(selectedFile.updatedAt)} · sha256{" "}
                      <code>{selectedFile.digest.slice(0, 12)}</code>
                    </p>
                    <pre className="workspace-reader__content">{selectedFile.content}</pre>
                  </>
                ) : (
                  <p className="settings-empty">Select a text file to preview it here.</p>
                )}
              </section>
            </div>

            <section
              className="panel workspace-snapshots"
              aria-labelledby="workspace-snapshots-title"
            >
              <div className="panel__head">
                <span className="panel__icon" aria-hidden="true">
                  <HistoryIcon />
                </span>
                <h3 id="workspace-snapshots-title">Snapshots</h3>
              </div>
              <p className="workspace-panel__hint">
                Trusted copies made before destructive workspace changes. Up to{" "}
                {WORKSPACE_SNAPSHOT_MAX_COUNT} are kept; restoring or deleting one requires your
                passkey.
              </p>
              <div className="workspace-snapshot-form">
                <label className="sr-only" htmlFor="snapshot-reason">
                  Snapshot label
                </label>
                <input
                  id="snapshot-reason"
                  className="input"
                  type="text"
                  value={snapshotReason}
                  maxLength={200}
                  onChange={(event) => setSnapshotReason(event.target.value)}
                  placeholder="Optional snapshot label"
                  disabled={snapshotLimitReached}
                />
                <button
                  type="button"
                  className="button button--primary button--compact"
                  onClick={() => void handleCreateSnapshot()}
                  disabled={busyAction !== null || snapshotLimitReached}
                >
                  {busyAction === "create" ? "Creating…" : "Create snapshot"}
                </button>
              </div>
              {snapshotLimitReached ? (
                <p className="workspace-panel__hint workspace-snapshot-limit">
                  Snapshot limit reached. Delete a snapshot to make room for another.
                </p>
              ) : null}
              {snapshots.length === 0 ? (
                <p className="settings-empty">No snapshots yet.</p>
              ) : (
                <ul className="settings-list workspace-snapshot-list">
                  {snapshots.map((snapshot) => (
                    <li key={snapshot.id} className="settings-item workspace-snapshot">
                      <div className="workspace-snapshot__copy">
                        <span className="settings-item__title">{snapshot.reason}</span>
                        <span className="settings-item__meta">
                          {formatDateTime(snapshot.createdAt)} · {snapshot.files} files ·{" "}
                          {formatBytes(snapshot.bytes)}
                        </span>
                      </div>
                      <div className="workspace-snapshot__actions">
                        <button
                          type="button"
                          className="button button--quiet button--compact"
                          onClick={() => void handleRestoreSnapshot(snapshot)}
                          disabled={busyAction !== null}
                          aria-label={`Restore snapshot ${snapshot.reason}`}
                        >
                          {busyAction === `restore:${snapshot.id}` ? "Restoring…" : "Restore"}
                        </button>
                        <button
                          type="button"
                          className="button button--danger button--compact"
                          onClick={() => void handleDeleteSnapshot(snapshot)}
                          disabled={busyAction !== null}
                          aria-label={`Delete snapshot ${snapshot.reason}`}
                        >
                          {busyAction === `delete:${snapshot.id}` ? "Deleting…" : "Delete"}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section
              className="panel workspace-activity"
              aria-labelledby="workspace-activity-title"
            >
              <div className="panel__head">
                <span className="panel__icon" aria-hidden="true">
                  <HistoryIcon />
                </span>
                <h3 id="workspace-activity-title">Activity</h3>
              </div>
              {activity.length === 0 ? (
                <p className="settings-empty">No workspace or tool activity yet.</p>
              ) : (
                <ul className="settings-list" aria-label="Workspace activity">
                  {activity.map((item) => (
                    <li key={item.id} className="settings-item workspace-activity__item">
                      <div className="settings-item__head">
                        <span className="settings-item__title">{activityLabel(item)}</span>
                        <time className="audit-time" dateTime={item.createdAt}>
                          {formatDateTime(item.createdAt)}
                        </time>
                      </div>
                      <span className="settings-item__meta">
                        {activityLabels[item.kind] ?? item.kind} · {item.status} · {item.summary}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        ) : null}
      </div>
    </section>
  );
}
