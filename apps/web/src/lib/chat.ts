import type {
  ChatRole,
  Citation,
  Conversation,
  ConversationMessage,
  MemoryProposal,
  MessageFeedback,
  MessageStatus,
  NoteProposal,
} from "@refrisson/shared";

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
  sequence: number;
  citations: Citation[];
  feedback: MessageFeedback | null;
  tools: UiToolStep[];
  proposals: MemoryProposal[];
  noteProposals: NoteProposal[];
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
    sequence: message.sequence,
    citations: message.citations,
    feedback: message.feedback,
    tools: [],
    proposals: [],
    noteProposals: [],
    updatedAt: message.updatedAt,
  };
}

export function formatModelLabel(model: string | null): string {
  if (!model) return "Auto";
  const trimmed = model.trim();
  if (!trimmed) return "Auto";
  const parts = trimmed.split("/");
  return parts[parts.length - 1] || trimmed;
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
