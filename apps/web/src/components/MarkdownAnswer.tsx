import type { Citation } from "@refrisson/shared";
import {
  type ComponentPropsWithoutRef,
  isValidElement,
  memo,
  type ReactNode,
  useRef,
  useState,
} from "react";
import type { Components } from "react-markdown";
import { canonicalAppPath, citationIndexFromHref } from "../lib/markdown";
import { MarkdownContent } from "./MarkdownContent";

function extractLanguage(children: ReactNode): string | null {
  if (!isValidElement<{ className?: string }>(children)) return null;
  const className = children.props.className ?? "";
  const match = /language-([a-zA-Z0-9_+-]+)/.exec(className);
  return match?.[1] ?? null;
}

function CodeBlock({ children }: ComponentPropsWithoutRef<"pre">) {
  const preRef = useRef<HTMLPreElement>(null);
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  const language = extractLanguage(children);

  async function handleCopy() {
    const text = preRef.current?.textContent ?? "";
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("error");
    }
  }

  return (
    <div className="code-block">
      <div className="code-block__head">
        <span className="code-block__lang">{language ?? "code"}</span>
        <button type="button" className="code-block__copy" onClick={() => void handleCopy()}>
          {status === "copied" ? "Copied" : status === "error" ? "Copy failed" : "Copy code"}
        </button>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable code region must be keyboard-focusable. */}
      <pre ref={preRef} tabIndex={0}>
        {children}
      </pre>
    </div>
  );
}

interface MarkdownAnswerProps {
  content: string;
  citations: Citation[];
  activeCitationId: string | null;
  onCitationSelect: (citationId: string) => void;
}

export const MarkdownAnswer = memo(function MarkdownAnswer({
  content,
  citations,
  activeCitationId,
  onCitationSelect,
}: MarkdownAnswerProps) {
  const components: Pick<Components, "a" | "pre"> = {
    pre: CodeBlock,
    a: ({ href, children }) => {
      const citationIndex = href ? citationIndexFromHref(href) : null;
      if (citationIndex !== null) {
        const citation = citations.find((item) => item.index === citationIndex);
        if (!citation) return <span>{children}</span>;
        const isActive = citation.id === activeCitationId;
        return (
          <button
            type="button"
            className={`citation-bead citation-bead--${citation.kind}${isActive ? " is-active" : ""}`}
            data-citation-id={citation.id}
            aria-label={`Open source ${citation.index}: ${citation.title}`}
            aria-pressed={isActive}
            onClick={() => onCitationSelect(citation.id)}
          >
            <span className="citation-bead__number">{citation.index}</span>
          </button>
        );
      }
      if (!href) return <span>{children}</span>;
      if (canonicalAppPath(href) !== null) {
        return (
          <a href={href} className="markdown-app-link">
            {children}
          </a>
        );
      }
      return (
        <a href={href} target="_blank" rel="noreferrer noopener">
          {children}
        </a>
      );
    },
  };

  return <MarkdownContent content={content} mode="answer" components={components} />;
});
