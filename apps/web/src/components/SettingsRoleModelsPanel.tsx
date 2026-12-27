import type {
  ModelProvider,
  ModelRole,
  RoleModelSelection,
  ThinkingLevel,
} from "@refrisson/shared";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { getModelCatalog, getSettings, saveSettings } from "../lib/settingsApi";
import { AlertIcon, ChatIcon, CheckIcon } from "./Icons";
import { GlassSelect } from "./liquid-glass/glass-select";
import { modelOptionLabel, providerLabel, thinkingLevelOptions } from "./SettingsModelPanel";

const roleRows: readonly { role: ModelRole; label: string; hint: string }[] = [
  { role: "chat", label: "Chat", hint: "Act mode conversations" },
  { role: "planning", label: "Planning", hint: "Plan mode conversations" },
  { role: "skills", label: "Skills", hint: "Skill and workflow tasks" },
  { role: "support", label: "Support", hint: "Titles, compaction, and memory proposals" },
];

const roleThinkingOptions = [
  { value: "default", label: "Account default" },
  ...thinkingLevelOptions.filter((option) => option.value !== "auto"),
];

interface RoleDraft {
  provider: string;
  model: string;
  thinkingLevel: ThinkingLevel | null;
}

type RoleDrafts = Record<ModelRole, RoleDraft>;

const DEFAULT_PROVIDER = "default";
const DEFAULT_MODEL = "default";

function emptyDraft(): RoleDraft {
  return { provider: DEFAULT_PROVIDER, model: DEFAULT_MODEL, thinkingLevel: null };
}

function emptyDrafts(): RoleDrafts {
  return {
    chat: emptyDraft(),
    planning: emptyDraft(),
    skills: emptyDraft(),
    support: emptyDraft(),
  };
}

function draftFromSelection(selection: RoleModelSelection): RoleDraft {
  if (!selection.provider || !selection.model) {
    return {
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      thinkingLevel: selection.thinkingLevel,
    };
  }
  return {
    provider: selection.provider,
    model: selection.model,
    thinkingLevel: selection.thinkingLevel,
  };
}

function selectionFromDraft(draft: RoleDraft): RoleModelSelection {
  if (draft.provider === DEFAULT_PROVIDER || draft.model === DEFAULT_MODEL) {
    return { provider: null, model: null, thinkingLevel: draft.thinkingLevel };
  }
  return {
    provider: draft.provider,
    model: draft.model,
    thinkingLevel: draft.thinkingLevel,
  };
}

