import { type FormEvent, useEffect, useState } from "react";
import { authClient } from "../lib/authClient";
import { formatDateTime } from "../lib/chat";
import { passkeyErrorMessage } from "../lib/passkeyErrors";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, CheckIcon, KeyIcon, PlusIcon } from "./Icons";
import { InlineConfirm } from "./InlineConfirm";
import { LiquidButton, LiquidInput } from "./LiquidControls";

interface PasskeyItem {
  id: string;
  name?: string | null;
  createdAt?: string | Date;
  backedUp?: boolean;
}

export function SettingsPasskeysPanel({
  active,
  refreshSignal,
}: {
  active: boolean;
  refreshSignal: number;
}) {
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
    if (!active) return undefined;
    let ignore = false;
    setLoading(true);
    setLoadError(null);
    authClient.passkey
      .listUserPasskeys()
      .then((result) => {
        if (ignore) return;
        if (result.error) {
          if (redirectIfUnauthorized(result.error)) return;
          setLoadError(userErrorMessage(result.error, "Could not load passkeys."));
          return;
        }
        setPasskeys((result.data ?? []) as PasskeyItem[]);
      })
      .catch((cause: unknown) => {
        if (!ignore) setLoadError(userErrorMessage(cause, "Could not load passkeys."));
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [active, reloadKey, refreshSignal]);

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
        setError(passkeyErrorMessage(result.error, "Passkey could not be added."));
        return;
      }
      setName("");
      setStatus("Passkey added.");
      setReloadKey((current) => current + 1);
    } catch (cause) {
      setError(userErrorMessage(cause, "Passkey could not be added. Try again."));
    } finally {
      setAdding(false);
    }
  }

  async function handleDelete(id: string): Promise<void> {
    if (passkeys.length <= 1) return;
    setDeletingId(id);
    setError(null);
    setStatus(null);
    try {
      const result = await authClient.passkey.deletePasskey({ id });
      if (result.error) {
        if (redirectIfUnauthorized(result.error)) return;
        const message = userErrorMessage(result.error, "Passkey could not be removed.");
        setError(message);
        throw new Error(message);
      }
      setConfirmDeleteId(null);
      setPasskeys((current) => current.filter((passkey) => passkey.id !== id));
      setStatus("Passkey removed.");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      const message = userErrorMessage(cause, "Passkey could not be removed. Try again.");
      setError(message);
      throw new Error(message);
    } finally {
      setDeletingId(null);
    }
  }

  const onlyOne = passkeys.length <= 1;

  return (
    <section className="panel" id="passkeys" aria-labelledby="passkeys-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <KeyIcon />
        </span>
        <h3 id="passkeys-title">Passkeys</h3>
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
                    onConfirm={() => handleDelete(passkey.id)}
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
            clearLabel="Clear passkey name"
            disabled={adding}
            id="passkey-name"
            maxLength={80}
            name="passkeyName"
            onValueChange={(value) => {
              setName(value);
              setStatus(null);
            }}
            placeholder="Laptop"
            type="text"
            value={name}
          />
        </div>
        <LiquidButton disabled={adding} icon={<PlusIcon />} size="lg" type="submit">
          {adding ? "Waiting for passkey…" : "Add passkey"}
        </LiquidButton>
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
