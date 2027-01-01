import {
  type ComponentPropsWithoutRef,
  type ComponentType,
  memo,
  useCallback,
  useId,
  useState,
} from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import { Link } from "react-router-dom";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import {
  canonicalAppPath,
  expandCitationNodes,
  type MarkdownNode,
  repairChatTableDelimiters,
  repairNoteTables,
  safeMarkdownUrl,
} from "../lib/markdown";

export interface MarkdownContentProps {
  content: string;
  mode: "answer" | "note" | "prompt";
  components?: Pick<Components, "a" | "pre">;
}

const NOTE_PANE_PATH = /^\/notes\?pane=note&id=[A-Za-z0-9._-]{1,128}$/;

function remarkCitations() {
  return (tree: unknown) => {
    if (typeof tree !== "object" || tree === null) return;
    expandCitationNodes(tree as MarkdownNode);
  };
}

function replaceSoftBreaks(node: MarkdownNode): void {
  if (!node.children) return;
  const next: MarkdownNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string" && child.value.includes("\n")) {
      const parts = child.value.split(/\r?\n/);
      parts.forEach((part, index) => {
        if (part) next.push({ type: "text", value: part });
        if (index < parts.length - 1) next.push({ type: "break" });
      });
    } else {
      if (child.type !== "code" && child.type !== "inlineCode") replaceSoftBreaks(child);
      next.push(child);
    }
  }
  node.children = next;
}

function remarkPromptSoftBreaks() {
  return (tree: unknown) => {
    if (typeof tree !== "object" || tree === null) return;
    replaceSoftBreaks(tree as MarkdownNode);
  };
}

function TableWrapper(props: ComponentPropsWithoutRef<"table"> & ExtraProps) {
  const { node: _node, children, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex lint/a11y/useSemanticElements: scrollable table region must be keyboard-focusable to scroll with both input modalities.
    <div className="table-scroll" role="region" aria-label="Scrollable table" tabIndex={0}>
      <table {...rest}>{children}</table>
    </div>
  );
}

function DefaultPre(props: ComponentPropsWithoutRef<"pre"> & ExtraProps) {
  const { node: _node, children, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable code region must be keyboard-focusable.
    <pre {...rest} tabIndex={0}>
      {children}
    </pre>
  );
}

function isSafeSameOriginImage(src: string | undefined): boolean {
  if (!src || typeof window === "undefined") return false;
  try {
    const parsed = new URL(src);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.origin === window.location.origin
    );
  } catch {
    return false;
  }
}

function MarkdownImage(props: ComponentPropsWithoutRef<"img"> & ExtraProps) {
  const { src, alt, title } = props;
  const [failed, setFailed] = useState(false);
  const [previousSrc, setPreviousSrc] = useState(src);
  if (previousSrc !== src) {
    setPreviousSrc(src);
    setFailed(false);
  }
  if (!isSafeSameOriginImage(src) || failed) {
    return <>{alt && alt.trim().length > 0 ? alt : "Image unavailable"}</>;
  }
  return (
    <img
      src={src}
      alt={alt ?? ""}
      title={title}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

export const MarkdownContent = memo(function MarkdownContent({
  content,
  mode,
  components,
}: MarkdownContentProps) {
  const rawId = useId();
  const clobberPrefix = `markdown-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}-`;
  const callerLink = components?.a;
  const callerPre = components?.pre;

  const LinkRenderer = useCallback(
    // biome-ignore lint/correctness/noComponentHookFactories: stateless renderer closed over stable per-instance prefix and mode.
    function LinkRenderer(props: ComponentPropsWithoutRef<"a"> & ExtraProps) {
      const { href, children, node, ...rest } = props;
      const properties = node?.properties ?? {};
      const isFootnoteRef = "dataFootnoteRef" in properties;
      const isFootnoteBackref = "dataFootnoteBackref" in properties;
      if (isFootnoteRef) {
        return (
          <a {...rest} href={href} aria-describedby={`${clobberPrefix}footnote-label`}>
            {children}
          </a>
        );
      }
      if (isFootnoteBackref) {
        return (
          <a {...rest} href={href}>
            {children}
          </a>
        );
      }
      if (mode === "note" && href && NOTE_PANE_PATH.test(href)) {
        return <Link to={href}>{children}</Link>;
      }
      if (callerLink) {
        const CallerLink = callerLink as ComponentType<ComponentPropsWithoutRef<"a"> & ExtraProps>;
        return (
          <CallerLink {...rest} href={href}>
            {children}
          </CallerLink>
        );
      }
      if (!href) return <span>{children}</span>;
      if (mode === "prompt" && canonicalAppPath(href) !== null) {
        return <a href={href}>{children}</a>;
      }
      return (
        <a href={href} target="_blank" rel="noreferrer noopener">
          {children}
        </a>
      );
    },
    [callerLink, clobberPrefix, mode],
  );

  const Heading2Renderer = useCallback(
    // biome-ignore lint/correctness/noComponentHookFactories: stateless renderer closed over stable per-instance prefix.
    function Heading2Renderer(props: ComponentPropsWithoutRef<"h2"> & ExtraProps) {
      const { node: _node, id, children, ...rest } = props;
      return (
        <h2 {...rest} id={id === "footnote-label" ? `${clobberPrefix}footnote-label` : id}>
          {children}
        </h2>
      );
    },
    [clobberPrefix],
  );

  const urlTransform = useCallback(
    (url: string, key: string, node: { properties?: Record<string, unknown> }) => {
      if (key === "href" && node?.properties) {
        const properties = node.properties;
        if ("dataFootnoteRef" in properties) {
          const prefix = `#${clobberPrefix}fn-`;
          if (url.startsWith(prefix) && url.length > prefix.length) return url;
        }
        if ("dataFootnoteBackref" in properties) {
          const prefix = `#${clobberPrefix}fnref-`;
          if (url.startsWith(prefix) && url.length > prefix.length) return url;
        }
      }
      if (mode === "note" && key === "href" && NOTE_PANE_PATH.test(url.trim())) return url.trim();
      return safeMarkdownUrl(url);
    },
    [clobberPrefix, mode],
  );

  const remarkPlugins = [
    remarkGfm,
    ...(mode === "answer" ? [remarkCitations] : []),
    ...(mode === "prompt" ? [remarkPromptSoftBreaks] : []),
  ];

  const markdownComponents: Components = {
    a: LinkRenderer,
    pre: callerPre ?? DefaultPre,
    table: TableWrapper,
    img: MarkdownImage,
    h2: Heading2Renderer,
  };

  const source =
    mode === "answer"
      ? repairChatTableDelimiters(content)
      : mode === "note"
        ? repairNoteTables(content)
        : content;

  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
      remarkRehypeOptions={{ clobberPrefix, footnoteLabelProperties: {} }}
      urlTransform={urlTransform}
      skipHtml={mode !== "prompt"}
      components={markdownComponents}
    >
      {source}
    </ReactMarkdown>
  );
});
