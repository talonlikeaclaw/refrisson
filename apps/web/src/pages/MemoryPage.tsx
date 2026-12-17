import type { MemoryEntry } from "@refrisson/shared";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertIcon, ExternalLinkIcon, MemoryIcon } from "../components/Icons";
import { formatMemoryDate } from "../lib/chat";
import { ApiError } from "../lib/conversationApi";
import { listMemories } from "../lib/memoryApi";

function sourceHref(entry: MemoryEntry): string {
  const params = new URLSearchParams({ conversation: entry.sourceConversationId ?? "" });
  if (entry.sourceMessageId) params.set("message", entry.sourceMessageId);
  return `/?${params.toString()}`;
}

export function MemoryPage() {
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    listMemories("", controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setMemories(response.memories);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setError(cause instanceof Error ? cause.message : "Could not load memory.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey]);

  return (
    <div className="page-scroll">
      <div className="page-column">
        <p className="page-intro">These are notes the assistant can use in chat.</p>

        {loading ? (
          <section className="panel" role="status" aria-label="Loading memory">
            <span className="skeleton skeleton--short" />
            <span className="skeleton skeleton--bubble" />
          </section>
        ) : error ? (
          <section className="panel" role="alert">
            <div className="panel__head">
              <span className="panel__icon" aria-hidden="true">
                <AlertIcon />
              </span>
              <h2>Memory could not load</h2>
            </div>
            <p>{error}</p>
            <div className="panel__actions">
              <button
                type="button"
                className="button button--primary button--compact"
                onClick={() => setReloadKey((current) => current + 1)}
              >
                Try again
              </button>
            </div>
          </section>
        ) : memories.length === 0 ? (
          <section className="panel empty-feature" aria-labelledby="memory-empty-title">
            <span className="empty-feature__icon" aria-hidden="true">
              <MemoryIcon />
            </span>
            <h2 id="memory-empty-title">No saved memories</h2>
            <p>Open a chat reply and select Remember this to save a fact here.</p>
            <div className="empty-feature__action">
              <Link className="button button--primary" to="/">
                Open chat
              </Link>
            </div>
          </section>
        ) : (
          <section aria-labelledby="memory-list-title">
            <h2 id="memory-list-title" className="memory-list-title">
              Saved memories
            </h2>
            <ul className="memory-list">
              {memories.map((entry) => (
                <li key={entry.id} className="memory-card">
                  <p className="memory-card__text">{entry.text}</p>
                  <div className="memory-card__meta">
                    <span className="memory-status">{entry.status}</span>
                    <span>
                      Saved{" "}
                      <time dateTime={entry.createdAt}>{formatMemoryDate(entry.createdAt)}</time>
                    </span>
                    {entry.reviewBy ? (
                      <span>
                        Review by{" "}
                        <time dateTime={entry.reviewBy}>{formatMemoryDate(entry.reviewBy)}</time>
                      </span>
                    ) : null}
                  </div>
                  {entry.sourceConversationId ? (
                    <Link className="source-link memory-source-link" to={sourceHref(entry)}>
                      <span>
                        {entry.sourceMessageId ? "Open source message" : "Open source conversation"}
                      </span>
                      <ExternalLinkIcon />
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
