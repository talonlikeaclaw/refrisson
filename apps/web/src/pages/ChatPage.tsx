import { type ChatMessage, demoConversation, type MemoryProposal } from "@refrisson/shared";
import type { FormEvent, KeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import type { ShellContext } from "../components/AppShell";
import { AssistantTurn } from "../components/AssistantTurn";
import { IncognitoIcon, SearchIcon, SendIcon, StopIcon } from "../components/Icons";
import { InstallHint } from "../components/InstallHint";
import { MemoryProposalCard } from "../components/MemoryProposalCard";
import { DemoChatError, streamDemoChat } from "../lib/demoChat";

type ChatStatus = "idle" | "streaming" | "error";

interface LastRequest {
  message: string;
  search: boolean;
  assistantId: string;
}

export function ChatPage() {
  const { incognito } = useOutletContext<ShellContext>();
  const [messages, setMessages] = useState<ChatMessage[]>(() => demoConversation.messages);
  const [proposal, setProposal] = useState<MemoryProposal | null>(() => demoConversation.proposal);
  const [proposalEpoch, setProposalEpoch] = useState(0);
  const [input, setInput] = useState("");
  const [searchEnabled, setSearchEnabled] = useState(true);
  const [status, setStatus] = useState<ChatStatus>("idle");
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastRequestRef = useRef<LastRequest | null>(null);

  useEffect(() => {
    if (status !== "streaming" || messages.length === 0) {
      return;
    }
    const thread = threadRef.current;
    if (thread) {
      thread.scrollTop = thread.scrollHeight;
    }
  }, [messages, status]);

  async function runStream(message: string, search: boolean, assistantId: string) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    lastRequestRef.current = { message, search, assistantId };
    setStatus("streaming");
    setStreamingId(assistantId);
    setError(null);

    try {
      await streamDemoChat({
        message,
        search,
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === "message.delta") {
            setMessages((current) =>
              current.map((item) =>
                item.id === assistantId ? { ...item, text: item.text + event.delta } : item,
              ),
            );
          } else if (event.type === "citation") {
            setMessages((current) =>
              current.map((item) => {
                if (item.id !== assistantId) {
                  return item;
                }
                if (item.citations.some((citation) => citation.id === event.citation.id)) {
                  return item;
                }
                return { ...item, citations: [...item.citations, event.citation] };
              }),
            );
          } else if (event.type === "memory.proposed") {
            setProposal(event.proposal);
            setProposalEpoch((current) => current + 1);
          } else if (event.type === "error") {
            setError(event.message);
          }
        },
      });
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) {
        setError(
          cause instanceof DemoChatError || cause instanceof Error
            ? cause.message
            : "The reply failed. Try again.",
        );
        setStatus("error");
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setStreamingId(null);
        setStatus((current) => (current === "error" ? "error" : "idle"));
      }
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    if (text.length === 0 || status === "streaming") {
      return;
    }
    const stamp = Date.now();
    const userId = `user-${stamp}`;
    const assistantId = `assistant-${stamp}`;
    setMessages((current) => [
      ...current,
      { id: userId, role: "user", text, citations: [] },
      { id: assistantId, role: "assistant", text: "", citations: [] },
    ]);
    setInput("");
    setProposal(null);
    void runStream(text, searchEnabled, assistantId);
  }

  function handleStop() {
    abortRef.current?.abort();
    setStatus("idle");
    setStreamingId(null);
  }

  function handleRetry() {
    const last = lastRequestRef.current;
    if (!last) {
      return;
    }
    setMessages((current) =>
      current.map((item) =>
        item.id === last.assistantId ? { ...item, text: "", citations: [] } : item,
      ),
    );
    void runStream(last.message, last.search, last.assistantId);
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (status !== "streaming") {
        event.currentTarget.form?.requestSubmit();
      }
    }
  }

  return (
    <section className="chat-page" aria-label="Chat">
      <div className="thread-scroll" ref={threadRef}>
        <div className="thread">
          {incognito ? (
            <div className="incognito-banner" role="status">
              <IncognitoIcon />
              <p>Incognito is on. This preview keeps messages in the tab only.</p>
            </div>
          ) : null}

          {messages.map((message) =>
            message.role === "user" ? (
              <div key={message.id} className="message-row message-row--user">
                <div className="user-bubble">
                  <p>{message.text}</p>
                </div>
              </div>
            ) : (
              <div key={message.id} className="message-row message-row--assistant">
                <AssistantTurn
                  message={message}
                  streaming={status === "streaming" && streamingId === message.id}
                />
              </div>
            ),
          )}

          {proposal ? (
            <MemoryProposalCard key={`${proposal.id}-${proposalEpoch}`} proposal={proposal} />
          ) : null}

          {error ? (
            <div className="stream-error" role="alert">
              <p>{error}</p>
              <button
                type="button"
                className="button button--quiet"
                onClick={handleRetry}
                disabled={!lastRequestRef.current}
              >
                Try again
              </button>
            </div>
          ) : null}

          <InstallHint />

          <div className="sr-only" role="status" aria-live="polite">
            {status === "streaming" ? "Assistant is replying." : ""}
          </div>
        </div>
      </div>

      <div className="composer-wrap">
        <form className="composer" onSubmit={handleSubmit} aria-label="Message composer">
          <div className="composer__controls">
            <button
              type="button"
              className="chip-toggle"
              aria-pressed={searchEnabled}
              onClick={() => setSearchEnabled((current) => !current)}
            >
              <SearchIcon />
              <span>{searchEnabled ? "Search on" : "Search off"}</span>
            </button>
            {incognito ? (
              <span className="composer-chip">
                <IncognitoIcon />
                <span>Incognito</span>
              </span>
            ) : null}
          </div>
          <div className="composer__row">
            <label className="sr-only" htmlFor="chat-message">
              Message
            </label>
            <textarea
              id="chat-message"
              className="composer__input"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder="Ask about the house"
              rows={1}
              maxLength={2000}
            />
            {status === "streaming" ? (
              <button
                type="button"
                className="send-button"
                onClick={handleStop}
                aria-label="Stop reply"
              >
                <StopIcon />
              </button>
            ) : (
              <button
                type="submit"
                className="send-button"
                disabled={input.trim().length === 0}
                aria-label="Send message"
              >
                <SendIcon />
              </button>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}
