import type { Conversation, ModelProvider, ModelSelection, ThinkingLevel } from "@refrisson/shared";
import type { Dispatch, FormEvent, KeyboardEvent, RefObject, SetStateAction } from "react";
import {
  formatModelOptionMeta,
  formatThinkingLevel,
  modelSelectionKey,
  thinkingLevelLabels,
  thinkingLevelValues,
} from "../../lib/chat";
import { ChevronIcon, IncognitoIcon, SearchIcon, SendIcon, StopIcon } from "../Icons";
import { LiquidButton, LiquidButtonGroup, LiquidButtonGroupItem } from "../LiquidControls";
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuGroup,
  GlassMenuItem,
  GlassMenuLabel,
  GlassMenuRadioGroup,
  GlassMenuRadioItem,
  GlassMenuTrigger,
} from "../liquid-glass/glass-menu";
import {
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverDescription,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from "../liquid-glass/glass-popover";

type ModelMeta = ModelProvider["models"][number];

export interface ChatComposerProps {
  composerCollapsed: boolean;
  composerTall: boolean;
  handleSubmit: (event: FormEvent<HTMLFormElement>) => void;
  searchEnabled: boolean;
  autoApproveActive: boolean;
  incognitoActive: boolean;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  input: string;
  setComposerDraft: (value: string) => void;
  handleComposerKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  online: boolean;
  selectionLoading: boolean;
  selectionUnavailable: boolean;
  toolsToggleLabel: string;
  toolsToggleTitle: string;
  setComposerCollapsed: Dispatch<SetStateAction<boolean>>;
  saveComposerCollapsed: (value: boolean) => void;
  status: "idle" | "streaming";
  handleStop: () => void;
  composerDisabled: boolean;
  toggleSearchEnabled: () => void;
  handleToggleIncognito: () => void;
  modelMenuOpen: boolean;
  setModelMenuOpen: Dispatch<SetStateAction<boolean>>;
  effectiveModelLabel: string;
  effectiveModel: ModelSelection | null;
  modelSaving: boolean;
  currentModelValue: string;
  handleModelChange: (value: string) => void;
  favoriteModelOptions: Array<{ provider: ModelProvider; model: ModelMeta }>;
  defaultModel: ModelSelection | null;
  defaultModelMeta: ModelMeta | null;
  modelMenuProviders: ModelProvider[];
  expandedProviders: Set<string> | null;
  defaultExpandedProviders: Set<string>;
  setExpandedProviders: Dispatch<SetStateAction<Set<string> | null>>;
  thinkingMenuOpen: boolean;
  setThinkingMenuOpen: Dispatch<SetStateAction<boolean>>;
  effectiveThinkingLabel: string;
  effectiveThinkingLevel: ThinkingLevel | null;
  thinkingSaving: boolean;
  currentThinkingValue: string;
  handleThinkingChange: (value: string) => void;
  defaultThinkingLevel: ThinkingLevel | null;
  contextChipLabel: string;
  chatContextPercent: number | null;
  contextUsageDescription: string;
  effectiveModelMeta: ModelMeta | null;
  activeConversation: Conversation | null;
  selectedId: string | null;
  messages: readonly unknown[];
  compacting: boolean;
  handleCompactContext: () => void;
  contextStatus: string | null;
}

export function ChatComposer(props: ChatComposerProps) {
  const {
    activeConversation,
    autoApproveActive,
    chatContextPercent,
    compacting,
    composerCollapsed,
    composerDisabled,
    composerRef,
    composerTall,
    contextChipLabel,
    contextStatus,
    contextUsageDescription,
    currentModelValue,
    currentThinkingValue,
    defaultExpandedProviders,
    defaultModel,
    defaultModelMeta,
    defaultThinkingLevel,
    effectiveModel,
    effectiveModelLabel,
    effectiveModelMeta,
    effectiveThinkingLabel,
    effectiveThinkingLevel,
    expandedProviders,
    favoriteModelOptions,
    handleCompactContext,
    handleComposerKeyDown,
    handleModelChange,
    handleStop,
    handleSubmit,
    handleThinkingChange,
    handleToggleIncognito,
    incognitoActive,
    input,
    messages,
    modelMenuOpen,
    modelMenuProviders,
    modelSaving,
    online,
    saveComposerCollapsed,
    searchEnabled,
    selectedId,
    selectionLoading,
    selectionUnavailable,
    setComposerCollapsed,
    setComposerDraft,
    setExpandedProviders,
    setModelMenuOpen,
    setThinkingMenuOpen,
    status,
    thinkingMenuOpen,
    thinkingSaving,
    toggleSearchEnabled,
    toolsToggleLabel,
    toolsToggleTitle,
  } = props;
  return (
    <div className="composer-wrap">
      <form
        className={`composer${composerCollapsed ? " composer--collapsed" : ""}${
          composerTall ? " composer--tall" : ""
        }`}
        onSubmit={handleSubmit}
        aria-label="Message composer"
      >
        {searchEnabled || incognitoActive || autoApproveActive ? (
          <div className="composer__active-modes" role="status" aria-live="polite">
            {searchEnabled ? (
              <span className="composer__active-mode composer__active-mode--search">
                Web search on
              </span>
            ) : null}
            {incognitoActive ? (
              <span className="composer__active-mode composer__active-mode--incognito">
                Incognito on
              </span>
            ) : null}
            {autoApproveActive ? (
              <span className="composer__active-mode composer__active-mode--auto">
                Auto-approve on
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="composer__row">
          <label className="sr-only" htmlFor="chat-message">
            Message
          </label>
          <textarea
            ref={composerRef}
            id="chat-message"
            className="composer__input"
            value={input}
            onChange={(event) => setComposerDraft(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder={online ? "Ask anything" : "Draft while offline"}
            rows={1}
            maxLength={20000}
            disabled={selectionLoading || selectionUnavailable}
          />
          <div className="composer__actions">
            <LiquidButton
              className={`composer__toggle${
                composerCollapsed && (searchEnabled || incognitoActive) ? " is-active" : ""
              }`}
              aria-label={toolsToggleLabel}
              aria-expanded={!composerCollapsed}
              aria-controls="composer-extra"
              icon={<ChevronIcon />}
              iconOnly
              size="md"
              title={toolsToggleTitle}
              variant="quiet"
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                const next = !composerCollapsed;
                setComposerCollapsed(next);
                saveComposerCollapsed(next);
              }}
            />
            {status === "streaming" ? (
              <LiquidButton
                aria-label="Stop reply"
                icon={<StopIcon />}
                iconOnly
                onClick={() => void handleStop()}
                size="md"
                type="button"
              />
            ) : (
              <LiquidButton
                aria-label="Send message"
                disabled={input.trim().length === 0 || composerDisabled}
                icon={<SendIcon />}
                iconOnly
                size="md"
                type="submit"
              />
            )}
          </div>
        </div>
        <div className="composer__extra" id="composer-extra">
          <div className="composer__tools">
            <LiquidButtonGroup aria-label="Chat tools" size="md" tone="surface">
              <LiquidButtonGroupItem
                aria-label="Web search"
                aria-pressed={searchEnabled}
                className={`composer-tool composer-tool--search${searchEnabled ? " is-active" : ""}`}
                disabled={composerDisabled}
                onClick={toggleSearchEnabled}
              >
                <SearchIcon />
                <span>Web search</span>
                <span className="search-toggle__state" aria-hidden="true">
                  {searchEnabled ? "On" : "Off"}
                </span>
              </LiquidButtonGroupItem>
              <LiquidButtonGroupItem
                aria-label={incognitoActive ? "Turn off incognito chat" : "Start incognito chat"}
                aria-pressed={incognitoActive}
                className={`composer-tool composer-tool--incognito${incognitoActive ? " is-active" : ""}`}
                disabled={composerDisabled}
                onClick={() => void handleToggleIncognito()}
              >
                <IncognitoIcon />
                <span>Incognito</span>
                <span className="search-toggle__state" aria-hidden="true">
                  {incognitoActive ? "On" : "Off"}
                </span>
              </LiquidButtonGroupItem>
            </LiquidButtonGroup>
          </div>
          <div className="composer__meta">
            <div className="composer__meta-row">
              <GlassMenu open={modelMenuOpen} tempo="quick" onOpenChange={setModelMenuOpen}>
                <GlassMenuTrigger asChild>
                  <button
                    type="button"
                    className="model-chip model-chip--button"
                    aria-label={`Change chat model, current model ${effectiveModelLabel}`}
                    title={
                      effectiveModel
                        ? `Model: ${effectiveModel.provider}/${effectiveModel.model}`
                        : "Default model"
                    }
                    disabled={status === "streaming" || modelSaving || selectionLoading}
                  >
                    <span>{effectiveModelLabel}</span>
                    <ChevronIcon />
                  </button>
                </GlassMenuTrigger>
                <GlassMenuContent align="end" side="top" className="model-menu">
                  <div className="model-menu__scroll">
                    <GlassMenuRadioGroup
                      value={currentModelValue}
                      onValueChange={(value) => void handleModelChange(value)}
                    >
                      {favoriteModelOptions.length > 0 ? (
                        <GlassMenuGroup className="model-menu__group">
                          <GlassMenuLabel>Favorites</GlassMenuLabel>
                          {favoriteModelOptions.map(({ provider, model }) => (
                            <GlassMenuRadioItem
                              key={`favorite-${provider.provider}/${model.id}`}
                              value={modelSelectionKey({
                                provider: provider.provider,
                                model: model.id,
                              })}
                              className="model-option"
                            >
                              <span className="model-option__text">
                                <span className="model-option__name">{model.name}</span>
                                <span className="model-option__meta">
                                  {provider.name} · {formatModelOptionMeta(model)}
                                </span>
                              </span>
                            </GlassMenuRadioItem>
                          ))}
                        </GlassMenuGroup>
                      ) : null}
                      <GlassMenuGroup className="model-menu__group">
                        <GlassMenuLabel>Account</GlassMenuLabel>
                        <GlassMenuRadioItem value="default" className="model-option">
                          <span className="model-option__text">
                            <span className="model-option__name">Account default</span>
                            <span className="model-option__meta">
                              {defaultModel
                                ? `Uses ${defaultModel.provider}/${defaultModel.model}`
                                : "Uses the account default model"}
                              {defaultModelMeta
                                ? ` · ${formatModelOptionMeta(defaultModelMeta)}`
                                : ""}
                            </span>
                          </span>
                        </GlassMenuRadioItem>
                      </GlassMenuGroup>
                      {modelMenuProviders.map((provider) => {
                        const expanded = (expandedProviders ?? defaultExpandedProviders).has(
                          provider.provider,
                        );
                        return (
                          <GlassMenuGroup key={provider.provider} className="model-menu__group">
                            <GlassMenuItem
                              aria-expanded={expanded}
                              className={`model-menu__toggle${expanded ? " is-expanded" : ""}`}
                              closeOnSelect={false}
                              onSelect={(event) => {
                                event.preventDefault();
                                setExpandedProviders((current) => {
                                  const next = new Set(current ?? defaultExpandedProviders);
                                  if (next.has(provider.provider)) {
                                    next.delete(provider.provider);
                                  } else {
                                    next.add(provider.provider);
                                  }
                                  return next;
                                });
                              }}
                            >
                              <span className="model-option__text">
                                <span className="model-option__name">{provider.name}</span>
                                <span className="model-option__meta">
                                  {provider.models.length}{" "}
                                  {provider.models.length === 1 ? "model" : "models"}
                                  {provider.credentialConfigured ? "" : " · credential needed"}
                                </span>
                              </span>
                              <ChevronIcon className="model-menu__chevron" />
                            </GlassMenuItem>
                            {expanded
                              ? provider.models.map((model) => (
                                  <GlassMenuRadioItem
                                    key={`${provider.provider}/${model.id}`}
                                    value={modelSelectionKey({
                                      provider: provider.provider,
                                      model: model.id,
                                    })}
                                    className="model-option"
                                  >
                                    <span className="model-option__text">
                                      <span className="model-option__name">{model.name}</span>
                                      <span className="model-option__meta">
                                        {formatModelOptionMeta(model)}
                                      </span>
                                    </span>
                                  </GlassMenuRadioItem>
                                ))
                              : null}
                          </GlassMenuGroup>
                        );
                      })}
                    </GlassMenuRadioGroup>
                  </div>
                </GlassMenuContent>
              </GlassMenu>
              <GlassMenu open={thinkingMenuOpen} tempo="quick" onOpenChange={setThinkingMenuOpen}>
                <GlassMenuTrigger asChild>
                  <button
                    type="button"
                    className="thinking-chip"
                    aria-label={`Change thinking level, current level ${effectiveThinkingLabel}`}
                    title={
                      effectiveThinkingLevel
                        ? `Thinking level: ${thinkingLevelLabels[effectiveThinkingLevel]}`
                        : "Thinking level: Auto (account default)"
                    }
                    disabled={status === "streaming" || thinkingSaving || selectionLoading}
                  >
                    <span>{effectiveThinkingLabel}</span>
                    <ChevronIcon />
                  </button>
                </GlassMenuTrigger>
                <GlassMenuContent align="end" side="top" className="thinking-menu">
                  <GlassMenuRadioGroup
                    value={currentThinkingValue}
                    onValueChange={(value) => void handleThinkingChange(value)}
                  >
                    <GlassMenuGroup className="model-menu__group">
                      <GlassMenuLabel>Thinking level</GlassMenuLabel>
                      <GlassMenuRadioItem value="default" className="model-option">
                        <span className="model-option__text">
                          <span className="model-option__name">Account default</span>
                          <span className="model-option__meta">
                            Uses {formatThinkingLevel(defaultThinkingLevel)}
                          </span>
                        </span>
                      </GlassMenuRadioItem>
                      {thinkingLevelValues.map((level) => (
                        <GlassMenuRadioItem key={level} value={level} className="model-option">
                          <span className="model-option__text">
                            <span className="model-option__name">{thinkingLevelLabels[level]}</span>
                          </span>
                        </GlassMenuRadioItem>
                      ))}
                    </GlassMenuGroup>
                  </GlassMenuRadioGroup>
                </GlassMenuContent>
              </GlassMenu>
              <GlassPopover tempo="quick">
                <GlassPopoverTrigger
                  className="context-chip"
                  aria-label={`Chat context usage, ${contextChipLabel}`}
                >
                  <span className="context-chip__meter" aria-hidden="true">
                    <span
                      className="context-chip__fill"
                      style={{ width: `${chatContextPercent ?? 0}%` }}
                    />
                  </span>
                  <span>{contextChipLabel}</span>
                </GlassPopoverTrigger>
                <GlassPopoverContent className="context-popover" over="edge" side="top" align="end">
                  <GlassPopoverTitle>Chat context</GlassPopoverTitle>
                  <GlassPopoverDescription>{contextUsageDescription}</GlassPopoverDescription>
                  <div className="context-details">
                    <span className="context-details__model">
                      {effectiveModel
                        ? `${effectiveModel.provider}/${effectiveModel.model}`
                        : "Account default"}
                    </span>
                    <span className="context-details__meta">
                      {effectiveModelMeta
                        ? formatModelOptionMeta(effectiveModelMeta)
                        : "Pricing unavailable"}
                    </span>
                  </div>
                  {activeConversation?.compacted ? (
                    <p className="context-details__note">
                      This chat includes a compacted summary of older turns.
                    </p>
                  ) : null}
                  <p className="form-hint">
                    Older turns compact automatically as the chat grows. Manual compaction keeps the
                    latest messages and stores a summary.
                  </p>
                  <div className="context-popover__actions">
                    <GlassPopoverClose>Close</GlassPopoverClose>
                    <LiquidButton
                      disabled={
                        !selectedId || messages.length < 8 || compacting || status === "streaming"
                      }
                      onClick={() => void handleCompactContext()}
                      size="md"
                      variant="primary"
                    >
                      {compacting ? "Compacting…" : "Compact context"}
                    </LiquidButton>
                  </div>
                  {contextStatus ? (
                    <p className="form-hint" role="status">
                      {contextStatus}
                    </p>
                  ) : null}
                </GlassPopoverContent>
              </GlassPopover>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
