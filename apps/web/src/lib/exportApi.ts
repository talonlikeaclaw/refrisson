import {
  ACCOUNT_DELETE_CONFIRMATION,
  accountDeleteInputSchema,
  accountDeleteResponseSchema,
  apiErrorResponseSchema,
  MEMORY_EXPORT_FORMAT,
  type MemoryImportResponse,
  memoryImportResponseSchema,
} from "@refrisson/shared";
import { ApiError } from "./conversationApi";

async function toApiError(response: Response): Promise<ApiError> {
  let message = response.status === 401 ? "Sign in to continue." : "The request failed.";
  let code: string | undefined;
  try {
    const parsed = apiErrorResponseSchema.safeParse(await response.json());
    if (parsed.success) {
      const bodyMessage = parsed.data.error ?? parsed.data.message;
      if (bodyMessage && bodyMessage.trim().length > 0) message = bodyMessage;
      code = parsed.data.code;
    }
  } catch {
    // Keep the status-based message when the response is not JSON.
  }
  return new ApiError(message, response.status, code);
}

export async function importMemoriesFile(file: File): Promise<MemoryImportResponse> {
  const text = await file.text();
  let payload: unknown;
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("That file is not valid JSON or Markdown.");
    }
    const memories =
      parsed !== null && typeof parsed === "object" && "memories" in parsed
        ? (parsed as { memories: unknown }).memories
        : undefined;
    const format =
      parsed !== null && typeof parsed === "object" && "format" in parsed
        ? (parsed as { format: unknown }).format
        : undefined;
    if (format !== MEMORY_EXPORT_FORMAT || !Array.isArray(memories)) {
      throw new Error("That JSON file is not a Refrisson memories export.");
    }
    payload = {
      format: "json",
      memories: memories.map((entry) =>
        entry !== null && typeof entry === "object"
          ? { text: (entry as { text?: unknown }).text }
          : entry,
      ),
    };
  } else {
    payload = { format: "markdown", content: text };
  }
  const response = await fetch("/api/memories/import", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await toApiError(response);
  return memoryImportResponseSchema.parse(await response.json());
}

export async function deleteAccount(): Promise<void> {
  const body = accountDeleteInputSchema.parse({ confirm: ACCOUNT_DELETE_CONFIRMATION });
  const response = await fetch("/api/account", {
    method: "DELETE",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await toApiError(response);
  accountDeleteResponseSchema.parse(await response.json());
}
