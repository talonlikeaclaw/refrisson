import { useEffect, useRef, useState } from "react";
import { generateRecoveryCodes } from "../lib/authApi";
import { resolvedActionColor } from "../lib/actionColor";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, CheckIcon, CopyIcon, KeyIcon } from "./Icons";
import { InlineConfirm } from "./InlineConfirm";
import { Checkbox } from "./liquid-glass/controls/Checkbox";

export function SettingsRecoveryPanel() {
  const codesRef = useRef<HTMLUListElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [codesSaved, setCodesSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");

  useEffect(() => {
    if (!copyStatus) return undefined;
    const timer = window.setTimeout(() => setCopyStatus(""), 2500);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  async function generate(): Promise<void> {
    setGenerating(true);
    setError(null);
    setCopyStatus("");
    try {
      const generated = await generateRecoveryCodes();
      setCodes(generated);
      setCodesSaved(false);
      setConfirming(false);
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      const message = userErrorMessage(cause, "Recovery codes could not be created. Try again.");
      setError(message);
      throw new Error(message);
    } finally {
      setGenerating(false);
    }
  }

  async function copy() {
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopyStatus("Recovery codes copied.");
    } catch {
      setCopyStatus("Could not copy. Select the codes and copy them manually.");
    }
  }

  function selectAllCodes() {
    const node = codesRef.current;
    if (!node) return;
    const selection = window.getSelection();
    if (!selection) {
      setCopyStatus("Select the codes and copy them manually.");
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
    setCopyStatus("All codes selected. Copy them now.");
  }

  return (
    <section className="panel" id="recovery" aria-labelledby="recovery-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <KeyIcon />
        </span>
        <h3 id="recovery-title">Recovery codes</h3>
      </div>
      <p>
        Recovery codes sign you in if you lose your passkey. Each code works once. Generating new
        codes replaces any unused codes.
      </p>
      {codes ? (
        <>
          <ul
            ref={codesRef}
            className="recovery-codes liquid-recovery-codes"
            aria-label="Recovery codes"
          >
            {codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
          <div className="panel__actions">
            <button
              type="button"
              className="button button--quiet button--compact"
              onClick={() => void copy()}
            >
              <CopyIcon />
              <span>Copy all codes</span>
            </button>
            <button
              type="button"
              className="button button--quiet button--compact"
              onClick={selectAllCodes}
            >
              Select all codes
            </button>
          </div>
          {copyStatus ? (
            <p className="settings-feedback" role="status">
              <span>{copyStatus}</span>
            </p>
          ) : null}
          <div className="auth-check liquid-checkbox">
            <Checkbox
              checked={codesSaved}
              color={resolvedActionColor()}
              label="I saved these codes in a safe place."
              onChange={setCodesSaved}
            />
          </div>
          <p className="settings-feedback" role="status">
            <CheckIcon />
            <span>Save these codes in a safe place. They will not be shown again.</span>
          </p>
        </>
      ) : null}
      {confirming ? (
        <InlineConfirm
          message="Generate new recovery codes? Any unused codes stop working."
          confirmLabel="Generate codes"
          busy={generating}
          onConfirm={() => generate()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <div className="panel__actions">
          <button
            type="button"
            className="button button--primary button--compact"
            onClick={() => setConfirming(true)}
            disabled={generating}
          >
            {generating ? "Generating…" : codes ? "Generate new codes" : "Generate recovery codes"}
          </button>
        </div>
      )}
      {error ? (
        <p className="form-error" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </p>
      ) : null}
    </section>
  );
}