export function SettingsRoleModelsPanel() {
  const refreshSignal = useAppRefreshSignal();
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [drafts, setDrafts] = useState<RoleDrafts>(emptyDrafts);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const providerEntries = useMemo(() => {
    const entries = providers.map((provider) => ({
      ...provider,
      models: [...provider.models],
    }));
    for (const row of roleRows) {
      const draft = drafts[row.role];
      if (draft.provider === DEFAULT_PROVIDER) continue;
      let entry = entries.find((provider) => provider.provider === draft.provider);
      if (!entry) {
        entry = {
          provider: draft.provider,
          name: draft.provider,
          credentialConfigured: false,
          models: [],
        };
        entries.push(entry);
      }
      if (
        draft.model !== DEFAULT_MODEL &&
        !entry.models.some((model) => model.id === draft.model)
      ) {
        entry.models = [
          ...entry.models,
          {
            id: draft.model,
            name: draft.model,
            contextWindow: null,
            maxOutputTokens: null,
            cost: null,
          },
        ];
      }
    }
    return entries;
  }, [drafts, providers]);

  const providerOptions = useMemo(
    () => [
      { value: DEFAULT_PROVIDER, label: "Account default" },
      ...providerEntries.map((provider) => ({
        value: provider.provider,
        label: providerLabel(provider),
      })),
    ],
    [providerEntries],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey and refreshSignal trigger the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    setStatus(null);
    setError(null);
    Promise.allSettled([getSettings(controller.signal), getModelCatalog(controller.signal)])
      .then(([settingsResult, catalogResult]) => {
        if (controller.signal.aborted) return;
        if (settingsResult.status === "fulfilled") {
          const roleModels = settingsResult.value.settings.roleModels;
          setDrafts({
            chat: draftFromSelection(roleModels.chat),
            planning: draftFromSelection(roleModels.planning),
            skills: draftFromSelection(roleModels.skills),
            support: draftFromSelection(roleModels.support),
          });
        } else {
          const cause = settingsResult.reason;
          if (redirectIfUnauthorized(cause)) return;
          setLoadError(cause instanceof Error ? cause.message : "Could not load role models.");
        }
        if (catalogResult.status === "fulfilled") {
          setProviders(catalogResult.value.providers);
        } else {
          const cause = catalogResult.reason;
          if (redirectIfUnauthorized(cause)) return;
          if (settingsResult.status === "fulfilled") {
            setLoadError(
              cause instanceof Error && cause.message.length > 0
                ? cause.message
                : "The model catalog is unavailable.",
            );
          }
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey, refreshSignal]);

  function modelOptionsFor(draft: RoleDraft) {
    if (draft.provider === DEFAULT_PROVIDER) {
      return [{ value: DEFAULT_MODEL, label: "Account default" }];
    }
    const provider = providerEntries.find((entry) => entry.provider === draft.provider);
    const models = provider?.models ?? [];
    return models.map((model) => ({
      value: model.id,
      label: modelOptionLabel(model.id, model.name),
    }));
  }

  function updateDraft(role: ModelRole, update: Partial<RoleDraft>) {
    setDrafts((current) => ({
      ...current,
      [role]: { ...current[role], ...update },
    }));
    setStatus(null);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const response = await saveSettings({
        roleModels: {
          chat: selectionFromDraft(drafts.chat),
          planning: selectionFromDraft(drafts.planning),
          skills: selectionFromDraft(drafts.skills),
          support: selectionFromDraft(drafts.support),
        },
      });
      const roleModels = response.settings.roleModels;
      setDrafts({
        chat: draftFromSelection(roleModels.chat),
        planning: draftFromSelection(roleModels.planning),
        skills: draftFromSelection(roleModels.skills),
        support: draftFromSelection(roleModels.support),
      });
      setStatus("Role models saved.");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(cause instanceof Error ? cause.message : "Could not save role models.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="role-models-title" id="role-models">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <ChatIcon />
        </span>
        <h3 id="role-models-title">Role models</h3>
      </div>
      <p>
        Set a provider, model, or thinking level for each role. Unset fields use the account
        default.
      </p>

      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading role models">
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
      ) : (
        <form className="settings-form" onSubmit={handleSave}>
          <div className="role-models-list">
            {roleRows.map(({ role, label, hint }) => {
              const draft = drafts[role];
              const models = modelOptionsFor(draft);
              return (
                <section
                  className="role-models-row"
                  key={role}
                  aria-labelledby={`role-model-${role}-title`}
                >
                  <div className="role-models-row__intro">
                    <h4 className="role-models-row__title" id={`role-model-${role}-title`}>
                      {label}
                    </h4>
                    <p className="role-models-row__hint">{hint}</p>
                  </div>
                  <div className="role-models-row__fields">
                    <div className="role-models-field">
                      <GlassSelect
                        className="w-full"
                        disabled={saving}
                        label="Provider"
                        onValueChange={(value) => {
                          if (!value) return;
                          if (value === DEFAULT_PROVIDER) {
                            updateDraft(role, {
                              provider: DEFAULT_PROVIDER,
                              model: DEFAULT_MODEL,
                            });
                            return;
                          }
                          const provider = providerEntries.find(
                            (entry) => entry.provider === value,
                          );
                          const nextModel =
                            draft.provider === value && draft.model !== DEFAULT_MODEL
                              ? draft.model
                              : (provider?.models[0]?.id ?? DEFAULT_MODEL);
                          updateDraft(role, {
                            provider: value,
                            model: nextModel ?? DEFAULT_MODEL,
                          });
                        }}
                        options={providerOptions}
                        placeholder="Account default"
                        tempo="quick"
                        value={draft.provider}
                      />
                    </div>
                    <div className="role-models-field">
                      <GlassSelect
                        className="w-full"
                        disabled={
                          saving || draft.provider === DEFAULT_PROVIDER || models.length === 0
                        }
                        label="Model"
                        onValueChange={(value) => {
                          if (!value) return;
                          updateDraft(role, { model: value });
                        }}
                        options={models}
                        placeholder="Account default"
                        tempo="quick"
                        value={
                          draft.provider === DEFAULT_PROVIDER
                            ? DEFAULT_MODEL
                            : models.some((option) => option.value === draft.model)
                              ? draft.model
                              : (models[0]?.value ?? null)
                        }
                      />
                    </div>
                    <div className="role-models-field role-models-field--thinking">
                      <GlassSelect
                        className="w-full"
                        disabled={saving}
                        label="Thinking level"
                        onValueChange={(value) => {
                          updateDraft(role, {
                            thinkingLevel:
                              value && value !== "default" ? (value as ThinkingLevel) : null,
                          });
                        }}
                        options={roleThinkingOptions}
                        placeholder="Account default"
                        tempo="quick"
                        value={draft.thinkingLevel ?? "default"}
                      />
                    </div>
                  </div>
                </section>
              );
            })}
          </div>
          <p className="form-hint">
            Thinking levels clamp to what the selected model supports. Role changes apply to new
            turns.
          </p>
          <div className="panel__actions">
            <button type="submit" className="button button--primary" disabled={saving}>
              {saving ? "Saving…" : "Save role models"}
            </button>
          </div>
        </form>
      )}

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
