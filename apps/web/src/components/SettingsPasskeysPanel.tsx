import { type FormEvent, useEffect, useState } from "react";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { authClient } from "../lib/authClient";
import { formatDateTime } from "../lib/chat";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { AlertIcon, CheckIcon, KeyIcon, PlusIcon } from "./Icons";
import { InlineConfirm } from "./InlineConfirm";
import { LiquidInput } from "./LiquidControls";

interface PasskeyItem {
  id: string;
  name?: string | null;
  createdAt?: string | Date;
  backedUp?: boolean;
}

export function SettingsPasskeysPanel() {
  const refreshSignal = useAppRefreshSignal();
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the list request.
  useEffect(() => {
    let ignore = false;
    setLoading(true);
    setLoadError(null);
    authClient.passkey
      .listUserPasskeys()
      .then((result) => {
        if (ignore) return;
        if (result.error) {
          if (redirectIfUnauthorized(result.error)) return;
          setLoadError(result.error.message ?? "Could not load passkeys.");
          return;
        }
        setPasskeys((result.data ?? []) as PasskeyItem[]);
      })
      .catch(() => {
        if (!ignore) setLoadError("Could not load passkeys.");
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [reloadKey, refreshSignal]);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAdding(true);
    setError(null);
    setStatus(null);
    try {
      const result = await authClient.passkey.addPasskey({
        name: name.trim() || "New passkey",
      });
      if (result.error) {
        if (redirectIfUnauthorized(result.error)) return;
        const code = "code" in result.error ? result.error.code : undefined;
        setError(
          code === "REGISTRATION_CANCELLED"
            ? "Passkey setup was cancelled."
            : (result.error.message ?? "Passkey could not be added."),
        );
        return;
      }
      setName("");
      setStatus("Passkey added.");
      setReloadKey((current) => current + 1);
    } catch {
      setError("Passkey could not be added. Try again.");
    } finally {
      setAdding(false);
    }
  }

  async function handleDelete(id: string) {
    if (passkeys.length <= 1) return;
    setDeletingId(id);
    setError(null);
    setStatus(null);
    try {
      const result = await authClient.passkey.deletePasskey({ id });
      if (result.error) {
        if (redirectIfUnauthorized(result.error)) return;
        setError(result.error.message ?? "Passkey could not be removed.");
        return;
      }
      setConfirmDeleteId(null);
      setPasskeys((current) => current.filter((passkey) => passkey.id !== id));
      setStatus("Passkey removed.");
    } catch {
      setError("Passkey could not be removed. Try again.");
    } finally {
      setDeletingId(null);
    }
  }

  const onlyOne = passkeys.length <= 1;

  return (
    <section className="panel" aria-labelledby="passkeys-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <KeyIcon />
        </span>
        <h2 id="passkeys-title">Passkeys</h2>
      </div>
      <p>Passkeys sign you in on this and other devices. Keep at least one saved.</p>

      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading passkeys">
          <span className="skeleton skeleton--short" />
          <span className="skeleton skeleton--bubble" />
        </div>
      ) : loadError ? (
        <div className="settings-inline-error" role="alert">
          <p className="form-error">
            <AlertIcon />
            <span>{loadError}</span>
          </p>
          <button
            type="button"
            className="button button--primary button--compact"
            onClick={() => setReloadKey((current) => current + 1)}
          >
            Try again
          </button>
        </div>
      ) : passkeys.length === 0 ? (
        <p className="settings-empty">No passkeys saved yet.</p>
      ) : (
        <ul className="settings-list">
          {passkeys.map((passkey) => (
            <li key={passkey.id} className="settings-item">
              <div className="settings-item__head">
                <span className="settings-item__title">{passkey.name?.trim() || "Passkey"}</span>
                {passkey.backedUp ? (
                  <span className="settings-badge">Synced across devices</span>
                ) : null}
              </div>
              {passkey.createdAt ? (
                <p className="settings-item__meta">
                  <span>
                    Added{" "}
                    <time dateTime={String(passkey.createdAt)}>
                      {formatDateTime(passkey.createdAt)}
                    </time>
                  </span>
                </p>
              ) : null}
              <div className="settings-item__actions">
                {onlyOne ? (
                  <p className="form-hint">Add another passkey before removing this one.</p>
                ) : confirmDeleteId === passkey.id ? (
                  <InlineConfirm
                    message="Remove this passkey?"
                    confirmLabel="Remove"
                    busy={deletingId === passkey.id}
                    onConfirm={() => void handleDelete(passkey.id)}
                    onCancel={() => setConfirmDeleteId(null)}
                  />
                ) : (
                  <button
                    type="button"
                    className="button button--danger button--compact"
                    onClick={() => {
                      setError(null);
                      setStatus(null);
                      setConfirmDeleteId(passkey.id);
                    }}
                  >
                    Remove
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <form className="settings-form settings-form--inline" onSubmit={handleAdd}>
        <div className="settings-field">
          <label htmlFor="passkey-name">Passkey name</label>
          <LiquidInput
            autoComplete="off"
            disabled={adding}
            id="passkey-name"
            maxLength={80}
            name="passkeyName"
            onValueChange={setName}
            placeholder="Laptop"
            type="text"
            value={name}
          />
        </div>
        <button type="submit" className="button button--primary" disabled={adding}>
          <PlusIcon />
          <span>{adding ? "Waiting for passkey…" : "Add passkey"}</span>
        </button>
      </form>

      {status ? (
        <p className="settings-feedback" role="status">
          <CheckIcon />
          <span>{status}</span>
        </p>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </p>
      ) : null}
    </section>
  );
}
