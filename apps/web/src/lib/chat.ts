import type {
  ChatRole,
  Citation,
  Conversation,
  ConversationMessage,
  ConversationMode,
  MemoryProposal,
  MessageFeedback,
  MessageStatus,
  ModelCost,
  ModelOption,
  NoteProposal,
  NoteSummary,
  ThinkingLevel,
} from "@refrisson/shared";

export const CHAT_SCROLL_TO_EVENT = "refrisson:chat-scroll-to";

export function requestChatScroll(element: Element | null | undefined): void {
  if (!element) return;
  window.dispatchEvent(new CustomEvent(CHAT_SCROLL_TO_EVENT, { detail: { element } }));
}

export const thinkingLevelValues: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export const thinkingLevelLabels: Record<ThinkingLevel, string> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

export function formatThinkingLevel(level: ThinkingLevel | null): string {
  return level ? thinkingLevelLabels[level] : "Auto";
}

export const conversationModeValues: readonly ConversationMode[] = ["chat", "plan", "act"];

export const conversationModeLabels: Record<ConversationMode, string> = {
  chat: "Chat",
  plan: "Plan",
  act: "Act",
  private: "Private",
};

export const conversationModeToolSummaries: Record<ConversationMode, string> = {
  chat: "No tools",
  plan: "Read notes, memory, and web",
  act: "All account tools with approvals",
  private: "Web tools only; nothing saved",
};

export type UiToolStepStatus = "running" | "done" | "error";

export interface UiToolStep {
  toolCallId: string;
  toolName: string;
  args: unknown;
  status: UiToolStepStatus;
  output: string;
}

export interface UiMessage {
  id: string;
  conversationId: string;
  role: ChatRole;
  content: string;
  status: MessageStatus;
  model: string | null;
  mode: ConversationMode | null;
  thinkingLevel: ThinkingLevel | null;
  sequence: number;
  citations: Citation[];
  feedback: MessageFeedback | null;
  tools: UiToolStep[];
  proposals: MemoryProposal[];
  noteProposals: NoteProposal[];
  savedNote?: NoteSummary | null;
  updatedAt: string;
}

export function toUiMessage(message: ConversationMessage): UiMessage {
  return {
    id: message.id,
    conversationId: message.conversationId,
    role: message.role,
    content: message.content,
    status: message.status,
    model: message.model,
    mode: message.mode ?? null,
    thinkingLevel: message.thinkingLevel,
    sequence: message.sequence,
    citations: message.citations,
    feedback: message.feedback,
    tools: [],
    proposals: [],
    noteProposals: [],
    savedNote: null,
    updatedAt: message.updatedAt,
  };
}

export function modelSelectionKey(selection: { provider: string; model: string }): string {
  return `${selection.provider}/${selection.model}`;
}

export function formatModelLabel(model: string | null): string {
  if (!model) return "Auto";
  const trimmed = model.trim();
  if (!trimmed) return "Auto";
  const parts = trimmed.split("/");
  return parts[parts.length - 1] || trimmed;
}

export function formatTokenCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const compact = (amount: number) => amount.toFixed(1).replace(/\.0$/, "");
  if (value >= 1_000_000) return `${compact(value / 1_000_000)}M`;
  if (value >= 1000) return `${compact(value / 1000)}K`;
  return `${Math.round(value)}`;
}

export function formatModelRate(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const fixed = value >= 1 ? value.toFixed(2) : value >= 0.01 ? value.toFixed(3) : value.toFixed(4);
  return fixed.replace(/\.?0+$/, "");
}

export function formatModelCost(cost: ModelCost | null | undefined): string | null {
  if (!cost) return null;
  return `$${formatModelRate(cost.input)} in / $${formatModelRate(cost.output)} out per 1M tokens`;
}

