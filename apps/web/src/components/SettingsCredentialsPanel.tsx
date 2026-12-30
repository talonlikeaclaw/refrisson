import type { ProviderCredentialMetadata } from "@refrisson/shared";
import { type FormEvent, useEffect, useState } from "react";
import { requestScopedRefresh } from "../lib/appRefresh";
import { formatDateTime } from "../lib/chat";
import { ApiError } from "../lib/conversationApi";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import {
  deleteProviderCredential,
  listProviderCredentials,
  saveProviderCredential,
  testProviderCredential,
} from "../lib/settingsApi";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, CheckIcon, ChevronIcon, KeyIcon } from "./Icons";
import { InlineConfirm } from "./InlineConfirm";
import { LiquidInput } from "./LiquidControls";
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuGroup,
  GlassMenuItem,
  GlassMenuLabel,
  GlassMenuTrigger,
} from "./liquid-glass/glass-menu";

const providerPresetGroups: readonly {
  label: string;
  options: readonly { provider: string; label: string }[];
}[] = [
  {
    label: "OpenCode",
    options: [
      { provider: "opencode-go", label: "OpenCode Go" },
      { provider: "opencode", label: "OpenCode Zen" },
    ],
  },
  {
    label: "Model providers",
    options: [
      { provider: "anthropic", label: "Anthropic" },
      { provider: "openai", label: "OpenAI" },
      { provider: "google", label: "Google Gemini" },
      { provider: "xai", label: "xAI" },
      { provider: "deepseek", label: "DeepSeek" },
      { provider: "mistral", label: "Mistral" },
      { provider: "groq", label: "Groq" },
      { provider: "cerebras", label: "Cerebras" },
      { provider: "together", label: "Together" },
      { provider: "fireworks", label: "Fireworks" },
      { provider: "moonshotai", label: "Moonshot AI" },
      { provider: "minimax", label: "MiniMax" },
      { provider: "zai", label: "Z.AI" },
      { provider: "nvidia", label: "NVIDIA" },
      { provider: "huggingface", label: "Hugging Face" },
    ],
  },
  {
    label: "Gateways",
    options: [
      { provider: "openrouter", label: "OpenRouter" },
      { provider: "vercel-ai-gateway", label: "Vercel AI Gateway" },
    ],
  },
  {
    label: "Search",
    options: [{ provider: "brave", label: "Brave Search" }],
  },
];

const providerPresetOptions = providerPresetGroups.flatMap((group) => group.options);

