import type { NoteLinkOccurrence } from "@refrisson/shared";
import { MarkdownContent } from "./MarkdownContent";

function escapeLinkLabel(title: string): string {
  return title
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\*/g, "\\*")
    .replace(/_/g, "\\_")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/~/g, "\\~");
}

export function projectNoteLinks(content: string, links: NoteLinkOccurrence[]): string {
  let projected = content;
  const resolved = links
    .filter((link) => link.target !== null)
    .sort((left, right) => right.start - left.start);
  for (const link of resolved) {
    if (!link.target) continue;
    const slice = projected.slice(link.start, link.end);
    if (!slice.startsWith("[[")) continue;
    const href = `/notes?pane=note&id=${encodeURIComponent(link.target.id)}`;
    projected = `${projected.slice(0, link.start)}[${escapeLinkLabel(link.title)}](<${href}>)${projected.slice(link.end)}`;
  }
  return projected;
}

export function NotePreview({
  content,
  links,
}: {
  content: string;
  links?: readonly NoteLinkOccurrence[];
}) {
  return (
    <div className="markdown-prose note-preview">
      <MarkdownContent
        content={links ? projectNoteLinks(content, [...links]) : content}
        mode="note"
      />
    </div>
  );
}
