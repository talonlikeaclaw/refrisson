import { randomUUID } from "node:crypto";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { and, eq } from "drizzle-orm";
import { Type } from "typebox";
import type { AppDatabase } from "./db/index.js";
import { auditEvents, conversations } from "./db/schema.js";

export const RENAME_CHAT_TOOL_NAME = "rename_chat";

const TITLE_MAX_CHARS = 200;

export interface ChatToolOptions {
  db: AppDatabase;
  userId: string;
  conversationId: string;
  now?: () => Date;
}

export interface ChatToolRun {
  tools: ToolDefinition[];
  setRenamedEmitter(emitter: ((title: string) => void) | undefined): void;
}

function toolResult(text: string, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    details: {},
    isError,
  };
}

export function createChatTools(options: ChatToolOptions): ChatToolRun {
  const now = options.now ?? (() => new Date());
  let renamedEmitter: ((title: string) => void) | undefined;
  let renameCalls = 0;

  const renameTool = defineTool({
    name: RENAME_CHAT_TOOL_NAME,
    label: "Rename chat",
    description:
      "Rename the current conversation when its topic or context has shifted away from the current title. Use a concise title of at most eight words. The title applies immediately to this account. Do not claim a rename without calling this tool.",
    parameters: Type.Object({
      title: Type.String({ minLength: 1, maxLength: TITLE_MAX_CHARS }),
    }),
    async execute(_toolCallId, params, signal) {
      if (signal?.aborted) return toolResult("Conversation rename was aborted", true);
      if (renameCalls >= 4) {
        return toolResult("Conversation rename call limit reached for this turn", true);
      }
      const title = params.title.replace(/\s+/g, " ").trim();
      if (title.length === 0 || title.length > TITLE_MAX_CHARS) {
        return toolResult("Conversation title is invalid", true);
      }
      const timestamp = now();
      const updated = options.db
        .update(conversations)
        .set({ title, updatedAt: timestamp })
        .where(
          and(
            eq(conversations.id, options.conversationId),
            eq(conversations.userId, options.userId),
          ),
        )
        .run();
      if (updated.changes === 0) return toolResult("Conversation not found", true);
      renameCalls += 1;
      options.db
        .insert(auditEvents)
        .values({
          id: randomUUID(),
          userId: options.userId,
          action: "conversation.renamed",
          targetType: "conversation",
          targetId: options.conversationId,
          metadataJson: "{}",
          createdAt: timestamp,
        })
        .run();
      renamedEmitter?.(title);
      return toolResult(`Conversation title changed to "${title}".`);
    },
  });

  return {
    tools: [renameTool],
    setRenamedEmitter(emitter) {
      renamedEmitter = emitter;
    },
  };
}
