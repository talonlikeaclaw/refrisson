import { useState } from "react";
import { clearClientCaches } from "../lib/cache";
import { deleteAccount } from "../lib/exportApi";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, TrashIcon } from "./Icons";
import { InlineConfirm } from "./InlineConfirm";

export function SettingsDeleteAccountPanel() {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete(): Promise<void> {
    setDeleting(true);
    setError(null);
    try {
      await deleteAccount();
      await clearClientCaches();
      window.location.assign("/sign-in");
    } catch (cause: unknown) {
      if (redirectIfUnauthorized(cause)) return;
      const message = userErrorMessage(cause, "Could not delete this account.");
      setError(message);
      throw new Error(message);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="panel" id="delete-account" aria-labelledby="delete-account-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <TrashIcon />
        </span>
        <h3 id="delete-account-title">Delete account</h3>
      </div>
      <p>
        Download a full account export first. Deleting your account removes its conversations,
        memories, notes, credentials, settings, and vault. This action cannot be undone.
      </p>
      <div className="panel__actions">
        {confirming ? (
          <InlineConfirm
            message="Delete this account permanently? This removes all account data and cannot be undone."
            confirmLabel="Delete account permanently"
            slideInstruction="Slide to delete account permanently"
            busy={deleting}
            onConfirm={handleDelete}
            onCancel={() => setConfirming(false)}
          />
        ) : (
          <button
            type="button"
            className="button button--danger button--compact"
            disabled={deleting}
            onClick={() => {
              setError(null);
              setConfirming(true);
            }}
          >
            <TrashIcon />
            <span>{deleting ? "Deleting…" : "Delete account"}</span>
          </button>
        )}
      </div>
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
