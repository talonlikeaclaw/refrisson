import { MarkdownContent } from "./MarkdownContent";

export function NotePreview({ content }: { content: string }) {
  return (
    <div className="markdown-prose note-preview">
      <MarkdownContent content={content} mode="note" />
    </div>
  );
}