export function formatModelOptionMeta(
  model: Pick<ModelOption, "contextWindow" | "cost" | "maxOutputTokens">,
): string {
  const parts: string[] = [];
  if (model.contextWindow) parts.push(`${formatTokenCount(model.contextWindow)} context`);
  if (model.cost) {
    parts.push(
      `$${formatModelRate(model.cost.input)} in / $${formatModelRate(model.cost.output)} out /1M`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : "Context and pricing unavailable";
}

export function contextUsagePercent(
  tokens: number | null | undefined,
  contextWindow: number | null | undefined,
): number | null {
  if (tokens == null || contextWindow == null || contextWindow <= 0) return null;
  return Math.max(0, Math.min(100, (tokens / contextWindow) * 100));
}

export function formatPercent(value: number): string {
  return value >= 10 || value === 0 ? `${Math.round(value)}%` : `${value.toFixed(1)}%`;
}

export function sortConversations(conversations: Conversation[]): Conversation[] {
  return [...conversations].sort((left, right) => {
    const leftPinned = left.pinnedAt ? 1 : 0;
    const rightPinned = right.pinnedAt ? 1 : 0;
    if (leftPinned !== rightPinned) return rightPinned - leftPinned;
    const updated = right.updatedAt.localeCompare(left.updatedAt);
    if (updated !== 0) return updated;
    return right.id.localeCompare(left.id);
  });
}

const MEMORY_PROPOSAL_MAX_CHARS = 500;
const MEMORY_PROPOSAL_MAX_SENTENCES = 2;
const conversationalLead =
  /^(?:noted|sure|of course|okay|ok|got it|understood|thanks|happy to help|here(?:'s| is)|i(?:'ve| have)? (?:noted|saved|remembered))(?:\s*[,;:!—–-]+\s*|\s+)/i;
const conversationalTail =
  /^(?:let me know|feel free|i hope|hope (?:this|that)|would you like|want me to|do you want|is there anything|if you(?:'d| would) like|anything else)\b/i;
const assistantMemoryLimit =
  /\b(?:and|but|so)?\s*i\s+(?:don't|do not|can't|cannot|can not|am unable to|have no|haven't|have not)\b[^.!?]*\b(?:memory|remember|store|save|persist|retain|flag)\b/i;
const assistantMemoryMeta =
  /\b(?:when a memory tool is available|flag (?:it|this|that) for saving)\b/i;

function stripConversationalLead(text: string): string {
  return text.replace(conversationalLead, "").trim();
}

function withoutAssistantMemoryLimit(text: string): string {
  const match = assistantMemoryLimit.exec(text);
  if (!match || match.index === undefined) return text;
  if (match.index === 0) return "";
  const ending = /[.!?]\s*$/.exec(text)?.[0].trim() ?? ".";
  const prefix = text
    .slice(0, match.index)
    .replace(/[\s,;:—–-]+(?:and|but|so)?[\s,;:—–-]*$/i, "")
    .trim()
    .replace(/[.!?]+$/, "");
  return prefix ? `${prefix}${ending}` : "";
}

export function memoryProposalText(content: string): string {
  const normalized = content
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return "";

  const sentences = normalized.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [normalized];
  const selected: string[] = [];
  let length = 0;
  for (const sentence of sentences) {
    if (selected.length >= MEMORY_PROPOSAL_MAX_SENTENCES) break;
    const cleaned = withoutAssistantMemoryLimit(stripConversationalLead(sentence.trim()));
    if (
      !cleaned ||
      /\?\s*$/.test(cleaned) ||
      conversationalTail.test(cleaned) ||
      assistantMemoryMeta.test(cleaned)
    ) {
      continue;
    }
    const capitalized = cleaned[0]?.toUpperCase() + cleaned.slice(1);
    if (length + capitalized.length > MEMORY_PROPOSAL_MAX_CHARS) {
      if (selected.length === 0)
        selected.push(capitalized.slice(0, MEMORY_PROPOSAL_MAX_CHARS).trim());
      break;
    }
    selected.push(capitalized);
    length += capitalized.length + 1;
  }

  return selected.join(" ").slice(0, MEMORY_PROPOSAL_MAX_CHARS).trim();
}

export function formatMemoryDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function formatReviewWeek(weekOf: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(weekOf);
  if (!match) return weekOf;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return weekOf;
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function parseNoteTags(value: string): string[] {
  return [
    ...new Set(
      value
        .split(",")
        .map((tag) => tag.trim().replace(/\s+/g, " ").toLowerCase())
        .filter((tag) => tag.length > 0),
    ),
  ];
}

export function noteTitleFromText(text: string, fallback: string): string {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const heading = lines.find((line) => /^#{1,6}\s+/.test(line));
  const firstLine = heading ?? lines[0] ?? "";
  const sentence = (firstLine.split(/(?<=[.!?])\s+/)[0] ?? firstLine).trim();
  const clause = (sentence.split(/\s+[—–]\s+/)[0] ?? sentence).trim();
  const cleaned = clause
    .replace(/^#{1,6}\s+/, "")
    .replace(/^>\s+/, "")
    .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?。！？:;]+$/g, "")
    .trim();
  const selected = cleaned || fallback;
  const limit = 80;
  if (selected.length <= limit) return selected;
  const slice = selected.slice(0, limit);
  const cut = slice.lastIndexOf(" ");
  return `${(cut > limit * 0.5 ? slice.slice(0, cut) : slice).trimEnd()}…`;
}

export function noteDraftFromMessage(content: string): { title: string; body: string } {
  return {
    title: noteTitleFromText(content, "Chat note"),
    body: content,
  };
}

export function formatDateTime(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === "string" ? value : "";
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function formatMessageTimestamp(value: string | Date, timeZone?: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === "string" ? value : "";
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  };
  if (timeZone) {
    options.timeZone = timeZone;
    options.timeZoneName = "short";
  }
  return new Intl.DateTimeFormat(undefined, options).format(date);
}
