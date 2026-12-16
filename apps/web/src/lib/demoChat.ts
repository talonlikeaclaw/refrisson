import { type ChatStreamEvent, chatStreamEventSchema } from "@refrisson/shared";
import { parseSseChunk, type SseFrame } from "./sse";

export class DemoChatError extends Error {
  override name = "DemoChatError";
}

export interface StreamDemoChatOptions {
  message: string;
  search: boolean;
  signal?: AbortSignal;
  onEvent: (event: ChatStreamEvent) => void;
}

export async function streamDemoChat(options: StreamDemoChatOptions): Promise<void> {
  const response = await fetch("/api/demo/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: options.message, search: options.search }),
    signal: options.signal,
  });

  if (!response.ok) {
    throw new DemoChatError(
      response.status === 400
        ? "The message was rejected. Check the text and try again."
        : "The demo reply could not start. Check your connection and try again.",
    );
  }

  if (!response.body) {
    throw new DemoChatError("This browser did not provide a reply stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const handleFrames = (frames: SseFrame[]) => {
    for (const frame of frames) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(frame.data);
      } catch {
        throw new DemoChatError("The reply stream contained malformed data.");
      }
      const parsedEvent = chatStreamEventSchema.safeParse(parsedJson);
      if (parsedEvent.success) {
        options.onEvent(parsedEvent.data);
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseChunk(buffer);
      buffer = parsed.rest;
      handleFrames(parsed.frames);
    }
  }

  buffer += decoder.decode();
  if (buffer.trim().length > 0) {
    handleFrames(parseSseChunk(`${buffer}\n\n`).frames);
  }
}