export function SettingsCredentialsPanel({
  active,
  refreshSignal,
}: {
  active: boolean;
  refreshSignal: number;
}) {
  const [credentials, setCredentials] = useState<ProviderCredentialMetadata[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [provider, setProvider] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    scope: string;
    tone: "success" | "error";
    message: string;
  } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the fetch.
  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    listProviderCredentials(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setCredentials(response.credentials);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setLoadError(userErrorMessage(cause, "Could not load credentials."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, reloadKey, refreshSignal]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedProvider = provider.trim();
    const trimmedKey = apiKey.trim();
    if (!trimmedProvider || trimmedKey.length < 4) {
      setFeedback({
        scope: "save",
        tone: "error",
        message: "Enter a provider and an API key.",
      });
      return;
    }
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(trimmedProvider)) {
      setFeedback({
        scope: "save",
        tone: "error",
        message:
          "Provider must be a lowercase name using letters, digits, dots, underscores, or hyphens.",
      });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await saveProviderCredential({
        provider: trimmedProvider,
        apiKey: trimmedKey,
      });
      setProvider("");
      setApiKey("");
      setFeedback({
        scope: "save",
        tone: "success",
        message: `Saved ${saved.provider} credential ending in ${saved.lastFour}.`,
      });
      requestScopedRefresh("providers");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setFeedback({
        scope: "save",
        tone: "error",
        message: userErrorMessage(cause, "The credential could not be saved."),
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTest(id: string) {
    setTestingId(id);
    setFeedback(null);
    try {
      const result = await testProviderCredential(id);
      setFeedback({
        scope: id,
        tone: "success",
        message: `Test passed for ${result.provider} ending in ${result.lastFour}.`,
      });
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setFeedback({
        scope: id,
        tone: "error",
        message: userErrorMessage(cause, "The credential test failed."),
      });
    } finally {
      setTestingId(null);
    }
  }

  async function handleDelete(id: string): Promise<void> {
    setDeletingId(id);
    setFeedback(null);
    try {
      await deleteProviderCredential(id);
      setConfirmDeleteId(null);
      setCredentials((current) => current.filter((credential) => credential.id !== id));
      setFeedback({ scope: "list", tone: "success", message: "Credential removed." });
      requestScopedRefresh("providers");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      const message = userErrorMessage(cause, "The credential could not be removed.");
      setFeedback({ scope: id, tone: "error", message });
      throw new Error(message);
    } finally {
      setDeletingId(null);
    }
  }

  function renderFeedback(scope: string) {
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
    <section className="panel" aria-labelledby="provider-title" id="provider-credentials">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <KeyIcon />
        </span>
        <h3 id="provider-title">Provider credentials</h3>
      </div>
      <p>
        Each account stores its own encrypted provider credential. Only the last four characters are
        shown after saving.
      </p>

      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading credentials">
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
      ) : credentials.length === 0 ? (
        <p className="settings-empty">No provider credentials saved yet.</p>
      ) : (
        <ul className="settings-list">
          {credentials.map((credential) => (
            <li key={credential.id} className="settings-item">
              <div className="settings-item__head">
                <span className="settings-item__title">{credential.provider}</span>
                <span className="settings-item__secret">•••• {credential.lastFour}</span>
              </div>
              <p className="settings-item__meta">
                <span>
                  Added{" "}
                  <time dateTime={credential.createdAt}>
                    {formatDateTime(credential.createdAt)}
                  </time>
                </span>
                <span>
                  Last used{" "}
                  {credential.lastUsedAt ? (
                    <time dateTime={credential.lastUsedAt}>
                      {formatDateTime(credential.lastUsedAt)}
                    </time>
                  ) : (
                    "Never"
                  )}
                </span>
                <span>Key version {credential.keyVersion}</span>
              </p>
              <div className="settings-item__actions">
                {confirmDeleteId === credential.id ? (
                  <InlineConfirm
                    message={`Remove the ${credential.provider} credential?`}
                    confirmLabel="Remove"
                    busy={deletingId === credential.id}
                    onConfirm={() => handleDelete(credential.id)}
                    onCancel={() => setConfirmDeleteId(null)}
                  />
                ) : (
                  <>
                    {credential.provider !== "brave" && credential.provider !== "searxng" ? (
                      <button
                        type="button"
                        className="button button--quiet button--compact"
                        onClick={() => void handleTest(credential.id)}
                        disabled={testingId === credential.id}
                      >
                        {testingId === credential.id ? "Testing…" : "Test"}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="button button--danger button--compact"
                      onClick={() => {
                        setFeedback(null);
                        setConfirmDeleteId(credential.id);
                      }}
                    >
                      Remove
                    </button>
                  </>
                )}
              </div>
              {renderFeedback(credential.id)}
            </li>
          ))}
        </ul>
      )}

      {renderFeedback("list")}

      <form className="settings-form" onSubmit={handleSave}>
        <div className="settings-form__grid">
          <div className="settings-field">
            <span id="provider-preset-label">Provider preset</span>
            <GlassMenu tempo="quick">
              <GlassMenuTrigger
                aria-labelledby="provider-preset-label"
                className="provider-preset-trigger settings-menu-trigger"
                disabled={saving}
              >
                <span>
                  {providerPresetOptions.find((option) => option.provider === provider)?.label ??
                    "Choose a provider"}
                </span>
                <ChevronIcon />
              </GlassMenuTrigger>
              <GlassMenuContent
                align="start"
                side="bottom"
                className="provider-preset-menu settings-menu-content"
              >
                {providerPresetGroups.map((group) => (
                  <GlassMenuGroup key={group.label}>
                    <GlassMenuLabel>{group.label}</GlassMenuLabel>
                    {group.options.map((option) => (
                      <GlassMenuItem
                        key={option.provider}
                        onSelect={() => {
                          setProvider(option.provider);
                          setFeedback((current) => (current?.scope === "save" ? null : current));
                        }}
                      >
                        <span>{option.label}</span>
                        <span className="provider-preset-option__id">{option.provider}</span>
                      </GlassMenuItem>
                    ))}
                  </GlassMenuGroup>
                ))}
              </GlassMenuContent>
            </GlassMenu>
          </div>
          <div className="settings-field">
            <label htmlFor="credential-provider">Provider</label>
            <LiquidInput
              autoCapitalize="none"
              autoComplete="off"
              clearLabel="Clear provider"
              disabled={saving}
              id="credential-provider"
              inputMode="text"
              list="provider-options"
              maxLength={64}
              name="provider"
              onValueChange={(value) => {
                setProvider(value);
                setFeedback((current) => (current?.scope === "save" ? null : current));
              }}
              pattern="[a-z0-9][a-z0-9._-]*"
              placeholder="opencode-go"
              required
              spellCheck={false}
              title="Lowercase letters, digits, dots, underscores, or hyphens"
              type="text"
              value={provider}
            />
          </div>
          <div className="settings-field">
            <label htmlFor="credential-api-key">API key</label>
            <LiquidInput
              autoCapitalize="none"
              autoComplete="off"
              clearLabel="Clear API key"
              disabled={saving}
              id="credential-api-key"
              minLength={4}
              name="apiKey"
              onValueChange={(value) => {
                setApiKey(value);
                setFeedback((current) => (current?.scope === "save" ? null : current));
              }}
              placeholder="Paste key"
              required
              spellCheck={false}
              type="password"
              value={apiKey}
            />
          </div>
        </div>
        <datalist id="provider-options">
          {providerPresetOptions.map((option) => (
            <option key={option.provider} value={option.provider} />
          ))}
        </datalist>
        <p className="form-hint">
          Saving an existing provider replaces its key. Keys are encrypted and never shown again.
          Brave Search needs a key here. SearXNG is configured on the server and does not need one.
        </p>
        <div className="panel__actions">
          <button type="submit" className="button button--primary" disabled={saving}>
            {saving ? "Saving…" : "Save credential"}
          </button>
        </div>
        {renderFeedback("save")}
      </form>
    </section>
  );
}
