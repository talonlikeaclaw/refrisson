import { useRef, useState } from "react";
import { importMemoriesFile } from "../lib/exportApi";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { AlertIcon, CheckIcon, ShareIcon } from "./Icons";

export function SettingsExportPanel() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setStatus(null);
    setError(null);
    try {
      const result = await importMemoriesFile(file);
      setStatus(
        `Imported ${result.imported} ${result.imported === 1 ? "memory" : "memories"}` +
          (result.skipped > 0 ? `; ${result.skipped} already present and skipped.` : "."),
      );
    } catch (cause: unknown) {
      if (redirectIfUnauthorized(cause)) return;
      setError(cause instanceof Error ? cause.message : "Import failed.");
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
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
                <a
                  className="button button--quiet button--compact"
                  href="/api/memories/export?format=json"
                  download
                >
                  Memories (JSON)
                </a>
                <a
                  className="button button--quiet button--compact"
                  href="/api/memories/export?format=markdown"
                  download
                >
                  Memories (Markdown)
                </a>
              </div>
            </div>
            <p className="settings-item__meta">
              JSON restores into Refrisson; Markdown is for reading or archiving elsewhere.
            </p>
          </li>
          <li className="settings-item">
            <div className="settings-item__head">
              <span className="settings-item__title">Full account archive</span>
              <div className="settings-item__actions">
                <a
                  className="button button--quiet button--compact"
                  href="/api/account/export"
                  download
                >
                  Full account export
                </a>
              </div>
            </div>
            <p className="settings-item__meta">
              Memories, notes, inbox captures, non-incognito chats, and audit events.
            </p>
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
                  disabled={busy}
                  onClick={() => fileInput.current?.click()}
                >
                  {busy ? "Importing…" : "Import memories file"}
                </button>
              </div>
            </div>
            <p className="settings-item__meta">
              Accepts a JSON or Markdown memories export. Memories already present are skipped.
            </p>
          </li>
        </ul>
        <input
          ref={fileInput}
          type="file"
          accept=".json,.md,text/markdown,application/json"
          hidden
          disabled={busy}
          onChange={(event) => void onFile(event.target.files?.[0])}
        />
      </div>
      {status ? (
        <p className="memory-saved" role="status">
          <CheckIcon />
          <span>{status}</span>
        </p>
      ) : null}
      {error ? (
        <div className="settings-inline-error" role="alert">
          <p className="form-error">
            <AlertIcon />
            <span>{error}</span>
          </p>
        </div>
      ) : null}
    </section>
  );
}
