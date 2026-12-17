import type {
  ChatRole,
  Citation,
  Conversation,
  ConversationMessage,
  MessageStatus,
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
  tools: UiToolStep[];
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
    tools: [],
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

export function memoryProposalText(content: string): string {
  return content.replace(/\s+/g, " ").trim().slice(0, 2000);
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
