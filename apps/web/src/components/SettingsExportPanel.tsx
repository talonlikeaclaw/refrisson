import { useRef, useState } from "react";
import { ApiError } from "../lib/conversationApi";
import { importMemoriesFile } from "../lib/exportApi";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, CheckIcon, ShareIcon } from "./Icons";

type ExportKind = "memories-json" | "memories-markdown" | "account";

const exportLabels: Record<ExportKind, string> = {
  "memories-json": "Memories (JSON)",
  "memories-markdown": "Memories (Markdown)",
  account: "Full account export",
};

export function SettingsExportPanel() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<{
    scope: "memories" | "account" | "import";
    tone: "success" | "error";
    message: string;
  } | null>(null);

  async function handleExport(kind: ExportKind) {
    if (exporting) return;
    setExporting(kind);
    setFeedback(null);
    const url =
      kind === "memories-json"
        ? "/api/memories/export?format=json"
        : kind === "memories-markdown"
          ? "/api/memories/export?format=markdown"
          : "/api/account/export";
    const scope = kind === "account" ? "account" : "memories";
    try {
      const response = await fetch(url, { credentials: "same-origin" });
      if (!response.ok) {
        let message =
          response.status === 401 ? "Sign in to continue." : "The export could not be created.";
        try {
          const body: unknown = await response.json();
          if (typeof body === "object" && body !== null) {
            const bodyMessage =
              "error" in body && typeof body.error === "string"
                ? body.error
                : "message" in body && typeof body.message === "string"
                  ? body.message
                  : null;
            if (bodyMessage?.trim()) message = bodyMessage;
          }
        } catch {
          // Keep the status-based message when the response is not JSON.
        }
        const error = new ApiError(message, response.status);
        if (redirectIfUnauthorized(error)) return;
        throw error;
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") ?? "";
      const match = /filename="?([^";]+)"?/i.exec(disposition);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = match?.[1] ?? "refrisson-export";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setFeedback({
        scope,
        tone: "success",
        message: `${exportLabels[kind]} downloaded.`,
      });
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setFeedback({
        scope,
        tone: "error",
        message: userErrorMessage(
          cause,
          "The export could not be created. Check your connection and try again.",
        ),
      });
    } finally {
      setExporting(null);
    }
  }

  function handleFileSelect(file: File | undefined) {
    if (!file) return;
    setSelectedFile(file);
    setFeedback(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  function cancelImport() {
    setSelectedFile(null);
    setFeedback(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function confirmImport() {
    if (!selectedFile || importing) return;
    setImporting(true);
    setFeedback(null);
    try {
      const result = await importMemoriesFile(selectedFile);
      setFeedback({
        scope: "import",
        tone: "success",
        message:
          `Imported ${result.imported} ${result.imported === 1 ? "memory" : "memories"}` +
          (result.skipped > 0 ? `, ${result.skipped} already present and skipped.` : "."),
      });
      setSelectedFile(null);
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setFeedback({
        scope: "import",
        tone: "error",
        message: userErrorMessage(cause, "Import failed. Check the file and try again."),
      });
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  function renderFeedback(scope: "memories" | "account" | "import") {
    if (!feedback || feedback.scope !== scope) return null;
    return feedback.tone === "error" ? (
      <p className="form-error" role="alert">
        <AlertIcon />
        <span>{feedback.message}</span>
      </p>
    ) : (
      <p className="settings-feedback" role="status">
        <CheckIcon />
        <span>{feedback.message}</span>
      </p>
    );
  }

  return (
    <section className="panel" id="data-export" aria-labelledby="data-export-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <ShareIcon />
        </span>
        <h3 id="data-export-title">Export and import</h3>
      </div>
      <p>
        Download your memories or a full account archive, and import a memories file back. Exports
        never include credentials, passkeys, or recovery codes.
      </p>
      <div className="settings-subsection">
        <h4>Export</h4>
        <ul className="settings-list">
          <li className="settings-item">
            <div className="settings-item__head">
              <span className="settings-item__title">Memories</span>
              <div className="settings-item__actions">
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  disabled={exporting !== null}
                  onClick={() => void handleExport("memories-json")}
                >
                  {exporting === "memories-json" ? "Exporting…" : "Memories (JSON)"}
                </button>
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  disabled={exporting !== null}
                  onClick={() => void handleExport("memories-markdown")}
                >
                  {exporting === "memories-markdown" ? "Exporting…" : "Memories (Markdown)"}
                </button>
              </div>
            </div>
            <p className="settings-item__meta">
              JSON restores into Refrisson. Markdown is for reading or archiving elsewhere.
            </p>
            {renderFeedback("memories")}
          </li>
          <li className="settings-item">
            <div className="settings-item__head">
              <span className="settings-item__title">Full account archive</span>
              <div className="settings-item__actions">
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  disabled={exporting !== null}
                  onClick={() => void handleExport("account")}
                >
                  {exporting === "account" ? "Exporting…" : "Full account export"}
                </button>
              </div>
            </div>
            <p className="settings-item__meta">
              Memories, notes, inbox captures, non-incognito chats, and audit events.
            </p>
            {renderFeedback("account")}
          </li>
        </ul>
      </div>
      <div className="settings-subsection">
        <h4>Import</h4>
        <ul className="settings-list">
          <li className="settings-item">
            <div className="settings-item__head">
              <span className="settings-item__title">Memories file</span>
              <div className="settings-item__actions">
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  disabled={importing || selectedFile !== null}
                  onClick={() => fileInput.current?.click()}
                >
                  {importing ? "Importing…" : "Import memories file"}
                </button>
              </div>
            </div>
            <p className="settings-item__meta">
              Accepts a JSON or Markdown memories export. Memories already present are skipped.
            </p>
            {selectedFile ? (
              <div className="invite-result">
                <p className="settings-item__title">{selectedFile.name}</p>
                <p className="form-hint">
                  Selected file. Importing adds memories from this file. Existing memories are
                  skipped. Notes and chats do not change.
                </p>
                <div className="panel__actions">
                  <button
                    type="button"
                    className="button button--primary button--compact"
                    disabled={importing}
                    onClick={() => void confirmImport()}
                  >
                    {importing ? "Importing…" : "Confirm import"}
                  </button>
                  <button
                    type="button"
                    className="button button--quiet button--compact"
                    disabled={importing}
                    onClick={cancelImport}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : null}
            {renderFeedback("import")}
          </li>
        </ul>
        <input
          ref={fileInput}
          type="file"
          accept=".json,.md,text/markdown,application/json"
          hidden
          disabled={importing}
          onChange={(event) => handleFileSelect(event.target.files?.[0])}
        />
      </div>
    </section>
  );
}
