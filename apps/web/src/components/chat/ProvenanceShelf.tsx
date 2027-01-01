import type { Citation } from "@refrisson/shared";
import type { RefObject } from "react";
import { ChevronIcon, ExternalLinkIcon } from "../Icons";

interface RibbonPathLike {
  id: string;
  kind: Citation["kind"];
  d: string;
}

interface ProvenanceShelfProps {
  messageId: string;
  citations: readonly Citation[];
  visibleCitations: readonly Citation[];
  hiddenSourceCount: number;
  showAllSources: boolean;
  onToggleShowAllSources: () => void;
  sourcesOpen: boolean;
  onToggleSources: () => void;
  activeCitationId: string | null;
  onCitationToggle: (id: string) => void;
  ribbonPaths: readonly RibbonPathLike[];
  shelfRef: RefObject<HTMLElement | null>;
}

export function ProvenanceShelf(props: ProvenanceShelfProps) {
  const {
    activeCitationId,
    citations,
    hiddenSourceCount,
    messageId,
    onCitationToggle,
    onToggleShowAllSources,
    onToggleSources,
    ribbonPaths,
    shelfRef,
    showAllSources,
    sourcesOpen,
    visibleCitations,
  } = props;
  const kindLabels: Record<Citation["kind"], string> = {
    memory: "Memory",
    web: "Web",
    note: "Note",
  };
  return (
    <section
      className={`provenance-shelf${sourcesOpen ? "" : " is-collapsed"}${sourcesOpen && activeCitationId !== null ? " is-tracing" : ""}`}
      ref={shelfRef}
      aria-label="Sources used in this answer"
    >
      {ribbonPaths.length > 0 ? (
        <svg className="ribbon-layer" aria-hidden="true">
          {ribbonPaths.map((path) =>
            sourcesOpen && activeCitationId !== null && path.id !== activeCitationId ? null : (
              <path
                key={path.id}
                d={path.d}
                className={`ribbon ribbon--${path.kind}${path.id === activeCitationId ? " is-active" : ""}`}
              />
            ),
          )}
        </svg>
      ) : null}

      <div className="shelf-head">
        <h2 className="shelf-title">
          Sources
          <span className="shelf-count" aria-hidden="true">
            {citations.length}
          </span>
        </h2>
        <span className="shelf-hint">Select a number or source</span>
        <button
          type="button"
          className="shelf-toggle"
          aria-expanded={sourcesOpen}
          aria-controls={`source-body-${messageId}`}
          aria-label={sourcesOpen ? "Hide sources" : "Show sources"}
          onClick={onToggleSources}
        >
          <span>{sourcesOpen ? "Hide" : "Show"}</span>
          <ChevronIcon className={`shelf-toggle__chevron${sourcesOpen ? " is-open" : ""}`} />
        </button>
      </div>

      <div className="source-body" id={`source-body-${messageId}`} hidden={!sourcesOpen}>
        <ul className="source-list">
          {visibleCitations.map((citation) => {
            const isActive = citation.id === activeCitationId;
            const detailId = `source-detail-${messageId}-${citation.id}`;
            const sourceUrl =
              citation.url && /^https?:\/\//i.test(citation.url) ? citation.url : null;
            return (
              <li
                key={citation.id}
                className={`source-row source-row--${citation.kind}${isActive ? " is-active" : ""}`}
                data-source-id={citation.id}
                data-content-hash={citation.contentHash}
                data-excerpt-hash={citation.excerptHash}
              >
                <button
                  type="button"
                  className="source-row__toggle"
                  aria-expanded={isActive}
                  aria-controls={detailId}
                  onClick={() => onCitationToggle(citation.id)}
                >
                  <span className="source-index" aria-hidden="true">
                    {citation.index}
                  </span>
                  <span className="source-copy">
                    <span className="source-eyebrow">
                      <span className="source-kind">{kindLabels[citation.kind]}</span>
                      {citation.meta ? <span className="source-meta">{citation.meta}</span> : null}
                    </span>
                    <span className="source-title">{citation.title}</span>
                  </span>
                  <ChevronIcon className={`source-chevron${isActive ? " is-open" : ""}`} />
                </button>

                <div className="source-detail" id={detailId} hidden={!isActive}>
                  {isActive && citation.quote ? <blockquote>{citation.quote}</blockquote> : null}
                  {isActive && citation.snippet ? <p>{citation.snippet}</p> : null}
                  {isActive && sourceUrl ? (
                    <a
                      className="source-link"
                      href={sourceUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      <span>Open source</span>
                      <ExternalLinkIcon />
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>

        {hiddenSourceCount > 0 || showAllSources ? (
          <button
            type="button"
            className="button button--quiet button--compact source-show-more"
            aria-expanded={showAllSources}
            onClick={onToggleShowAllSources}
          >
            {showAllSources
              ? "Show fewer sources"
              : `Load ${hiddenSourceCount} more source${hiddenSourceCount === 1 ? "" : "s"}`}
          </button>
        ) : null}
      </div>
    </section>
  );
}
