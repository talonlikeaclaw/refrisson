import { useState } from "react";
import { AuthApiError, generateRecoveryCodes } from "../lib/authApi";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { AlertIcon, CheckIcon, CopyIcon, KeyIcon } from "./Icons";
import { InlineConfirm } from "./InlineConfirm";

export function SettingsRecoveryPanel() {
  const [confirming, setConfirming] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");

  async function generate() {
    setGenerating(true);
    setError(null);
    setCopyStatus("");
    try {
      const generated = await generateRecoveryCodes();
      setCodes(generated);
      setConfirming(false);
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(
        cause instanceof AuthApiError
          ? cause.message
          : "Recovery codes could not be created. Try again.",
      );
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
          <ul className="recovery-codes" aria-label="Recovery codes">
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
          </div>
          {copyStatus ? (
            <p className="settings-feedback" role="status">
              <span>{copyStatus}</span>
            </p>
          ) : null}
        </>
      ) : null}
      {confirming ? (
        <InlineConfirm
          message="Generate new recovery codes? Any unused codes stop working."
          confirmLabel="Generate codes"
          busy={generating}
          onConfirm={() => void generate()}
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
      {codes ? (
        <p className="settings-feedback" role="status">
          <CheckIcon />
          <span>Save these codes in a safe place. They will not be shown again.</span>
        </p>
      ) : null}
    </section>
  );
}
