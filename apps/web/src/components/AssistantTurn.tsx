import type { ChatMessage, Citation } from "@refrisson/shared";
import type { ReactNode } from "react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronIcon, ExternalLinkIcon } from "./Icons";

interface RibbonPath {
  id: string;
  kind: Citation["kind"];
  d: string;
}

const kindLabels: Record<Citation["kind"], string> = {
  memory: "Memory",
  web: "Web",
  note: "Note",
};

export function AssistantTurn({
  message,
  streaming,
}: {
  message: ChatMessage;
  streaming: boolean;
}) {
  const citations = message.citations;
  const [activeCitationId, setActiveCitationId] = useState<string | null>(() => {
    return citations.find((citation) => citation.kind === "web")?.id ?? citations[0]?.id ?? null;
  });
  const [ribbonPaths, setRibbonPaths] = useState<RibbonPath[]>([]);
  const turnRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (activeCitationId && citations.some((citation) => citation.id === activeCitationId)) {
      return;
    }
    const preferred = citations.find((citation) => citation.kind === "web") ?? citations[0];
    if (preferred) {
      setActiveCitationId(preferred.id);
    }
  }, [activeCitationId, citations]);

  useLayoutEffect(() => {
    const root = turnRef.current;
    const shelf = shelfRef.current;
    if (!root || !shelf) {
      return;
    }
    if (message.text.length === 0) {
      setRibbonPaths([]);
      return;
    }

    const updatePaths = () => {
      const shelfRect = shelf.getBoundingClientRect();
      const nextPaths: RibbonPath[] = [];

      for (const citation of citations) {
        const escapedId = CSS.escape(citation.id);
        const bead = root.querySelector<HTMLElement>(`[data-citation-id="${escapedId}"]`);
        const row = root.querySelector<HTMLElement>(`[data-source-id="${escapedId}"]`);
        if (!bead || !row) {
          continue;
        }
        const beadRect = bead.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        if (beadRect.width === 0 || rowRect.width === 0) {
          continue;
        }
        const startX = beadRect.left + beadRect.width / 2 - shelfRect.left;
        const startY = beadRect.bottom - shelfRect.top;
        const endX = rowRect.left - shelfRect.left + 24;
        const endY = rowRect.top - shelfRect.top + 24;
        const drop = Math.max(28, Math.min(110, endY - startY));
        const d = [
          `M ${startX.toFixed(1)} ${startY.toFixed(1)}`,
          `C ${startX.toFixed(1)} ${(startY + drop).toFixed(1)}`,
          `${(endX - 36).toFixed(1)} ${endY.toFixed(1)}`,
          `${endX.toFixed(1)} ${endY.toFixed(1)}`,
        ].join(" ");
        nextPaths.push({ id: citation.id, kind: citation.kind, d });
      }

      setRibbonPaths(nextPaths);
    };

    updatePaths();
    const observer = new ResizeObserver(updatePaths);
    observer.observe(root);
    observer.observe(shelf);
    window.addEventListener("resize", updatePaths);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updatePaths);
    };
  }, [citations, message.text]);

  const answerParts = message.text.split(/(\[\d+\])/g);
  const answerNodes: ReactNode[] = [];
  let cursor = 0;
  for (const part of answerParts) {
    const partKey = `part-${cursor}`;
    cursor += part.length + 1;
    const match = /^\[(\d+)\]$/.exec(part);
    if (!match) {
      answerNodes.push(<Fragment key={partKey}>{part}</Fragment>);
      continue;
    }
    const sourceIndex = Number(match[1]);
    const citation = citations.find((item) => item.index === sourceIndex);
    if (!citation) {
      answerNodes.push(<Fragment key={partKey}>{part}</Fragment>);
      continue;
    }
    const isActive = citation.id === activeCitationId;
    answerNodes.push(
      <button
        key={`cite-${citation.id}`}
        type="button"
        className={`citation-bead citation-bead--${citation.kind}${isActive ? " is-active" : ""}`}
        data-citation-id={citation.id}
        aria-label={`Open source ${citation.index}: ${citation.title}`}
        aria-pressed={isActive}
        onClick={() => setActiveCitationId(citation.id)}
      >
        {citation.index}
      </button>,
    );
  }

  return (
    <div className="assistant-turn" ref={turnRef}>
      <div className="assistant-answer" aria-busy={streaming}>
        {message.text.length > 0 ? (
          <p>{answerNodes}</p>
        ) : streaming ? (
          <span className="typing-indicator" role="status" aria-label="Assistant is replying">
            <span />
            <span />
            <span />
          </span>
        ) : null}
      </div>

      {citations.length > 0 ? (
        <section
          className="provenance-shelf"
          ref={shelfRef}
          aria-label="Sources used in this answer"
        >
          {ribbonPaths.length > 0 ? (
            <svg className="ribbon-layer" aria-hidden="true">
              {ribbonPaths.map((path) => (
                <path
                  key={path.id}
                  d={path.d}
                  className={`ribbon ribbon--${path.kind}${path.id === activeCitationId ? " is-active" : ""}`}
                />
              ))}
            </svg>
          ) : null}

          <div className="shelf-head">
            <h2 className="shelf-title">Sources</h2>
            <span className="shelf-hint">Tap a number or source</span>
          </div>

          <ul className="source-list">
            {citations.map((citation) => {
              const isActive = citation.id === activeCitationId;
              const detailId = `source-detail-${message.id}-${citation.id}`;
              return (
                <li
                  key={citation.id}
                  className={`source-row source-row--${citation.kind}${isActive ? " is-active" : ""}`}
                  data-source-id={citation.id}
                >
                  <button
                    type="button"
                    className="source-row__toggle"
                    aria-expanded={isActive}
                    aria-controls={detailId}
                    onClick={() => setActiveCitationId(citation.id)}
                  >
                    <span className="source-index" aria-hidden="true">
                      {citation.index}
                    </span>
                    <span className="source-copy">
                      <span className="source-eyebrow">
                        <span className="source-kind">{kindLabels[citation.kind]}</span>
                        {citation.meta ? (
                          <span className="source-meta">{citation.meta}</span>
                        ) : null}
                      </span>
                      <span className="source-title">{citation.title}</span>
                    </span>
                    <ChevronIcon className={`source-chevron${isActive ? " is-open" : ""}`} />
                  </button>

                  {isActive ? (
                    <div className="source-detail" id={detailId}>
                      {citation.quote ? <blockquote>{citation.quote}</blockquote> : null}
                      {citation.snippet ? <p>{citation.snippet}</p> : null}
                      {citation.url ? (
                        <a
                          className="source-link"
                          href={citation.url}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          <span>Open source</span>
                          <ExternalLinkIcon />
                        </a>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
